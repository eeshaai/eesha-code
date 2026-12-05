import type { McpServerState } from "../../../models/run";
import type { AgentEvent } from "../../AgentSession";
import type { AcpExtensionSession, AcpExtensionTurn } from "../acpExtensions";
import { isWebAddress } from "../../../process/openInBrowser";
import { GOVERNANCE_LAST, GOVERNANCE_SHOWN, KIRO_V3_MCP_GOVERNANCE, KIRO_V3_MCP_RESET, KIRO_V3_MCP_STATUS, MCP_LAST, MCP_LIST, MCP_SHOWN, SIGN_IN_ASKED, SIGN_IN_OPENED, STARTED } from "../kiroV3AcpExtension";
import { clipLine, textOf } from "./notices";

/*
 * Kiro v3's MCP servers: their status, signing in to one, the org turning MCP off, and the lines and rows that show them.
 */

/**
 * `_kiro/mcp/status` - every MCP server the session has and how it
 * stands, sent each time one changes, the whole list each time. Read
 * from KAS 2.24.1's own code: `servers` is a list of `{ name, status }`,
 * status `connecting`, `connected` (with `tools`), `failed` (with
 * `errorMessage`, and `failedAuthorization` / `authorizationUrl` when it
 * needs a sign-in) or `disabled`. With an org MCP registry, `accessModeFilteredServers`
 * and `unresolvedRegistryServers` name servers the org's policy kept out.
 *
 * One line in the chat, only when it says something new, and not while
 * a server is still connecting - so a start-up reads as one line, not
 * one per server per step. Until the first message goes out nothing is
 * listening, so the line is kept and {@link heldMcpStatus} shows it then.
 *
 * The sign-in link is never shown or kept, here or in the event's copy
 * of the message: Kiro's guide for ACP clients says a sign-in link must
 * not be logged or shared. The Sign in button asks Kiro for a fresh one
 * - see {@link signInKiroV3Mcp}.
 *
 * Exported for tests.
 */
export function readKiroV3McpStatus(params: unknown, turn: AcpExtensionTurn): AgentEvent | undefined {

    const text = kiroV3McpText(params);

    if (!text || text === turn.noted(MCP_SHOWN))
        return undefined;

    const mcp = kiroV3McpList(params);

    turn.note(MCP_LAST, text);
    turn.note(MCP_LIST, mcp);

    if (turn.noted(STARTED) !== true)
        return undefined;

    turn.note(MCP_SHOWN, text);

    return { name: KIRO_V3_MCP_STATUS, raw: withoutSignInLinks(params), kind: "notice", text, mcp };
}

/**
 * `_kiro/mcp/status` with each server's `authorizationUrl` left out -
 * see {@link readKiroV3McpStatus}. Anything else is kept as it came.
 *
 * Exported for tests.
 */
export function withoutSignInLinks(params: unknown): unknown {

    const status = params as { servers?: unknown } | undefined;

    if (!status || typeof status !== "object" || !Array.isArray(status.servers))
        return params;

    return {
        ...status,
        servers: status.servers.map(server => server && typeof server === "object" && "authorizationUrl" in server
            ? Object.fromEntries(Object.entries(server).filter(([key]) => key !== "authorizationUrl"))
            : server)
    };
}

/**
 * The MCP line kept from before the first message, if it was not shown
 * yet - see {@link readKiroV3McpStatus}. Marks the session started, so
 * later changes show as they come.
 */
export function heldMcpStatus(session: AcpExtensionTurn): AgentEvent | undefined {

    session.note(STARTED, true);

    const text = session.noted(MCP_LAST);

    if (typeof text !== "string" || text === session.noted(MCP_SHOWN))
        return undefined;

    session.note(MCP_SHOWN, text);

    const mcp = session.noted(MCP_LIST);

    return { name: KIRO_V3_MCP_STATUS, raw: { text }, kind: "notice", text, ...(Array.isArray(mcp) ? { mcp: mcp as McpServerState[] } : {}) };
}

/**
 * The Sign in button on an MCP server that needs one. Read from kiro-cli
 * 3.6.2's own code, as Kiro's guide for ACP clients describes it:
 *
 *   1. `_kiro/mcp/resetServer` `{ sessionId, serverName, startOAuth:
 *      true }` restarts the server and starts its sign-in afresh. Kiro
 *      answers `{ success: true }` once the sign-in is done, or after
 *      60 s at most.
 *   2. While it waits, Kiro sends `_kiro/openExternalUrl` with a fresh
 *      sign-in page - see {@link openKiroV3SignInPage}, which opens it
 *      only for the server named here.
 *   3. `_kiro/mcp/status` then says the server connected, and the MCP
 *      line shows it.
 *
 * Resolves `ok` when the page was opened. A refusal from Kiro (the org
 * turned MCP off, a server this session does not have) comes back in
 * Kiro's own words.
 *
 * Exported for tests.
 */
