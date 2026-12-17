import { describe, expect, it } from "vitest";

import type { Spend } from "../../../models/run";
import { LiveOutput } from "../../liveOutput";
import { ACP_EXTENSIONS } from "../acpExtensions";
import { AGENT_CAPABILITIES } from "../acpNotes";
import { KIRO_V3_INFO, KIRO_V3_MCP_GOVERNANCE, KIRO_V3_MCP_RESET, KIRO_V3_MCP_STATUS, KIRO_V3_MODE_NOT_FOUND, KIRO_V3_OPEN_URL, KIRO_V3_RATE_LIMIT, KIRO_V3_SYSTEM_NOTIFY, KIRO_V3_USAGE, askKiroV3Usage, kiroV3Extension, compactKiroV3, KIRO_V3_COMPACT, KIRO_V3_COMPACT_SELECT, answerCompactSelect, planCompactCut, readCompactAsk, kiroV3FallbackText, kiroV3GovernanceText, kiroV3Lists, kiroV3McpList, kiroV3McpText, kiroV3ModeNotFoundText, kiroV3QueuedText, kiroV3RateLimitText, kiroV3SystemText, kiroV3TurnApproval, openKiroV3SignInPage, readKiroV3Info, KIRO_V3_SHELL_OUTPUT, readKiroV3ShellOutput, readKiroV3McpGovernance, readKiroV3McpStatus, signInKiroV3Mcp, withoutSignInLinks } from "../kiroV3AcpExtension";

/*
 * Kiro's v3 engine (KAS 0.66.8), in the shapes observed: its credits
 * and context share ride on standard `session_info_update`s, told apart
 * by `_meta.kiro.kind`.
 */

function turn(answer?: () => Promise<unknown>) {

    const charged: { spend: readonly Spend[]; note?: string; calls?: number }[] = [];
    const notes = new Map<string, unknown>();
    const requests: { method: string; params: unknown }[] = [];

    // The session's live output, on a clock a test moves by hand.
    const clock = { at: 1000 };
    const live = new LiveOutput(() => clock.at);

    return {
        charged,
        requests,
        clock,
        live,
        print: (callId: string, piece: string, how: "append" | "replace") => live.print(callId, piece, how),
        linesCut: (callId: string) => live.linesCut(callId),
        sessionId: "S2",
        charge: (spend: readonly Spend[], note?: string, calls?: number) => {
            charged.push({ spend, note, ...(calls !== undefined ? { calls } : {}) });
        },
        note: (key: string, value: unknown) => { notes.set(key, value); },
        noted: (key: string) => notes.get(key),
        request: async (method: string, params: unknown) => {
            requests.push({ method, params });
            return answer ? answer() : undefined;
        }
    };
}

/** `session_info_update` wrapping Kiro's `_meta`, as the engine sends it. */
function info(kiro: Record<string, unknown>) {

    return { sessionUpdate: "session_info_update", _meta: { kiro } };
}

/** A `context_usage` with its breakdown, as observed after the first turn. */
const CONTEXT_WITH_BREAKDOWN = info({
    contextUsage: { usagePercentage: 2.447999954223633 },
    breakdown: {
        contextFiles: { tokens: 0, percent: 0, items: [] },
        tools: { tokens: 4809, percent: 0.5, mcp: { tokens: 0, percent: 0 }, builtin: { tokens: 4809, percent: 0.5 } },
        kiroResponses: { tokens: 53, percent: 1.9 },
        yourPrompts: { tokens: 1, percent: 0 },
        sessionFiles: { tokens: 0, percent: 0, items: [] }
    },
    kind: "context_usage",
    usagePercentage: 2.447999954223633
});

