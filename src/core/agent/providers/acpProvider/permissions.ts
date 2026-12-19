import * as path from "path";

import { AcpExtension } from "../acpExtensions";
import { AcpApprovalOutcome, AcpPermissionOption, AcpPermissionToolCall, acpPermission } from "../acpApproval";
import { pathsIn } from "../pathJail";
import type { PathJail } from "../pathJail";
import { acpCall, askCard, gatePermission, UNANSWERED_NOTE, UNANSWERED_TEXT } from "../../permissions";
import type { GateCall, PermissionGate } from "../../permissions";
import { AskHook } from "../../AgentSession";
import { AcpAgentSession } from "./agentSession";
import { SET_CONFIG_OPTION, type AcpAgentContext, type AcpSessionResponse } from "./acpSdk";
import { choicesOf } from "./aiSettings";

/*
 * Answering the agent's permission requests, and refusing tools that are turned off.
 */

/**
 * The tool a permission request is for, when the host turned it off -
 * see `ProviderDeps.toolsOff`. Named by the runtime's extension when it
 * can tell (Kiro v3), else by the request's title. Case is ignored.
 *
 * @param request The whole permission request - where Kiro v3 puts the
 *                tool's own id (`_meta.kiro.toolId`), beside the tool call.
 *
 * Exported for tests.
 */
export function turnedOffTool(
    toolCall: AcpPermissionToolCall | undefined,
    extensions: readonly AcpExtension[],
    toolsOff: readonly string[],
    request?: unknown
): string | undefined {

    if (!toolsOff.length)
        return undefined;

    const names = [
        ...extensions.map(extension => extension.toolName?.(toolCall, request)),
        toolCall?.title?.trim()
    ].filter((one): one is string => typeof one === "string" && one.length > 0).map(one => one.toLowerCase());

    return toolsOff.find(off => names.includes(off.toLowerCase()));
}

/**
 * The first path a permission request names that is one of `refuse` -
 * see `AgentSessionConfig.refuseWrites`. Read from the call's
 * `locations` and its input, the same places the folder check reads.
 * Case is ignored on Windows, where the disk ignores it.
 *
 * Exported for tests.
 */
export function refusedWrite(
    toolCall: AcpPermissionToolCall | undefined,
    refuse: readonly string[],
    workingDirectory: string | undefined,
    isWindows: boolean = process.platform === "win32"
): string | undefined {

    if (!refuse.length || !toolCall)
        return undefined;

    const key = (one: string) => {

        const resolved = path.resolve(workingDirectory ?? ".", one);

        return isWindows ? resolved.toLowerCase() : resolved;
    };

    const refused = new Set(refuse.map(key));

    return pathsIn(toolCall).find(one => refused.has(key(one)));
}

/**
 * One `session/request_permission` under our own check: the
 * same decision every provider gets, answered with the agent's own
 * options. ACP cannot carry a reason back, so a "no" is the agent's
 * "reject once"; "always" is never picked.
 */