export async function signInKiroV3Mcp(session: AcpExtensionSession, server: string): Promise<{ ok: boolean; reason?: string }> {

    const name = server.trim();

    if (!name)
        return { ok: false, reason: "No MCP server was named." };

    session.note(SIGN_IN_ASKED, [...namesNoted(session, SIGN_IN_ASKED), name]);
    session.note(SIGN_IN_OPENED, namesNoted(session, SIGN_IN_OPENED).filter(one => one !== name));

    try {

        const result = await session.request(KIRO_V3_MCP_RESET, { sessionId: session.sessionId, serverName: name, startOAuth: true }) as
            { success?: unknown } | undefined;

        if (result?.success !== true)
            return { ok: false, reason: `Kiro did not restart ${name}.` };

        return namesNoted(session, SIGN_IN_OPENED).includes(name)
            ? { ok: true }
            : { ok: false, reason: `Kiro restarted ${name} but sent no sign-in page. The MCP line says how the server stands now.` };

    } catch (error) {

        return { ok: false, reason: `Kiro could not restart ${name}: ${error instanceof Error ? error.message : String(error)}` };

    } finally {

        // One page per click: a page Kiro asks to open later, by itself,
        // is refused.
        const asked = namesNoted(session, SIGN_IN_ASKED);
        const at = asked.indexOf(name);

        session.note(SIGN_IN_ASKED, at < 0 ? asked : [...asked.slice(0, at), ...asked.slice(at + 1)]);
    }
}

/**
 * `_kiro/openExternalUrl` - `{ url, serverName, oauthCompletion,
 * oauthFlowId? }`, Kiro asking for a sign-in page to be opened (kiro-cli
 * 3.6.2's own code). Kiro sends it only to a client that says
 * `clientCapabilities._meta.kiro.openExternalUrl: true`.
 *
 * Opened only for a server the person clicked Sign in on, while that
 * sign-in runs (see {@link signInKiroV3Mcp}), and only an `http:` or
 * `https:` page. Anything else is refused with an error, and Kiro keeps
 * the server waiting for a sign-in - its row keeps the button. The
 * address is never logged or shown: Kiro's guide says a sign-in link
 * must not be.
 *
 * Exported for tests.
 */
export async function openKiroV3SignInPage(params: unknown, session: AcpExtensionSession): Promise<Record<string, never>> {

    const { url, serverName } = (params ?? {}) as { url?: unknown; serverName?: unknown };

    const name = textOf(serverName);

    if (!name || !namesNoted(session, SIGN_IN_ASKED).includes(name))
        throw new Error("Eesha Code opens a sign-in page only for an MCP server the person clicked Sign in on.");

    if (!isWebAddress(url))
        throw new Error("The sign-in page is not a web address, so Eesha Code did not open it.");

    if (!session.openLink?.(url))
        throw new Error("Eesha Code could not open the browser.");

    session.note(SIGN_IN_OPENED, [...namesNoted(session, SIGN_IN_OPENED), name]);

    return {};
}

/** A list of server names kept in the session's notes. */
export function namesNoted(session: AcpExtensionTurn, key: string): string[] {

    const kept = session.noted(key);

    return Array.isArray(kept) ? kept.filter((one): one is string => typeof one === "string") : [];
}

/**
 * `_kiro/mcp/governance_disabled` - the org's Kiro settings turned MCP
 * off, so Kiro starts no MCP server at all, including every one sent on
 * `session/new`. Read from KAS 2.24.1's own code: sent once, straight
 * after `session/new`, as `{ sessionId, reason }`. `reason` is
 * `admin_disabled` (the admin switched MCP off) or `api_failure` (Kiro
 * could not read the org's settings, and turned MCP off to be safe).
 *
 * Without this line the chat shows nothing - no server is started, so
 * no `_kiro/mcp/status` names one - and the model just says it has no
 * MCP. Held until the first message, the same way as the status line.
 *
 * Exported for tests.
 */
export function readKiroV3McpGovernance(params: unknown, turn: AcpExtensionTurn): AgentEvent | undefined {

    const text = kiroV3GovernanceText(params);

    if (text === turn.noted(GOVERNANCE_SHOWN))
        return undefined;

    turn.note(GOVERNANCE_LAST, text);

    if (turn.noted(STARTED) !== true)
        return undefined;

    turn.note(GOVERNANCE_SHOWN, text);

    return { name: KIRO_V3_MCP_GOVERNANCE, raw: params, kind: "notice", text };
}