describe("readKiroV3Info", () => {

    /* As kiro-cli 3.10.2 sent it, live, just before `_kiro/session/compact` answered. */
    it("gives Kiro's word that it compacted, with the summary it wrote", () => {

        const event = readKiroV3Info(info({
            summarization: { status: "success", summary: { conversationSummary: "## Overview\nTwo test prompts.", truncated: false } },
            kind: "summarization_completed",
            conversationSummary: "## Overview\nTwo test prompts.",
            truncated: false
        }), turn());

        expect(event).toMatchObject({
            kind: "notice",
            text: "Kiro compacted the conversation into a summary.",
            compaction: { summary: "## Overview\nTwo test prompts." }
        });
    });

    it("says when Kiro cut the summary short", () => {

        const event = readKiroV3Info(info({
            summarization: { status: "success", summary: { conversationSummary: "Short.", truncated: true } },
            kind: "summarization_completed"
        }), turn());

        expect(event).toMatchObject({ text: "Kiro compacted the conversation into a summary (Kiro cut the summary short)." });
    });

    /* As kiro-cli 3.11.1 sent it, live, after our cut. The "summary" is our own note to the agent. */
    const cutDone = (compaction: Record<string, unknown>, text = "The output of older tool calls was cut to make room.") => info({
        summarization: { status: "success", summary: { conversationSummary: text, truncated: false } },
        kind: "summarization_completed",
        conversationSummary: text,
        truncated: false,
        compaction: { compactionId: "c1", trigger: "manual", ...compaction }
    });

    it("says how much a cut of old tool output freed, and that it made no model call", () => {

        expect(readKiroV3Info(cutDone({ decidedBy: "client", tokensBefore: 100_000, tokensAfter: 62_000, itemsDropped: 2, itemsTruncated: 15 }), turn())).toMatchObject({
            kind: "notice",
            text: "Freed 38% of the context by cutting the output of 17 tool calls. No model call was made, and every message is still there.",
            compaction: {}
        });
    });

    it("leaves the share out when Kiro's counts give none, and never shows our note as a summary", () => {

        const event = readKiroV3Info(cutDone({ decidedBy: "client", tokensBefore: 31_856, tokensAfter: 0, itemsDropped: 1, itemsTruncated: 0 }), turn());

        expect(event).toMatchObject({ text: "Made room by cutting the output of 1 tool call. No model call was made, and every message is still there." });
        expect((event as { compaction?: unknown }).compaction).toEqual({});
    });

    it("says so when Kiro did not take the cut and paid for a summary", () => {

        expect(readKiroV3Info(cutDone({ decidedBy: "kas", fallbackReason: "too_small" }, "## Overview"), turn())).toMatchObject({
            text: "Kiro compacted the conversation into a summary. It did not accept cutting old tool output (too_small), so this used a model call.",
            compaction: { summary: "## Overview" }
        });

        // "declined" is our own answer, when the person chose the summary.
        expect(readKiroV3Info(cutDone({ decidedBy: "kas", fallbackReason: "declined" }, "## Overview"), turn()))
            .toMatchObject({ text: "Kiro compacted the conversation into a summary." });
    });

    it("gives no compaction mark for a status other than success", () => {

        const event = readKiroV3Info(info({ summarization: { status: "failed" }, kind: "summarization_completed" }), turn());

        expect(event).toMatchObject({ kind: "notice", text: 'Kiro\'s compaction ended with status "failed".' });
        expect(event && "compaction" in event).toBe(false);
    });


    it("gives Kiro's own share with the parts' tokens, and no window size", () => {

        expect(readKiroV3Info(CONTEXT_WITH_BREAKDOWN, turn())).toMatchObject({
            name: KIRO_V3_INFO,
            kind: "notice",
            progress: true,
            text: "Context 2% used",
            context: {
                used: 2.447999954223633,
                size: 100,
                percentOnly: true,
                parts: [
                    { name: "Tools", tokens: 4809, items: [{ name: "Built-in", tokens: 4809 }] },
                    { name: "Kiro responses", tokens: 53 },
                    { name: "Your prompts", tokens: 1 }
                ]
            }
        });
    });

    it("keeps the last breakdown on an update that carries only the share", () => {

        const t = turn();

        readKiroV3Info(CONTEXT_WITH_BREAKDOWN, t);

        const event = readKiroV3Info(info({
            contextUsage: { usagePercentage: 2.606800079345703 },
            kind: "context_usage",
            usagePercentage: 2.606800079345703
        }), t);

        expect(event).toMatchObject({ text: "Context 3% used", context: { used: 2.606800079345703, percentOnly: true } });
        expect((event as { context: { parts: unknown[] } }).context.parts).toHaveLength(3);
    });

    it("charges the turn from its completion, with how long it took and how many model calls it made", () => {

        const t = turn();

        expect(readKiroV3Info(info({
            promptTurnSummaries: [{ unit: "credit", unitPlural: "credits", usage: 0.08464739469320066 }],
            elapsedTime: 4467,
            status: "success",
            kind: "turn_completion",
            requestIds: ["r1", "r2", "r3"]
        }), t)).toBeUndefined();

        expect(t.charged).toEqual([{ spend: [{ amount: 0.08464739469320066, unit: "credits" }], note: "in 4.5s", calls: 3 }]);
    });

    it("counts the model calls of a completion that charged no credits", () => {

        const t = turn();

        readKiroV3Info(info({ kind: "turn_completion", elapsedTime: 4467, requestIds: ["r1", "r2"] }), t);

        expect(t.charged).toEqual([{ spend: [], note: undefined, calls: 2 }]);
    });

    it("leaves the call count out when the completion has no request ids", () => {

        const t = turn();

        readKiroV3Info(info({
            promptTurnSummaries: [{ unit: "credit", unitPlural: "credits", usage: 0.08 }],
            kind: "turn_completion",
            requestIds: []
        }), t);

        readKiroV3Info(info({ kind: "turn_completion", requestIds: "r1" }), t);

        expect(t.charged).toEqual([{ spend: [{ amount: 0.08, unit: "credits" }], note: undefined }]);
    });

    it("skips a replayed turn, so resuming never charges twice", () => {

        const t = turn();

        expect(readKiroV3Info(info({
            promptTurnSummaries: [{ unit: "credit", unitPlural: "credits", usage: 0.08 }],
            kind: "turn_completion",
            replay: true
        }), t)).toBeUndefined();

        expect(readKiroV3Info(info({ kind: "context_usage", usagePercentage: 2, replay: true }), t)).toBeUndefined();
        expect(t.charged).toEqual([]);
    });

    it("leaves every other kind alone, and does not throw on shapes it does not know", () => {

        const t = turn();

        expect(readKiroV3Info(info({ kind: "turn_start", turnStart: true }), t)).toBeUndefined();
        expect(readKiroV3Info(info({ kind: "focus_update", status: "idle" }), t)).toBeUndefined();
        expect(readKiroV3Info({ sessionUpdate: "session_info_update", title: "Hi" }, t)).toBeUndefined();
        expect(readKiroV3Info(info({ kind: "context_usage", usagePercentage: "high" }), t)).toBeUndefined();
        expect(readKiroV3Info(undefined, t)).toBeUndefined();
        expect(t.charged).toEqual([]);
    });
});

/** `_kiro/account/getUsage`'s answer, as observed - the plan name redacted there, a stand-in here. */
const GET_USAGE = {
    success: true,
    message: "Plan: KIRO PRO | 1 usage breakdowns",
    data: {
        planName: "KIRO PRO",
        billingCycleReset: "2026-10-01",
        overagesEnabled: true,
        isEnterprise: true,
        usageBreakdowns: [{
            resourceType: "CREDIT", displayName: "Credits", used: 1773.85, limit: 1000, percentage: 177,
            currentOverages: 773.85, overageRate: 0.04, overageCharges: 30.954089757124, currency: "USD", hasLimit: true
        }],
        bonusCredits: [],
        addOnCredits: [],
        overageCapable: true
    }
};

