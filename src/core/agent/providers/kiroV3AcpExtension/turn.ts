import type { ContextPart } from "../../../models/run";
import type { AgentEvent } from "../../AgentSession";
import type { AcpExtensionSession, AcpExtensionTurn } from "../acpExtensions";
import { accountNotice, kiroAccount, kiroCharges, kiroDuration, kiroParts } from "../kiroShared";
import { KIRO_V3_INFO, KIRO_V3_JOB_CANCEL, KIRO_V3_JOB_MOVE, KIRO_V3_SHELL_OUTPUT, KIRO_V3_STEER, KIRO_V3_USAGE, NO_USAGE, PARTS, STEERING } from "../kiroV3AcpExtension";
import { textOf, warning } from "./notices";

/*
 * Kiro v3 during a turn: steering it, stopping a command, model fallback, queued turns, charges, usage and a command's output.
 */

/**
 * `_session/steer` - hands a message to the running turn. Read from
 * kiro-cli 3.2.1's own code and tried live: params `{ sessionId,
 * message }` with `message` as plain text; the answer is `{ queued:
 * true, messageId }`, or `{ queued: false, messageId, dropped }` when the
 * turn moved on while the message was being saved. Kiro then reports it
 * as `steering_queued`, `steering_injected` and `steering_cleared` - see
 * {@link readKiroV3Steering}. A message that comes after the agent has
 * finished writing still gets an answer: Kiro runs one more turn for it
 * inside the same `session/prompt`.
 *
 * Exported for tests.
 */
export async function steerKiroV3(session: AcpExtensionSession, text: string): Promise<{ ok: boolean; reason?: string }> {

    if (!text.trim())
        return { ok: false, reason: "An empty message was not sent." };

    try {

        const result = await session.request(KIRO_V3_STEER, { sessionId: session.sessionId, message: text }) as
            { queued?: unknown; dropped?: unknown } | undefined;

        if (result?.queued === true)
            return { ok: true };

        return {
            ok: false,
            reason: `Kiro did not take your message into the running turn${textOf(result?.dropped) ? ` (${textOf(result?.dropped)})` : ""}. Send it again.`
        };

    } catch (error) {

        return { ok: false, reason: `Kiro did not take your message into the running turn: ${error instanceof Error ? error.message : String(error)}. Send it again.` };
    }
}

/**
 * Stops one command Kiro is running and lets the turn go on - the Stop
 * button on a running command's row (read from kiro-cli 3.7.1's own
 * code, not yet seen working):
 *
 *   1. `_kiro/job/moveToBackground` `{ sessionId, toolCallId }` - the
 *      command becomes a background job and its tool call returns to the
 *      model at once. Answers `{ outcome: "moved", jobId }`, or
 *      `"ended"`, `"not_movable"`, `"move_failed"`. Kiro refuses with
 *      "Background jobs are not enabled" when the session has none.
 *   2. `_kiro/job/cancel` `{ sessionId, jobId }` - stops that job. Answers
 *      `{ jobs: [{ jobId, wasRunning, confirmed }] }`.
 *   3. `_session/steer` with `text` - Kiro writes the tool's result
 *      itself ("moved to background"), so this is how the model hears
 *      the person stopped it, and why. It reads it at its next step.
 *
 * Exported for tests.
 */
export async function stopKiroV3Command(session: AcpExtensionSession, callId: string, text: string): Promise<{ ok: boolean; reason?: string }> {

    let jobId: string;

    try {

        const moved = await session.request(KIRO_V3_JOB_MOVE, { sessionId: session.sessionId, toolCallId: callId }) as
            { outcome?: unknown; jobId?: unknown } | undefined;

        if (moved?.outcome === "ended")
            return { ok: false, reason: "The command has already ended." };

        const id = textOf(moved?.jobId);

        if (moved?.outcome !== "moved" || !id)
            return { ok: false, reason: `Kiro cannot stop this command (${textOf(moved?.outcome) || "no answer"}).` };

        jobId = id;

    } catch (error) {

        return { ok: false, reason: `Kiro cannot stop this command: ${error instanceof Error ? error.message : String(error)}` };
    }

    try {

        const cancelled = await session.request(KIRO_V3_JOB_CANCEL, { sessionId: session.sessionId, jobId }) as
            { jobs?: Array<{ wasRunning?: unknown }> } | undefined;

        if (cancelled?.jobs?.[0]?.wasRunning === false)
            return { ok: false, reason: "The command ended before Kiro could stop it." };

    } catch (error) {

        return {
            ok: false,
            reason: `Kiro moved the command to the background but did not stop it: ${error instanceof Error ? error.message : String(error)}. It shows in Kiro's job list.`
        };
    }

    const told = await steerKiroV3(session, text);

    return told.ok
        ? { ok: true }
        : { ok: false, reason: `The command was stopped, but Kiro was not told why. ${told.reason ?? ""}`.trim() };
}