/** The governance line kept from before the first message, if it was not shown yet. */
export function heldMcpGovernance(session: AcpExtensionTurn): AgentEvent | undefined {

    session.note(STARTED, true);

    const text = session.noted(GOVERNANCE_LAST);

    if (typeof text !== "string" || text === session.noted(GOVERNANCE_SHOWN))
        return undefined;

    session.note(GOVERNANCE_SHOWN, text);

    return { name: KIRO_V3_MCP_GOVERNANCE, raw: { text }, kind: "notice", text };
}

/**
 * The governance notice as one line, naming the reason in plain words
 * and Kiro's own code after it. A reason this build does not know is
 * shown as Kiro sent it.
 *
 * Exported for tests.
 */
export function kiroV3GovernanceText(params: unknown): string {

    const reason = (params as { reason?: unknown } | undefined)?.reason;

    const code = typeof reason === "string" && reason.trim() ? reason.trim() : undefined;

    const why = code === "admin_disabled"
        ? "your org's Kiro admin turned MCP off"
        : code === "api_failure"
            ? "Kiro could not read your org's Kiro settings, so it turned MCP off to be safe"
            : "your org's Kiro settings turned MCP off";

    return `MCP: off - ${why}. No MCP server was started, including the ones sent from settings.json`
        + `${code ? ` (reason: ${code})` : ""}.`;
}

/**
 * The status as one line: `MCP: ado connected (12 tools) · github failed
 * - token expired`. Undefined while a server is still connecting, and
 * when there is nothing to say (no servers, none kept out).
 *
 * Exported for tests.
 */
export function kiroV3McpText(params: unknown): string | undefined {

    const status = params as {
        servers?: unknown;
        accessModeFilteredServers?: unknown;
        unresolvedRegistryServers?: unknown;
    } | undefined;

    const servers = Array.isArray(status?.servers) ? status.servers as Record<string, unknown>[] : [];

    if (servers.some(server => server?.status === "connecting"))
        return undefined;

    const parts = servers.flatMap(server => {

        const name = typeof server?.name === "string" ? server.name : undefined;

        if (!name)
            return [];

        switch (server.status) {

            case "connected": {

                const tools = Array.isArray(server.tools) ? server.tools.length : undefined;

                return [`${name} connected${tools !== undefined ? ` (${tools} tool${tools === 1 ? "" : "s"})` : ""}`];
            }

            case "failed": {

                const why = server.failedAuthorization === true
                    ? "needs sign-in - use Sign in on its row in the Session panel"
                    : typeof server.errorMessage === "string" && server.errorMessage.trim()
                        ? clipLine(server.errorMessage)
                        : "no reason given";

                return [`${name} failed - ${why}`];
            }

            case "disabled":

                return [`${name} turned off`];

            default:

                return [];
        }
    });

    const blocked = [...namesOf(status?.accessModeFilteredServers), ...namesOf(status?.unresolvedRegistryServers)];

    if (blocked.length)
        parts.push(`kept out by your org's MCP policy: ${[...new Set(blocked)].join(", ")}`);

    return parts.length ? `MCP: ${parts.join(" · ")}` : undefined;
}

/**
 * The same `_kiro/mcp/status` as data, for the Session panel: one row
 * per named server, in Kiro's order, with its status word as Kiro sent
 * it. Servers the org's policy kept out are left out here; the line
 * from {@link kiroV3McpText} still names them.
 *
 * Exported for tests.
 */
export function kiroV3McpList(params: unknown): McpServerState[] {

    const servers = (params as { servers?: unknown } | undefined)?.servers;

    if (!Array.isArray(servers))
        return [];

    return (servers as Record<string, unknown>[]).flatMap(server => {

        const name = typeof server?.name === "string" ? server.name : undefined;
        const status = typeof server?.status === "string" ? server.status : undefined;

        if (!name || !status)
            return [];

        const tools = status === "connected" && Array.isArray(server.tools) ? server.tools.length : undefined;
        const needsSignIn = status === "failed" && server.failedAuthorization === true;
        const reason = status === "failed" && typeof server.errorMessage === "string" && server.errorMessage.trim()
            ? clipLine(server.errorMessage)
            : undefined;

        return [{
            name,
            status,
            ...(tools !== undefined ? { tools } : {}),
            ...(reason ? { reason } : {}),
            ...(needsSignIn ? { needsSignIn } : {})
        }];
    });
}

/** Server names from a list of names or of `{ name }` - the shape is not in Kiro's code we could read. */
export function namesOf(list: unknown): string[] {

    return Array.isArray(list)
        ? list.flatMap(one => typeof one === "string" ? [one]
            : typeof (one as { name?: unknown })?.name === "string" ? [(one as { name: string }).name] : [])
        : [];
}