describe("askKiroV3Usage", () => {

    it("asks for the account's usage and reports it without money", async () => {

        const t = turn(async () => GET_USAGE);

        const event = await askKiroV3Usage(t);

        expect(t.requests).toEqual([{ method: KIRO_V3_USAGE, params: { sessionId: "S2" } }]);

        expect(event).toMatchObject({
            kind: "notice",
            text: "Account: Credits 1,774 of 1,000 (177%)",
            account: {
                overLimit: true,
                rows: expect.arrayContaining([
                    { key: "Plan", value: "KIRO PRO" },
                    { key: "Resets", value: "2026-10-01" },
                    { key: "Credits used", value: "1,774 of 1,000" }
                ])
            }
        });
    });

    it("stops asking once the engine says it has no such method", async () => {

        const t = turn(async () => { throw Object.assign(new Error("Method not found"), { code: -32601 }); });

        expect(await askKiroV3Usage(t)).toBeUndefined();
        expect(await askKiroV3Usage(t)).toBeUndefined();

        expect(t.requests).toHaveLength(1);
    });

    it("asks again after any other failure", async () => {

        const t = turn(async () => { throw Object.assign(new Error("Internal error"), { code: -32603 }); });

        await askKiroV3Usage(t);
        await askKiroV3Usage(t);

        expect(t.requests).toHaveLength(2);
    });
});

describe("the kiro-v3 extension", () => {

    it("is registered under kiro-v3, reads session_info_update, its MCP status, MCP governance, warnings and command output, and nothing on v2's channels", () => {

        expect(ACP_EXTENSIONS["kiro-v3"]).toBe(kiroV3Extension);
        expect(Object.keys(kiroV3Extension.updates ?? {})).toEqual([KIRO_V3_INFO]);
        expect(Object.keys(kiroV3Extension.notifications ?? {})).toEqual([
            KIRO_V3_MCP_STATUS, KIRO_V3_MCP_GOVERNANCE, KIRO_V3_SYSTEM_NOTIFY, KIRO_V3_RATE_LIMIT, KIRO_V3_MODE_NOT_FOUND, "_kiro/customAgent/config_error",
            KIRO_V3_SHELL_OUTPUT
        ]);
        expect(Object.keys(kiroV3Extension.notifications ?? {}).some(method => method.startsWith("_kiro.dev/"))).toBe(false);
    });

    it("asks for the account at the start too", async () => {

        const t = turn(async () => GET_USAGE);

        expect(await kiroV3Extension.atStart!(t)).toHaveLength(1);
        expect(t.requests).toEqual([{ method: KIRO_V3_USAGE, params: { sessionId: "S2" } }]);
    });

    it("returns the account after a turn, or nothing", async () => {

        expect(await kiroV3Extension.afterTurn!(turn(async () => GET_USAGE))).toHaveLength(1);
        expect(await kiroV3Extension.afterTurn!(turn(async () => ({ success: false })))).toEqual([]);
    });
});

/*
 * `_kiro/mcp/status`, in the shapes kiro-cli 2.24.1 sent live for two MCP
 * servers that could not start: "connecting" twice, then "failed" one by
 * one with "Connection closed".
 */
const server = (name: string, status: string, extra: Record<string, unknown> = {}) => ({ name, status, ...extra });

const CONNECTING = { sessionId: "S2", servers: [server("broken", "connecting"), server("echo", "connecting")] };
const HALF = { sessionId: "S2", servers: [server("broken", "failed", { failedAuthorization: false, errorMessage: "Connection closed" }), server("echo", "connecting")] };
const FAILED = {
    sessionId: "S2",
    servers: [
        server("broken", "failed", { failedAuthorization: false, errorMessage: "Connection closed" }),
        server("echo", "failed", { failedAuthorization: false, errorMessage: "Connection closed" })
    ]
};

describe("kiroV3McpText", () => {

    it("says nothing while a server is still connecting", () => {

        expect(kiroV3McpText(CONNECTING)).toBeUndefined();
        expect(kiroV3McpText(HALF)).toBeUndefined();
    });

    it("names each server's state on one line, with the reason a failed one gave", () => {

        expect(kiroV3McpText(FAILED)).toBe("MCP: broken failed - Connection closed · echo failed - Connection closed");
    });

    it("counts a connected server's tools, and says when one needs a sign-in (never its link) or is off", () => {

        expect(kiroV3McpText({
            servers: [
                server("ado", "connected", { tools: [{ name: "a" }, { name: "b" }] }),
                server("github", "failed", { failedAuthorization: true, authorizationUrl: "https://example.test/auth" }),
                server("jira", "disabled")
            ]
        })).toBe("MCP: ado connected (2 tools) · github failed - needs sign-in - use Sign in on its row in the Session panel · jira turned off");
    });

    it("names the servers the org's policy kept out", () => {

        expect(kiroV3McpText({ servers: [], accessModeFilteredServers: ["slack"], unresolvedRegistryServers: [{ name: "figma" }] }))
            .toBe("MCP: kept out by your org's MCP policy: slack, figma");
    });

    it("is nothing with no servers, and never throws on a shape it does not know", () => {

        expect(kiroV3McpText({ servers: [] })).toBeUndefined();
        expect(kiroV3McpText(undefined)).toBeUndefined();
        expect(kiroV3McpText({ servers: "nope" })).toBeUndefined();
    });
});