export async function gatedAcpAnswer(input: {
    gate: PermissionGate;
    jail: PathJail;
    toolCall: AcpPermissionToolCall | undefined;
    requested: AcpPermissionToolCall | undefined;
    options: readonly AcpPermissionOption[];
    answer: { optionId: string; paths: string[]; line: string } | undefined;
    params: unknown;
    /** The runtime says this is one of Eesha Code's connector tools: it runs, see {@link CONNECTORS_SERVER}. */
    ownTool?: boolean;
    session: AcpAgentSession | undefined;
    ask: AskHook | undefined;
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void;
}): Promise<AcpApprovalOutcome> {

    const { gate, jail, toolCall, requested, options, answer, params, session, log } = input;

    const title = toolCall?.title ?? "(untitled)";

    const yes = (): AcpApprovalOutcome => {

        const chosen = options.find(one => one.kind === "allow_once") ?? options.find(one => one.kind === "allow");

        if (chosen)
            return { outcome: { outcome: "selected", optionId: chosen.optionId } };

        log?.(`Denied ${title}: the agent offered only an "always" answer, which would stop it asking about later calls.`, "system");

        return { outcome: { outcome: "cancelled" } };
    };

    const no = (): AcpApprovalOutcome => {

        const refusal = options.find(one => one.kind === "reject_once") ?? options.find(one => one.kind.startsWith("reject"));

        return refusal
            ? { outcome: { outcome: "selected", optionId: refusal.optionId } }
            : { outcome: { outcome: "cancelled" } };
    };

    // The runtime's extension answers this one itself (Kiro v3's review
    // of the files it changed). Its files are still held to the folders.
    // The gate checks them, not the jail: a folder added from a card
    // during this turn is not in the jail yet, and refusing the review
    // makes Kiro throw that folder's new files away.
    if (answer && options.some(one => one.optionId === answer.optionId)) {

        // A side chat changes nothing, so there is nothing to keep.
        if (gate.readOnly) {

            log?.(`Denied ${title}: a side chat only reads`, "system");

            return no();
        }

        const far = gate.outside({ tool: title, what: "edit", paths: answer.paths, writes: true }, jail);

        if (far) {

            log?.(`Denied ${title}: ${far} is outside this chat's folders (${jail.roots.join(", ")}, and any added from a card)`, "system");

            return no();
        }

        log?.(answer.line, "system");

        return { outcome: { outcome: "selected", optionId: answer.optionId } };
    }

    const call: GateCall = input.ownTool ? { tool: title, what: "housekeeping" } : acpCall(toolCall);
    const shown = acpPermission(toolCall);
    // The person's hooks first: a block from one wins. Only a call the
    // runtime asks about gets here - see docs/phase-2/1-hooks.md, section 7.
    const decision = (await gate.beforeTool?.(call)) ?? gate.decide(call, jail);

    const mark = (note: string, refused = false): void =>
        session?.allowedWithoutAsking(
            gatePermission(shown.tool, shown.input, { note, ...(refused ? { refused: true } : {}) }), params, requested?.toolCallId);

    if (decision.verdict === "allow") {

        if (decision.note)
            mark(decision.note);

        return yes();
    }

    if (decision.verdict === "deny") {

        log?.(`Denied ${title}: ${decision.note}`, "system");

        mark(decision.note, true);

        return no();
    }

    if (!input.ask) {

        if (decision.card.type === "outside") {

            log?.(`Denied ${title}: ${decision.card.shown} is outside the chat's folders, and nobody is watching to ask.`, "system");

            return no();
        }

        log?.("A permission card is due, but nobody is watching this session, so the request was allowed once.", "system");

        return yes();
    }

    const answered = await askCard(input.ask, gate, call, decision.card, shown.input);

    if (!answered) {

        log?.(`Permission request (${title}): ${UNANSWERED_TEXT}`, "system");

        mark(UNANSWERED_NOTE, true);

        return { outcome: { outcome: "cancelled" } };
    }

    log?.(`Permission request (${title}) answered: ${answered.note}`, "system");

    mark(answered.note, !answered.allow);

    return answered.allow ? yes() : no();
}

/**
 * Sets the agent's own "ask before using a tool" option to the value its
 * extension names - see `AcpExtension.permissionOption`. Does nothing
 * when no extension names one, or the agent did not offer it on this
 * session.
 *
 * @returns the line to log, or undefined when nothing was set.
 */
export async function applyPermissionOption(
    ctx: AcpAgentContext,
    session: { sessionId: string; newSessionResponse: Partial<AcpSessionResponse> },
    extensions: readonly AcpExtension[],
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void
): Promise<string | undefined> {

    const wanted = extensions.map(extension => extension.permissionOption).find(Boolean);

    if (!wanted)
        return undefined;

    const option = (session.newSessionResponse.configOptions ?? [])
        .find(one => one.id === wanted.id && one.type === "select");

    if (!option)
        return undefined;

    const value = wanted.value;

    await ctx.request(SET_CONFIG_OPTION, { sessionId: session.sessionId, configId: option.id, value });

    const choice = choicesOf(option).find(one => one.value === value);
    const line = `${option.name}: ${value}${choice ? ` (${choice.name})` : ""}.`;

    log?.(line, "system");

    return line;
}