/**
 * Kiro's three steering kinds, as lines in the chat. `steering_queued`:
 * the message waits for the agent's next step. `steering_injected`: the
 * agent has it. `steering_cleared` lists the ids the turn is done with;
 * one never injected was dropped, and the person is told to send it again.
 *
 * Exported for tests.
 */
export function readKiroV3Steering(kiro: Record<string, unknown>, update: unknown, turn: AcpExtensionTurn): AgentEvent | undefined {

    const waiting = new Set(Array.isArray(turn.noted(STEERING)) ? turn.noted(STEERING) as string[] : []);
    const id = textOf(kiro.messageId);

    const line = (text: string): AgentEvent => ({ name: KIRO_V3_INFO, raw: update, kind: "notice", text });

    if (kiro.kind === "steering_queued") {

        if (id)
            turn.note(STEERING, [...waiting, id]);

        return line("Your message is waiting - Kiro adds it to the running turn at its next step.");
    }

    if (kiro.kind === "steering_injected") {

        if (id)
            turn.note(STEERING, [...waiting].filter(one => one !== id));

        return line("Kiro added your message to the running turn.");
    }

    const cleared = Array.isArray(kiro.messageIds) ? kiro.messageIds.filter((one): one is string => typeof one === "string") : [];
    const dropped = cleared.filter(one => waiting.has(one));

    turn.note(STEERING, [...waiting].filter(one => !cleared.includes(one)));

    return dropped.length
        ? line(`Kiro dropped ${dropped.length === 1 ? "your message" : `${dropped.length} of your messages`} before the agent read ${dropped.length === 1 ? "it" : "them"}. Send ${dropped.length === 1 ? "it" : "them"} again.`)
        : undefined;
}

/**
 * `session_info_update` kind `model_fallback` - `{ from, to?, scope?,
 * trigger, reason? }`. With `to`, Kiro switched the turn to another
 * model; without it, Kiro wanted to and could not, and `reason` says why.
 * `trigger` is `availability` or `refusal`. Model ids as Kiro lists them.
 *
 * Exported for tests.
 */
export function kiroV3FallbackText(kiro: Record<string, unknown>): string {

    const from = textOf(kiro.from) ?? "the model";
    const to = textOf(kiro.to);
    const trigger = textOf(kiro.trigger);
    const reason = textOf(kiro.reason);

    const why = trigger === "availability" ? "it was not available"
        : trigger === "refusal" ? "it refused the request"
            : trigger ? `trigger: ${trigger}` : undefined;

    if (to)
        return `Kiro switched the model from ${from} to ${to}${kiro.scope === "turn" ? " for this turn" : ""}`
            + `${why ? ` - ${why}` : ""}.`;

    const words: Record<string, string> = {
        noServedTarget: "no other model was available",
        chainExhausted: "every other model was already tried",
        unsafeToReissue: "sending the request again was not safe"
    };

    const cause = !reason ? ""
        : words[reason] ? ` - ${words[reason]} (reason: ${reason})`
            : ` (reason: ${reason})`;

    return `Kiro could not switch away from ${from}${why ? ` after ${why}` : ""}${cause}.`;
}

/**
 * `session_info_update` kind `queued` - `{ activeSessionId }`: this turn
 * waits until another session in the same Kiro process finishes its turn.
 *
 * Exported for tests.
 */
export function kiroV3QueuedText(kiro: Record<string, unknown>): string {

    const other = textOf(kiro.activeSessionId);

    return `Waiting - Kiro is busy with another session${other ? ` (${other})` : ""}. This turn starts when that one ends.`;
}