describe("readKiroV3McpStatus", () => {

    it("holds the line until the first message, then shows it once", async () => {

        const session = turn();

        expect(readKiroV3McpStatus(CONNECTING, session)).toBeUndefined();
        expect(readKiroV3McpStatus(FAILED, session)).toBeUndefined();

        const atStart = await kiroV3Extension.atStart!(session);

        expect(atStart.find(event => event.name === KIRO_V3_MCP_STATUS)).toMatchObject({
            kind: "notice", text: "MCP: broken failed - Connection closed · echo failed - Connection closed"
        });

        // The same state again says nothing.
        expect(readKiroV3McpStatus(FAILED, session)).toBeUndefined();
    });

    it("shows a change after the first message as it comes", async () => {

        const session = turn();

        await kiroV3Extension.atStart!(session);

        expect(readKiroV3McpStatus({ servers: [server("ado", "connected", { tools: [] })] }, session))
            .toMatchObject({ name: KIRO_V3_MCP_STATUS, text: "MCP: ado connected (0 tools)" });
    });

    it("carries the servers as data on the line it shows, held one too", async () => {

        const session = turn();

        readKiroV3McpStatus(FAILED, session);

        const atStart = await kiroV3Extension.atStart!(session);

        expect(atStart.find(event => event.name === KIRO_V3_MCP_STATUS)).toMatchObject({
            mcp: [
                { name: "broken", status: "failed", reason: "Connection closed" },
                { name: "echo", status: "failed", reason: "Connection closed" }
            ]
        });

        expect(readKiroV3McpStatus({ servers: [server("ado", "connected", { tools: [{}, {}] })] }, session))
            .toMatchObject({ mcp: [{ name: "ado", status: "connected", tools: 2 }] });
    });

    it("adds nothing at the start when no MCP status came", async () => {

        const atStart = await kiroV3Extension.atStart!(turn());

        expect(atStart.some(event => event.name === KIRO_V3_MCP_STATUS)).toBe(false);
    });

    it("keeps the sign-in link out of the line and out of the event's copy of the message", async () => {

        const session = turn();

        await kiroV3Extension.atStart!(session);

        const event = readKiroV3McpStatus({
            sessionId: "S2",
            servers: [server("github", "failed", { failedAuthorization: true, authorizationUrl: "https://example.test/auth?client_id=x" })]
        }, session);

        expect(JSON.stringify(event)).not.toContain("example.test");
        expect(event).toMatchObject({ raw: { sessionId: "S2", servers: [{ name: "github", status: "failed", failedAuthorization: true }] } });
    });
});

describe("withoutSignInLinks", () => {

    it("drops each server's authorizationUrl and keeps the rest", () => {

        expect(withoutSignInLinks({ a: 1, servers: [server("x", "failed", { authorizationUrl: "u", errorMessage: "e" }), server("y", "connected"), "odd"] }))
            .toEqual({ a: 1, servers: [{ name: "x", status: "failed", errorMessage: "e" }, { name: "y", status: "connected" }, "odd"] });
    });

    it("hands back anything else as it came", () => {

        expect(withoutSignInLinks(undefined)).toBeUndefined();
        expect(withoutSignInLinks({ servers: "nope" })).toEqual({ servers: "nope" });
    });
});

/* What Kiro lists on `initialize` as `agentCapabilities._meta.kiro.extensionMethods` - kiro-cli 3.6.2 lists compact, not getUsage. */
describe("kiroV3Lists - Compact only when Kiro lists it", () => {

    const withCapabilities = (capabilities: unknown) => {

        const session = turn();

        session.note(AGENT_CAPABILITIES, capabilities);

        return session;
    };

    it("is true for a request on the list, false for one off it", () => {

        const session = withCapabilities({ _meta: { kiro: { extensionMethods: [KIRO_V3_COMPACT, "_kiro/session/context"] } } });

        expect(kiroV3Lists(session, KIRO_V3_COMPACT)).toBe(true);
        expect(kiroV3Extension.canCompact!(session)).toBe(true);
        expect(kiroV3Extension.canCompact!(withCapabilities({ _meta: { kiro: { extensionMethods: ["_kiro/session/context"] } } }))).toBe(false);
    });

    it("counts every request as there when Kiro sends no list (an older Kiro)", () => {

        expect(kiroV3Extension.canCompact!(withCapabilities({ loadSession: true }))).toBe(true);
        expect(kiroV3Extension.canCompact!(turn())).toBe(true);
    });
});

/*
 * The Sign in button, in the shapes kiro-cli 3.6.2's own code uses:
 * `_kiro/mcp/resetServer` `{ sessionId, serverName, startOAuth }` answered
 * `{ success: true }`, and `_kiro/openExternalUrl` `{ url, serverName, ... }`
 * sent while the reset waits.
 */
describe("MCP sign-in", () => {

    const LINK = "https://login.example.test/authorize?client_id=c&response_type=code";

    /** A session whose reset sends the sign-in page the way Kiro does, before it answers. */
    function signing(page: (session: ReturnType<typeof turn> & { openLink(url: string): boolean }) => Promise<unknown> = async () => undefined) {

        const opened: string[] = [];

        const session = Object.assign(turn(), { openLink: (url: string) => { opened.push(url); return true; } });

        session.request = async (method: string, params: unknown) => {

            session.requests.push({ method, params });

            await page(session);

            return { success: true };
        };

        return { session, opened };
    }

    it("restarts the server's sign-in and opens the page Kiro sends for it", async () => {

        const { session, opened } = signing(session => openKiroV3SignInPage({ url: LINK, serverName: "github", oauthCompletion: "callback" }, session));

        expect(await signInKiroV3Mcp(session, " github ")).toEqual({ ok: true });
        expect(session.requests).toEqual([{ method: KIRO_V3_MCP_RESET, params: { sessionId: "S2", serverName: "github", startOAuth: true } }]);
        expect(opened).toEqual([LINK]);
    });

    it("says so when Kiro sent no page, or refused the restart", async () => {

        expect(await signInKiroV3Mcp(signing().session, "github"))
            .toMatchObject({ ok: false, reason: expect.stringContaining("sent no sign-in page") });

        const refusing = turn(async () => { throw new Error("MCP governance is disabled by your organization"); });

        expect(await signInKiroV3Mcp(refusing, "github"))
            .toEqual({ ok: false, reason: "Kiro could not restart github: MCP governance is disabled by your organization" });

        expect(await signInKiroV3Mcp(turn(async () => ({ success: false })), "github"))
            .toEqual({ ok: false, reason: "Kiro did not restart github." });

        expect(await signInKiroV3Mcp(turn(), "  ")).toEqual({ ok: false, reason: "No MCP server was named." });
    });

    it("refuses a page for a server nobody clicked Sign in on, and one after its sign-in ended", async () => {

        const { session, opened } = signing();

        await expect(openKiroV3SignInPage({ url: LINK, serverName: "github" }, session)).rejects.toThrow("clicked Sign in");

        await signInKiroV3Mcp(session, "github");

        await expect(openKiroV3SignInPage({ url: LINK, serverName: "github" }, session)).rejects.toThrow("clicked Sign in");
        expect(opened).toEqual([]);
    });

    it("refuses a page that is not a web address, and one for another server", async () => {

        const { session, opened } = signing(async session => {

            await expect(openKiroV3SignInPage({ url: "file:///C:/Windows/notepad.exe", serverName: "github" }, session)).rejects.toThrow("not a web address");
            await expect(openKiroV3SignInPage({ url: LINK, serverName: "slack" }, session)).rejects.toThrow("clicked Sign in");
            await expect(openKiroV3SignInPage({ url: LINK }, session)).rejects.toThrow("clicked Sign in");
        });

        expect((await signInKiroV3Mcp(session, "github")).ok).toBe(false);
        expect(opened).toEqual([]);
    });

    it("is offered by the kiro-v3 extension, which tells Kiro it takes the page request", () => {

        expect(kiroV3Extension.signInMcp).toBeDefined();
        expect(Object.keys(kiroV3Extension.requests ?? {})).toContain(KIRO_V3_OPEN_URL);
        expect(kiroV3Extension.clientMeta).toMatchObject({ kiro: { openExternalUrl: true } });
    });
});

describe("kiroV3McpList", () => {

    it("lists each named server with its status, tool count, reason and sign-in need", () => {

        expect(kiroV3McpList({
            servers: [
                server("ado", "connected", { tools: [{}, {}, {}] }),
                server("github", "failed", { failedAuthorization: true, authorizationUrl: "https://x" }),
                server("broken", "failed", { errorMessage: "  Connection\n closed " }),
                server("off", "disabled"),
                server("slow", "connecting"),
                { status: "connected" },
                { name: "nostatus" }
            ]
        })).toEqual([
            { name: "ado", status: "connected", tools: 3 },
            { name: "github", status: "failed", needsSignIn: true },
            { name: "broken", status: "failed", reason: "Connection closed" },
            { name: "off", status: "disabled" },
            { name: "slow", status: "connecting" }
        ]);
    });

    it("is empty when there is no server list", () => {

        expect(kiroV3McpList(undefined)).toEqual([]);
        expect(kiroV3McpList({ servers: "no" })).toEqual([]);
    });
});

/* `_kiro/mcp/governance_disabled`, in the shape KAS 2.24.1's own code sends: `{ sessionId, reason }`. */
describe("readKiroV3McpGovernance", () => {

    it("names each known reason in plain words, and an unknown one as sent", () => {

        expect(kiroV3GovernanceText({ sessionId: "S2", reason: "admin_disabled" })).toBe(
            "MCP: off - your org's Kiro admin turned MCP off. No MCP server was started, "
            + "including the ones sent from settings.json (reason: admin_disabled).");
        expect(kiroV3GovernanceText({ reason: "api_failure" }))
            .toContain("Kiro could not read your org's Kiro settings, so it turned MCP off to be safe");
        expect(kiroV3GovernanceText({ reason: "something_new" })).toContain("(reason: something_new)");
        expect(kiroV3GovernanceText(undefined)).toBe(
            "MCP: off - your org's Kiro settings turned MCP off. No MCP server was started, "
            + "including the ones sent from settings.json.");
    });

    it("holds the line until the first message, shows it before the status line, and only once", async () => {

        const session = turn();

        expect(readKiroV3McpGovernance({ reason: "admin_disabled" }, session)).toBeUndefined();
        expect(readKiroV3McpStatus(FAILED, session)).toBeUndefined();

        const atStart = await kiroV3Extension.atStart!(session);

        expect(atStart.map(event => event.name).slice(0, 2)).toEqual([KIRO_V3_MCP_GOVERNANCE, KIRO_V3_MCP_STATUS]);
        expect(atStart[0]).toMatchObject({ kind: "notice", text: expect.stringContaining("(reason: admin_disabled)") });

        expect(readKiroV3McpGovernance({ reason: "admin_disabled" }, session)).toBeUndefined();
    });

    it("shows one that comes after the first message straight away", async () => {

        const session = turn();

        await kiroV3Extension.atStart!(session);

        expect(readKiroV3McpGovernance({ reason: "api_failure" }, session))
            .toMatchObject({ name: KIRO_V3_MCP_GOVERNANCE, kind: "notice" });
    });

});

/*
 * Kiro's warnings, in the shapes KAS 0.66.70's own code (kiro-cli 3.0.0)
 * sends. None was observed: each needs a real turn, which costs credits.
 */