/**
 * One `session_info_update`, when it carries Kiro's `_meta` - a charge on
 * the turn's bill, a context notice, or a warning (a model switched
 * mid-turn, a turn waiting for another session). Anything else is left
 * alone.
 *
 * Exported for tests.
 */
export function readKiroV3Info(update: unknown, turn: AcpExtensionTurn): AgentEvent | undefined {

    const kiro = ((update as { _meta?: { kiro?: unknown } } | undefined)?._meta?.kiro ?? undefined) as
        Record<string, unknown> | undefined;

    if (!kiro || typeof kiro !== "object" || kiro.replay === true)
        return undefined;

    if (kiro.kind === "turn_completion") {

        const charges = kiroCharges(kiro.promptTurnSummaries);

        // Kiro adds one id to `requestIds` each time the main chat sends a
        // request to the model (read in kiro-cli 3.6.2's code). Calls made
        // by subagents, and Kiro's own side calls (picking a model on
        // `auto`, writing a compaction summary), are not in the list.
        const calls = Array.isArray(kiro.requestIds) ? kiro.requestIds.length : 0;

        if (charges.length || calls)
            turn.charge(charges, charges.length ? kiroDuration(kiro.elapsedTime) : undefined, calls || undefined);

        return undefined;
    }

    if (kiro.kind === "model_fallback")
        return warning(KIRO_V3_INFO, update, kiroV3FallbackText(kiro), turn);

    if (kiro.kind === "queued")
        return warning(KIRO_V3_INFO, update, kiroV3QueuedText(kiro), turn);

    if (kiro.kind === "steering_queued" || kiro.kind === "steering_injected" || kiro.kind === "steering_cleared")
        return readKiroV3Steering(kiro, update, turn);

    if (kiro.kind === "summarization_completed")
        return readKiroV3Summary(kiro, update);

    if (kiro.kind !== "context_usage")
        return undefined;

    const percent = typeof kiro.usagePercentage === "number"
        ? kiro.usagePercentage
        : (kiro.contextUsage as { usagePercentage?: unknown } | undefined)?.usagePercentage;

    if (typeof percent !== "number" || !Number.isFinite(percent))
        return undefined;

    // The newest breakdown, kept for the updates that carry only the
    // share - otherwise the card's parts would vanish mid-turn and come
    // back at its end.
    const fresh = kiroParts(kiro.breakdown);

    if (fresh.length)
        turn.note(PARTS, fresh);

    const parts = turn.noted(PARTS) as ContextPart[] | undefined;

    const share = Math.min(100, Math.max(0, percent));

    return {
        name: KIRO_V3_INFO,
        raw: update,
        kind: "notice",
        progress: true,
        text: `Context ${Math.round(share)}% used`,

        // A share with no size: `used` out of 100, flagged, so no page
        // prints it - or the parts beside it - against a window size.
        context: { used: share, size: 100, percentOnly: true, ...(parts?.length ? { parts } : {}) }
    };
}

/** The line for a compact that only cut old tool output. The share is left out when Kiro's counts do not give one. */
function kiroV3CutText(compaction: unknown): string {

    const { tokensBefore, tokensAfter, itemsDropped, itemsTruncated } = compaction as Record<string, unknown>;
    const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

    const before = count(tokensBefore);
    const after = count(tokensAfter);
    const calls = count(itemsDropped) + count(itemsTruncated);
    const share = after && before > after ? Math.round((1 - after / before) * 100) : 0;

    return `${share ? `Freed ${share}% of the context` : "Made room"} by cutting the output of ${calls || "older"} tool call${calls === 1 ? "" : "s"}. `
        + "No model call was made, and every message is still there.";
}

/**
 * Kiro's word that a compaction finished: `summarization_completed`,
 * with `summarization.status` and the summary it wrote. Seen live on
 * kiro-cli 3.10.2, sent just before `_kiro/session/compact` answers:
 * `{ kind, summarization: { status: "success", summary: {
 * conversationSummary, truncated } }, conversationSummary, truncated }`.
 * A status other than "success" is said as it is, with no compaction
 * mark, so our own "Not compacted" line stays.
 *
 * Since 3.11.1 a `compaction` beside them says who decided. `decidedBy`
 * "client": our cut was used, and the "summary" is only our note to the
 * agent (see `answerCompactSelect`). A `fallbackReason` other than
 * "declined": Kiro did not take our cut and wrote its summary.
 *
 * Exported for tests.
 */