describe("Kiro v3 warnings", () => {

    const notify = (method: string, params: unknown, session: ReturnType<typeof turn>) =>
        kiroV3Extension.notifications![method](params, session);

    it("words Kiro's own notices by level", () => {

        expect(kiroV3SystemText({ level: "info", message: "Model \"claude-opus-4.5\" isn't available for the current account. Switched to Auto." }))
            .toBe("Kiro: Model \"claude-opus-4.5\" isn't available for the current account. Switched to Auto.");
        expect(kiroV3SystemText({ level: "warning", message: "MCP servers ado, github are still connecting." }))
            .toBe("Kiro warning: MCP servers ado, github are still connecting.");
        expect(kiroV3SystemText({ level: "error", message: "  broken\n  thing " })).toBe("Kiro error: broken thing");
        expect(kiroV3SystemText({ level: "warning", message: "" })).toBeUndefined();
        expect(kiroV3SystemText(undefined)).toBeUndefined();
    });

    it("says a rate limit is Kiro being overloaded, with Kiro's message when it gave one", () => {

        expect(kiroV3RateLimitText({ sessionId: "S2", message: "Too many requests." }))
            .toBe("Kiro is overloaded - the model has no capacity right now: Too many requests.");
        expect(kiroV3RateLimitText({ sessionId: "S2" })).toBe("Kiro is overloaded - the model has no capacity right now.");
    });

    it("names the mode Kiro does not have, what it runs instead, and the agent file it skipped", () => {

        expect(kiroV3ModeNotFoundText({ sessionId: "S2", requestedAgent: "reviewer", fallbackAgent: "vibe" }))
            .toBe("Kiro has no mode \"reviewer\" - it runs in Default mode instead.");
        expect(kiroV3ModeNotFoundText({
            requestedAgent: "reviewer",
            fallbackAgent: "vibe",
            skipped: { path: "C:/x/.kiro/agents/reviewer.json", reasonCode: "parse_error", error: "Unexpected token" }
        })).toBe("Kiro has no mode \"reviewer\" - it runs in Default mode instead. "
            + "Its agent file was skipped (C:/x/.kiro/agents/reviewer.json): Unexpected token.");
        expect(kiroV3ModeNotFoundText({ requestedAgent: "reviewer", fallbackAgent: "plan", skipped: { reasonCode: "gated" } }))
            .toBe("Kiro has no mode \"reviewer\" - it runs in plan mode instead. Its agent file was skipped: gated.");
        expect(kiroV3ModeNotFoundText({ fallbackAgent: "vibe" })).toBeUndefined();
    });

    it("says which model Kiro switched to mid-turn, or why it could not", () => {

        expect(kiroV3FallbackText({ kind: "model_fallback", from: "claude-sonnet-4.5", to: "auto", scope: "turn", trigger: "availability" }))
            .toBe("Kiro switched the model from claude-sonnet-4.5 to auto for this turn - it was not available.");
        expect(kiroV3FallbackText({ from: "glm-5", to: "auto", trigger: "refusal" }))
            .toBe("Kiro switched the model from glm-5 to auto - it refused the request.");
        expect(kiroV3FallbackText({ from: "glm-5", trigger: "availability", reason: "chainExhausted" }))
            .toBe("Kiro could not switch away from glm-5 after it was not available - every other model was already tried (reason: chainExhausted).");
        expect(kiroV3FallbackText({ from: "glm-5", trigger: "availability", reason: "raceLost" }))
            .toBe("Kiro could not switch away from glm-5 after it was not available (reason: raceLost).");
    });

    it("says a turn is waiting for another session", () => {

        expect(kiroV3QueuedText({ kind: "queued", activeSessionId: "sess_1" }))
            .toBe("Waiting - Kiro is busy with another session (sess_1). This turn starts when that one ends.");
        expect(kiroV3QueuedText({})).toBe("Waiting - Kiro is busy with another session. This turn starts when that one ends.");
    });

    it("reads model_fallback and queued off session_info_update once the session has started, and skips a replay", async () => {

        const session = turn();

        await kiroV3Extension.atStart!(session);

        expect(readKiroV3Info(info({ kind: "model_fallback", from: "glm-5", to: "auto", trigger: "availability" }), session))
            .toMatchObject({ name: KIRO_V3_INFO, kind: "notice", text: expect.stringContaining("from glm-5 to auto") });
        expect(readKiroV3Info(info({ kind: "queued", activeSessionId: "sess_1" }), session))
            .toMatchObject({ kind: "notice", text: expect.stringContaining("sess_1") });
        expect(readKiroV3Info(info({ kind: "queued", replay: true }), session)).toBeUndefined();
    });

    it("shows a warning after the first message at once, and not as a heartbeat", async () => {

        const session = turn();

        await kiroV3Extension.atStart!(session);

        const event = notify(KIRO_V3_RATE_LIMIT, { sessionId: "S2", message: "Busy." }, session);

        expect(event).toMatchObject({ name: KIRO_V3_RATE_LIMIT, kind: "notice", text: expect.stringContaining("overloaded") });
        expect((event as { progress?: boolean }).progress).toBeUndefined();
    });

    it("holds warnings from before the first message and shows them at the start, in order, after the MCP line and only once", async () => {

        const session = turn();

        expect(notify(KIRO_V3_MODE_NOT_FOUND, { requestedAgent: "reviewer", fallbackAgent: "vibe" }, session)).toBeUndefined();
        expect(readKiroV3McpStatus(FAILED, session)).toBeUndefined();
        expect(notify(KIRO_V3_SYSTEM_NOTIFY, { level: "info", message: "Switched to Auto." }, session)).toBeUndefined();
        expect(notify(KIRO_V3_SYSTEM_NOTIFY, { level: "info", message: "" }, session)).toBeUndefined();

        const atStart = await kiroV3Extension.atStart!(session);

        expect(atStart.map(event => event.name)).toEqual([KIRO_V3_MCP_STATUS, KIRO_V3_MODE_NOT_FOUND, KIRO_V3_SYSTEM_NOTIFY]);
        expect(atStart[2]).toMatchObject({ kind: "notice", text: "Kiro: Switched to Auto." });

        expect(await kiroV3Extension.atStart!(session)).toEqual([]);
    });
});

/* The end-of-turn "Review changes" request, as kiro-cli 2.24.1 sent it live with Autopilot off. */
describe("kiroV3TurnApproval", () => {

    const REVIEW = {
        sessionId: "S2",
        toolCall: { toolCallId: "turn_approval_1", status: "pending", title: "Review changes" },
        options: [
            { optionId: "accept", name: "Accept changes", kind: "allow_once" },
            { optionId: "reject", name: "Reject changes", kind: "reject_once" }
        ],
        _meta: { kiro: { type: "turn_approval", executionId: "e1", files: [{ path: "C:\\repo\\src\\probe.txt", toolCallId: "tooluse_1" }] } }
    };

    it("accepts it, naming the files, and hands the files over for the folder check", () => {

        expect(kiroV3TurnApproval(REVIEW)).toEqual({
            optionId: "accept",
            paths: ["C:\\repo\\src\\probe.txt"],
            line: "Kiro asked to review this turn's changes (probe.txt) - accepted, since each change was already allowed when it was made."
        });
    });

    it("leaves every other request alone", () => {

        expect(kiroV3TurnApproval({ ...REVIEW, _meta: { kiro: { toolId: "fs_write" } } })).toBeUndefined();
        expect(kiroV3TurnApproval({ ...REVIEW, options: [{ optionId: "reject", kind: "reject_once" }] })).toBeUndefined();
        expect(kiroV3TurnApproval(undefined)).toBeUndefined();
    });
});

/* `_kiro/session/compact`: `{ sessionId }` in, `{ success }` out - read from KAS 2.24.1's code. */
describe("compactKiroV3", () => {

    it("asks Kiro to compact this session, and says it worked", async () => {

        const session = turn(async () => ({ success: true }));

        expect(await compactKiroV3(session)).toEqual({ ok: true });
        expect(session.requests).toEqual([{ method: KIRO_V3_COMPACT, params: { sessionId: "S2" } }]);
    });

    it("says why when Kiro declines or fails", async () => {

        expect(await compactKiroV3(turn(async () => ({ success: false }))))
            .toMatchObject({ ok: false, reason: expect.stringContaining("gave no reason") });

        expect(await compactKiroV3(turn(async () => { throw new Error("session_not_found"); })))
            .toEqual({ ok: false, reason: "Kiro could not compact: session_not_found" });
    });

    it("is what the kiro-v3 extension compacts with", () => {

        expect(kiroV3Extension.compact).toBeDefined();
    });
});

/* `_kiro/compaction/select`, in the shape kiro-cli 3.11.1 sent it, live. */
describe("Kiro's question before it compacts", () => {

    const tool = (id: string, name: string, input: unknown, resultTokens: number, inputTokens = 20) =>
        ({ id, kind: "tool", tool: name, input: JSON.stringify(input).slice(0, 2000), tokens: inputTokens + resultTokens, resultTokens, head: "..." });

    const message = (id: string, role: string) => ({ id, kind: "message", role, tokens: 5000, head: "..." });

    /** `old` calls, then ten small ones that are never cut. */
    const ask = (old: unknown[], currentTokens = 100_000, more: Record<string, unknown> = {}) => ({
        sessionId: "S2",
        compactionId: "c1",
        trigger: "manual",
        budget: { currentTokens, ceilingTokens: 700_000, summaryMaxTokens: 50_000 },
        goal: ["..."],
        items: [message("m1", "user"), ...old, message("m2", "assistant"), ...Array.from({ length: 10 }, (_, at) => tool(`new${at}`, "read_file", { path: "new.ts" }, 9000))],
        pinned: ["m1", "new9"],
        ...more
    });

    const plan = (params: unknown) => planCompactCut(readCompactAsk(params)!);

    /** A session that records a cancel, and whose compact ends when the test says. */
    const asked = () => {

        let end: (result: unknown) => void = () => undefined;

        const compacted = new Promise<unknown>(resolve => { end = resolve; });
        const cancels: number[] = [];

        return { cancels, end: (result: unknown) => end(result), session: { ...turn(() => compacted), cancel: async () => { cancels.push(1); } } };
    };

    it("tells Kiro it wants to be asked, and answers the question", () => {

        expect(kiroV3Extension.clientMeta).toMatchObject({ kiro: { compactionSelect: { timeoutMs: 15_000 } } });
        expect(kiroV3Extension.requests?.[KIRO_V3_COMPACT_SELECT]).toBeDefined();
        expect(kiroV3Extension.compactCutsFirst).toBe(true);
    });

    it("shortens old reads and commands, and leaves messages and the newest ten calls alone", () => {

        const cut = plan(ask([tool("a", "read_file", { path: "a.ts" }, 30_000), tool("b", "execute_pwsh", { command: "npm test" }, 20_000)]));

        expect(cut.decisions).toEqual([{ id: "a", action: "truncate" }, { id: "b", action: "truncate" }]);
        expect(cut.enough).toBe(true);
        expect(cut.percent).toBe(49);
    });

    it("drops an old file write and names the file in the note, since Kiro drops the path too", () => {

        const cut = plan(ask([
            tool("a", "fs_write", { path: "D:\\shop\\a.ts", text: "x".repeat(5000) }, 20, 20_000),
            tool("b", "str_replace", { path: "D:\\shop\\a.ts", oldStr: "x", newStr: "y" }, 20, 20_000),
            tool("c", "tool_call", { tool_id: "fs_append", arguments: { path: "b.ts", text: "z" } }, 20, 900)
        ]));

        expect(cut.decisions.map(one => one.action)).toEqual(["drop", "drop", "drop"]);
        expect(cut.note).toContain("Files written or edited by the calls that were removed: D:\\shop\\a.ts, b.ts.");
    });

    it("never drops a write whose path was cut off Kiro's list", () => {

        const cut = plan(ask([tool("a", "str_replace", { newStr: "x".repeat(5000), oldStr: "y", path: "a.ts" }, 20, 20_000)]));

        expect(cut.decisions).toEqual([]);
        expect(cut.enough).toBe(false);
    });

    it("leaves alone what Kiro does not let go, and what is already short", () => {

        const cut = plan(ask([tool("sub", "invoke_sub_agent", {}, 50_000), tool("short", "read_file", { path: "a.ts" }, 90)], 100_000, { pinned: ["sub"] }));

        expect(cut.decisions).toEqual([]);
    });

    it("is not enough under 30%, or when it leaves more than Kiro's ceiling", () => {

        expect(plan(ask([tool("a", "read_file", { path: "a.ts" }, 29_000)])).enough).toBe(false);
        expect(plan(ask([tool("a", "read_file", { path: "a.ts" }, 31_000)])).enough).toBe(true);
        expect(plan(ask([tool("a", "read_file", { path: "a.ts" }, 31_000)], 100_000, { budget: { currentTokens: 100_000, ceilingTokens: 60_000 } })).enough).toBe(false);
    });

    it("sends the cut without asking Kiro for a summary", async () => {

        expect(await answerCompactSelect(ask([tool("a", "read_file", { path: "a.ts" }, 50_000)]), turn())).toEqual({
            mode: "select",
            kasSummary: false,
            decisions: [{ id: "a", action: "truncate" }],
            note: "The output of older tool calls was cut to make room. No message was removed. Read a file again before you rely on what it contains."
        });
    });

    it("stops a compact the person asked for when the cut is too small, and offers the summary", async () => {

        const { session, cancels, end } = asked();
        const result = compactKiroV3(session);

        let answered = false;
        const answer = answerCompactSelect(ask([tool("a", "read_file", { path: "a.ts" }, 12_500)]), session).then(one => { answered = true; return one; });

        await new Promise(resolve => setTimeout(resolve, 5));

        // "decline" makes Kiro write its summary, so it waits for the stop.
        expect(cancels).toHaveLength(1);
        expect(answered).toBe(false);

        end({ success: false });

        expect(await result).toEqual({
            ok: false,
            reason: "Cutting old tool output would free only about 12% of the context, which is too little. No model call was made.",
            offerSummary: true
        });
        expect(await answer).toEqual({ mode: "decline" });
    });

    it("lets Kiro write its summary when the person chose it, however much a cut would free", async () => {

        const { session, cancels, end } = asked();
        const result = compactKiroV3(session, true);

        expect(await answerCompactSelect(ask([tool("a", "read_file", { path: "a.ts" }, 50_000)]), session)).toEqual({ mode: "decline" });

        end({ success: true });

        expect(await result).toEqual({ ok: true });
        expect(cancels).toHaveLength(0);
    });

    it("lets Kiro write its summary when it compacts by itself and the cut is too small", async () => {

        const { session, cancels } = asked();

        expect(await answerCompactSelect(ask([], 100_000, { trigger: "auto" }), session)).toEqual({ mode: "decline" });
        expect(await answerCompactSelect({ something: "else" }, session)).toEqual({ mode: "decline" });
        expect(cancels).toHaveLength(0);
    });

    it("forgets a compact once it ended", async () => {

        const { session, cancels, end } = asked();
        const result = compactKiroV3(session);

        end({ success: true });
        await result;

        expect(await answerCompactSelect(ask([]), session)).toEqual({ mode: "decline" });
        expect(cancels).toHaveLength(0);
    });
});
/*
 * `_kiro/tools/content_chunk`, in the shape kiro-cli 3.7.1's own code
 * sends: each piece only the new text.
 */