export function readKiroV3Summary(kiro: Record<string, unknown>, update: unknown): AgentEvent {

    const summarization = (kiro.summarization ?? {}) as { status?: unknown; summary?: { conversationSummary?: unknown; truncated?: unknown } };
    const status = typeof summarization.status === "string" ? summarization.status : "";

    if (status !== "success")
        return { name: KIRO_V3_INFO, raw: update, kind: "notice", text: `Kiro's compaction ended with status "${status || "unknown"}".` };

    const compaction = (kiro.compaction ?? {}) as { decidedBy?: unknown; fallbackReason?: unknown };

    if (compaction.decidedBy === "client")
        return { name: KIRO_V3_INFO, raw: update, kind: "notice", text: kiroV3CutText(kiro.compaction), compaction: {} };

    const refused = typeof compaction.fallbackReason === "string" && compaction.fallbackReason !== "declined";

    const summary = [summarization.summary?.conversationSummary, kiro.conversationSummary].find(one => typeof one === "string" && one.trim()) as string | undefined;
    const truncated = summarization.summary?.truncated === true || kiro.truncated === true;

    return {
        name: KIRO_V3_INFO,
        raw: update,
        kind: "notice",
        text: `Kiro compacted the conversation into a summary${truncated ? " (Kiro cut the summary short)" : ""}.`
            + (refused ? ` It did not accept cutting old tool output (${String(compaction.fallbackReason)}), so this used a model call.` : ""),
        compaction: summary ? { summary } : {}
    };
}

/**
 * `_kiro/account/getUsage`, as an account notice. An engine that answers
 * "method not found" is not asked again this session.
 *
 * Exported for tests.
 */
export async function askKiroV3Usage(session: AcpExtensionSession): Promise<AgentEvent | undefined> {

    if (session.noted(NO_USAGE) === true)
        return undefined;

    let result: unknown;

    try {

        result = await session.request(KIRO_V3_USAGE, { sessionId: session.sessionId });

    } catch (error) {

        if ((error as { code?: unknown } | undefined)?.code === -32601)
            session.note(NO_USAGE, true);

        return undefined;
    }

    const account = kiroAccount(result);

    return account ? accountNotice(KIRO_V3_USAGE, result, account) : undefined;
}

/**
 * `_kiro/tools/content_chunk` - a running command's output, piece by
 * piece: `{ sessionId, toolCallId, content: { type: "content", content:
 * { type: "text", text } } }` (read from kiro-cli 3.7.1's own code).
 *
 * Kiro sends it only to a client that says `streamingShellContent`.
 * Without that, Kiro sends nothing while a command runs - only the whole
 * output once it ends. With it, the end still comes as before.
 *
 * Each piece is only the new text, so the pieces are joined. Kiro has
 * already grouped them and taken out secrets, and stops after a size
 * with a note saying so. `toolCallId` is the same id the `tool_call`
 * had, so the output goes on that row.
 *
 * Joined, cut and slowed down by the session (`AcpExtensionTurn.print`),
 * the same as every runtime's live output. A piece that comes after the
 * call ended (Kiro also uses this for a command moved to the background)
 * is dropped there.
 *
 * Exported for tests.
 */
export function readKiroV3ShellOutput(params: unknown, turn: AcpExtensionTurn): AgentEvent | undefined {

    const { toolCallId, content } = (params ?? {}) as { toolCallId?: unknown; content?: { content?: { type?: unknown; text?: unknown } } };

    const callId = textOf(toolCallId);
    const piece = content?.content?.type === "text" ? content.content.text : undefined;

    if (!callId || typeof piece !== "string")
        return undefined;

    const text = turn.print(callId, piece, "append");
    const linesCut = turn.linesCut(callId);

    return text
        ? { name: KIRO_V3_SHELL_OUTPUT, raw: params, kind: "tool.output", callId, text, ...(linesCut !== undefined ? { linesCut } : {}) }
        : undefined;
}