describe("Kiro v3 command output while it runs", () => {

    const chunk = (text: string, toolCallId = "call-1") =>
        ({ sessionId: "S2", toolCallId, content: { type: "content", content: { type: "text", text } } });

    it("tells Kiro it takes the output while a command runs", () => {

        expect(kiroV3Extension.clientMeta).toMatchObject({ kiro: { streamingShellContent: true } });
    });

    it("says it reads live output, so Kiro's commands get no 'not supported' note", () => {

        expect(kiroV3Extension.liveOutput).toBe(true);
    });

    it("shows everything so far on the call's row, pieces joined", () => {

        const t = turn();

        expect(readKiroV3ShellOutput(chunk("one\n"), t)).toEqual({
            name: KIRO_V3_SHELL_OUTPUT, raw: chunk("one\n"), kind: "tool.output", callId: "call-1", text: "one\n", linesCut: 0
        });

        t.clock.at = 2000;

        expect(readKiroV3ShellOutput(chunk("two\n"), t)).toMatchObject({ callId: "call-1", text: "one\ntwo\n" });
    });

    it("keeps pieces that come too soon and shows them with the next one", () => {

        const t = turn();

        readKiroV3ShellOutput(chunk("a"), t);

        t.clock.at = 1050;

        expect(readKiroV3ShellOutput(chunk("b"), t)).toBeUndefined();

        t.clock.at = 1100;

        expect(readKiroV3ShellOutput(chunk("c"), t)).toMatchObject({ text: "abc" });
    });

    it("keeps each call's output apart", () => {

        const t = turn();

        readKiroV3ShellOutput(chunk("first", "call-1"), t);

        t.clock.at = 1010;

        expect(readKiroV3ShellOutput(chunk("second", "call-2"), t)).toMatchObject({ callId: "call-2", text: "second" });
    });

    it("drops a piece for a call the session has ended", () => {

        const t = turn();

        readKiroV3ShellOutput(chunk("running"), t);

        t.live.end("call-1");
        t.clock.at = 3000;

        expect(readKiroV3ShellOutput(chunk("late"), t)).toBeUndefined();
    });

    it("drops what it does not know: no call id, no text, not text", () => {

        const t = turn();

        expect(readKiroV3ShellOutput(undefined, t)).toBeUndefined();
        expect(readKiroV3ShellOutput({ toolCallId: "call-1" }, t)).toBeUndefined();
        expect(readKiroV3ShellOutput(chunk(""), t)).toBeUndefined();
        expect(readKiroV3ShellOutput({ ...chunk("x"), toolCallId: "" }, t)).toBeUndefined();
        expect(readKiroV3ShellOutput({ toolCallId: "call-1", content: { type: "content", content: { type: "image", data: "x" } } }, t)).toBeUndefined();
    });

    it("is read through the extension like Kiro's other messages", () => {

        expect(kiroV3Extension.notifications![KIRO_V3_SHELL_OUTPUT](chunk("hi"), turn())).toMatchObject({ kind: "tool.output", text: "hi" });
    });
});
