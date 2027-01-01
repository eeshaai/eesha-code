import { ContextUsage, ModelSpend, Spend, addSpend } from "../../../models/run";
import { planFromAcp, planText } from "../../plan";
import { LINE_LIMIT, asText, clip, describeArguments, toolLabel, toolPath as inputPath, toolTitle } from "../describe";
import { AgentEvent, DELTA_INTERVAL_MS, DeltaChannel } from "../../AgentSession";
import { LiveOutput, LiveOutputPiece } from "../../liveOutput";
import { AcpSpeaker } from "../acpSubagents";
import { PROMPT, type AcpCost, type AcpPromptResponse, type AcpSessionUpdate, type AcpToolCallUpdate, type AcpUsage } from "./acpSdk";
import { acpFailureReason, acpOutputText, readTerminalOutput, toolPath } from "./toolUpdates";
import { agentTitle } from "./sessionStart";

/*
 * Turning ACP session updates into Eesha events, and describing usage, cost and why a turn stopped.
 */

/** The key of the main agent's text buffer in {@link AcpEventTranslator}. A sub agent's is its id. */
export const MAIN_SPEAKER = "";

/** The text one speaker has written since its buffer was last settled. */
export interface AcpWriting {

    /** The sub agent's name, put on its finished text. Absent for the main agent. */
    agent?: string;

    message: string;

    reasoning: string;
}

/** A tool call in flight, as the translator remembers it. */
interface AcpCall {

    /** What its row is titled. */
    tool: string;

    started: number;

    /** The runtime's own name for the tool, its title and its ACP kind, as last sent. */
    name: string;
    title: string;
    kind: string;

    /**
     * Set when the call was reported before its arguments: the arguments
     * said so far, as JSON. Empty until the first ones come.
     */
    late?: string;
}

/** Whether a call's raw input says anything: not missing, and not `{}`. */
function hasInput(rawInput: unknown): boolean {

    return rawInput !== undefined && rawInput !== null
        && (typeof rawInput !== "object" || Object.keys(rawInput).length > 0);
}

/**
 * ACP's `session/update` in the engine's terms.
 *
 * Buffers `agent_message_chunk` / `agent_thought_chunk` text per turn
 * and flushes each as one `message` / `reasoning` event when the turn
 * stops. That completed event is the only one logged and stored.
 *
 * While the text is arriving it also publishes the buffer so far as an
 * ephemeral `delta`, throttled to {@link DELTA_INTERVAL_MS}, so a
 * surface can paint the answer as it is written. Nothing painted this
 * way is kept: the flush behind it is what a reader gets back.
 *
 * Exported so tests can drive the translation in isolation.
 */
export class AcpEventTranslator {

    /**
     * The text each speaker is writing: the main agent's under
     * {@link MAIN_SPEAKER}, a sub agent's under its id. One buffer for all
     * of them joined a sub agent's answer and the main agent's into one
     * paragraph. In the order each speaker started writing, which is the
     * order {@link settle} gives them out.
     */
    private readonly writing = new Map<string, AcpWriting>();

    /** The last status shown for each compaction id - see the `compaction_update` case. */
    private readonly compactions = new Map<string, string>();

    /** The agent's own message already said that the running compaction finished - see {@link saidCompaction}. */
    private compactionSaid = false;

    /**
     * What vendor messages charged this turn, and their note - see
     * {@link charge}. Spent and cleared by {@link flush}, not by
     * {@link reset}: a charge that lands after one turn's end goes on
     * the next bill rather than nowhere.
     */
    private charges: Spend[] = [];

    private chargeNote?: string;

    /** How many model calls the vendor messages said this turn made - 0 when none said. */
    private callCount = 0;

    /**
     * When each speaker's channels last published a delta - see
     * {@link DELTA_INTERVAL_MS}. Kept when a buffer is settled, so text
     * right after a tool call is throttled the same as before it.
     */
    private readonly lastDelta = new Map<string, { message: number; reasoning: number }>();

    /**
     * @param now Injected so a test can pin the throttle rather than
     *            wait out real milliseconds.
     */
    constructor(private readonly now: () => number = () => Date.now()) { }

    /**
     * An extension published the agent's own line for a finished
     * compaction. Kiro sends two messages for one: its own, which says
     * more, then ACP's bare `completed`. That one gets no second line.
     */
    public saidCompaction(): void {

        this.compactionSaid = true;
    }

    /** The speaker's buffer, started empty on its first piece of text. */
    private bufferOf(speaker: AcpSpeaker | undefined): AcpWriting {

        const key = speaker?.id ?? MAIN_SPEAKER;
        const found = this.writing.get(key);

        if (found)
            return found;

        const started: AcpWriting = { ...(speaker ? { agent: speaker.name } : {}), message: "", reasoning: "" };

        this.writing.set(key, started);

        return started;
    }

    /**
     * The speaker's buffer so far as a `delta`, or nothing while the
     * throttle holds. Each carries the whole of the channel's text, so a
     * dropped one costs nothing - the next supersedes it.
     */
    private painting(channel: DeltaChannel, name: string, raw: unknown, speaker: AcpSpeaker | undefined): AgentEvent | undefined {

        const key = speaker?.id ?? MAIN_SPEAKER;
        const last = this.lastDelta.get(key) ?? { message: 0, reasoning: 0 };
        const now = this.now();

        this.lastDelta.set(key, last);

        if (now - last[channel] < DELTA_INTERVAL_MS)
            return undefined;

        last[channel] = now;

        return { name, raw, kind: "delta", channel, text: this.bufferOf(speaker)[channel] };
    }

    /**
     * A `tool.update` for a call that was reported before its arguments,
     * when this update says more of them. claude-agent-acp sends an empty
     * `tool_call` as the model starts writing the call, then one update
     * per argument. Without this the row stays "Terminal" or "Edit", and
     * nothing says which command ran or which file was changed.
     */
    private lateInput(toolCallId: string, update: AcpToolCallUpdate): AgentEvent | undefined {

        const call = this.calls.get(toolCallId);

        if (!call || call.late === undefined)
            return undefined;

        call.title = asText(update.title) || call.title;
        call.kind = asText(update.kind) || call.kind;

        if (!hasInput(update.rawInput))
            return undefined;

        const said = JSON.stringify(update.rawInput);

        if (said === call.late)
            return undefined;

        call.late = said;
        call.tool = (call.kind === "execute" ? toolLabel("shell", update.rawInput) : toolLabel(call.name, update.rawInput))
            ?? toolTitle(call.title || call.kind || "tool", update.rawInput);

        const detail = describeArguments(update.rawInput);
        const path = toolPath(update) ?? inputPath(update.rawInput);

        return {
            name: "tool_call_update",
            raw: update,
            kind: "tool.update",
            tool: call.tool,
            callId: toolCallId,
            ...(detail ? { detail } : {}),
            ...(path ? { path } : {}),
            wholeInput: update.rawInput
        };
    }

    /** Tool calls in flight, by ACP's own `toolCallId` - the name a completion update does not always repeat. */
    private readonly calls = new Map<string, AcpCall>();

    /**
     * What running calls printed so far - from terminal output in a
     * standard update (see `readTerminalOutput`) and from a vendor's own
     * message, handed in by its extension through {@link print}.
     */
    private readonly live = new LiveOutput(() => this.now());

    /**
     * Adds what a running call printed and returns everything so far when
     * it is time to show it - see `AcpExtensionTurn.print`.
     */
    print(callId: string, piece: string, how: LiveOutputPiece): string | undefined {

        return this.live.print(callId, piece, how);
    }

    /** How many lines were cut from the front of what {@link print} last gave - see `AcpExtensionTurn.linesCut`. */
    linesCut(callId: string): number | undefined {

        return this.live.linesCut(callId);
    }

    /**
     * The last cost `usage_update` reported, already formatted.
     *
     * Cumulative for the whole session, which is why it survives
     * {@link reset} - and why it is spent on the turn bill rather than
     * logged on arrival: the update repeats on a timer, and saying the
     * same sentence again with a bigger number is not news.
     */
    private cost = "";

    /**
     * The cumulative amount the last `usage_update` carried, and how
     * much of it earlier turn bills have already reported. The
     * difference is what the turn just finished charged - the figure
     * the bill notice carries, so a surface adding bills up never
     * counts the same dollar twice.
     */
    private costSoFar?: AcpCost;

    private billed = 0;

    /**
     * What the turn charged since the last bill - see {@link costSoFar}.
     * Nothing when the agent has never priced itself.
     */
    private charged(): Spend | undefined {

        const amount = this.costSoFar?.amount;

        if (typeof amount !== "number")
            return undefined;

        const charged = amount >= this.billed ? amount - this.billed : amount;

        this.billed = amount;

        return { amount: charged, unit: this.costSoFar?.currency || "USD" };
    }

    /**
     * The model the session runs on - the one picked for it, or the
     * agent's own choice when none was. Each turn's bill is filed under
     * it, because Kiro says what a turn charged but never which model
     * it was for. `auto` when the agent picks per turn: that is all
     * anybody knows. Kept across {@link reset}; the session updates it
     * when the agent says its model changed.
     */
    model?: string;

    /** A vendor message's charge for the turn in flight - see `AcpExtensionTurn.charge`, which the session routes here. */
    charge(spend: readonly Spend[], note?: string, calls?: number): void {

        this.charges = addSpend(this.charges, spend);

        if (note)
            this.chargeNote = note;

        if (calls && calls > 0)
            this.callCount += calls;
    }

    /** Called before each new `prompt()`, so a turn's buffers start empty. */
    reset(): void {

        this.writing.clear();
    }

    /**
     * The text written so far as finished `reasoning` / `message`
     * events, with those buffers emptied: one speaker's, by its key
     * ({@link MAIN_SPEAKER} for the main agent), or every speaker's when
     * no key is given. A sub agent's events carry its name.
     *
     * Called before a tool call is published, not only at the turn's
     * end. Without it the text written after the call would join the text
     * written before it: the live paragraph would keep growing above the tool
     * row, and the whole turn's text would be stored after every tool call.
     */
    settle(speaker?: string): AgentEvent[] {

        const events: AgentEvent[] = [];

        for (const key of speaker === undefined ? [...this.writing.keys()] : [speaker]) {

            const writing = this.writing.get(key);

            if (!writing)
                continue;

            const agent = writing.agent ? { agent: writing.agent } : {};

            if (writing.reasoning)
                events.push({ name: "agent_thought_chunk", raw: undefined, kind: "reasoning", text: writing.reasoning, ...agent });

            if (writing.message)
                events.push({ name: "agent_message_chunk", raw: undefined, kind: "message", text: writing.message, ...agent });

            this.writing.delete(key);
        }

        return events;
    }

    /**
     * The turn's end as events, in the order a reader wants them: what
     * the agent thought, what it said, what the turn cost, and why it
     * stopped when that was not simply "it finished". Without the last
     * two, an ACP turn that hit a token ceiling or was refused would
     * reach the log as an ordinary, silent finish.
     */
    flush(response?: AcpPromptResponse): AgentEvent[] {

        const events = this.settle();

        // What this turn charged: the agent's running total less what
        // earlier bills took. The line says this, not the running total -
        // a turn that cost nothing (a failed `/compact`) would read as the
        // whole session's cost.
        const own = response?.usage || this.cost ? this.charged() : undefined;

        const bill = describeAcpUsage(
            response?.usage,
            own ? describeAcpCost({ amount: own.amount, currency: own.unit }) ?? "" : "");

        // ACP's own figures and whatever a vendor message charged, on
        // one line - an agent may send either, or both.
        const cost = addSpend(own ? [own] : [], this.charges);

        const calls = this.callCount;

        const tokens = acpTokens(response?.usage);

        const text = [
            bill,
            ...this.charges.map(describeCharge),
            this.chargeNote,
            calls ? `(${calls} model ${calls === 1 ? "call" : "calls"})` : ""
        ]
            .filter(Boolean)
            .join(" ");

        this.charges = [];
        this.chargeNote = undefined;
        this.callCount = 0;

        if (text)
            events.push({
                name: PROMPT,
                raw: response,
                kind: "notice",
                text: `Turn finished - ${text}`,
                ...(cost.length ? { cost } : {}),

                // The same charge filed under the session's model, so
                // the usage table has a model to put it under. Never
                // counted twice: the table reads the models when they
                // carry a cost, and the turn's charge only when not.
                // The turn's tokens ride on the same entry, so a surface
                // can show them beside the charge.
                ...((cost.length || tokens) && this.model
                    ? { models: [{ model: this.model, ...(cost.length ? { cost } : {}), ...tokens }] }
                    : {}),
                ...(calls ? { calls } : {})
            });

        const stopped = describeStopReason(response?.stopReason, response);

        if (stopped)
            events.push(stopped);

        this.reset();

        return events;
    }

    /**
     * One update as an event, or nothing. `speaker` is the sub agent that
     * sent it (see `AcpSubagents`), left out for the main agent: its text
     * goes in its own buffer, and every event carries its name.
     */
    translate(update: AcpSessionUpdate, speaker?: AcpSpeaker): AgentEvent | undefined {

        const event = this.translateOne(update, speaker);

        return event && speaker ? { ...event, agent: speaker.name } : event;
    }

    private translateOne(update: AcpSessionUpdate, speaker: AcpSpeaker | undefined): AgentEvent | undefined {

        switch (update.sessionUpdate) {

            case "agent_message_chunk":

                if (update.content?.type !== "text")
                    return undefined;

                this.bufferOf(speaker).message += update.content.text;

                return this.painting("message", "agent_message_chunk", update, speaker);

            case "agent_thought_chunk":

                if (update.content?.type !== "text")
                    return undefined;

                this.bufferOf(speaker).reasoning += update.content.text;

                return this.painting("reasoning", "agent_thought_chunk", update, speaker);

            case "tool_call": {

                const toolCallId = asText(update.toolCallId);

                // A call ACP marks as running a command is named by its
                // command, the way every runtime's command is ("Executing
                // 'npm test'", shown as "Run npm test"). Kiro's title for
                // one is the model's sentence about it ("Read a file that
                // does not exist"), which the row cut short before the
                // raw arguments. A command not sent yet keeps the title.
                const tool = (asText(update.kind) === "execute" ? toolLabel("shell", update.rawInput) : undefined)
                    ?? toolTitle(asText(update.title) || asText(update.kind) || "tool", update.rawInput);

                if (toolCallId) {

                    this.calls.set(toolCallId, {
                        tool,
                        started: Date.now(),
                        name: asText((update as { name?: unknown }).name),
                        title: asText(update.title),
                        kind: asText(update.kind),
                        ...(hasInput(update.rawInput) ? {} : { late: "" })
                    });
                    this.live.start(toolCallId);
                }

                const detail = describeArguments(update.rawInput) || asText(update.title) || undefined;
                const path = toolPath(update);

                return {
                    name: "tool_call",
                    raw: update,
                    kind: "tool.start",
                    tool,
                    ...(toolCallId ? { callId: toolCallId } : {}),
                    ...(detail ? { detail } : {}),
                    ...(path ? { path } : {}),
                    call: JSON.stringify(update),
                    ...(update.rawInput !== undefined && update.rawInput !== null ? { wholeInput: update.rawInput } : {})
                };
            }

            case "tool_call_update": {

                const status = asText(update.status);
                const toolCallId = asText(update.toolCallId);

                // A running command's output, for an agent that sends it
                // as terminal output - see `readTerminalOutput`.
                const piece = toolCallId ? readTerminalOutput(update) : undefined;
                const printed = piece ? this.live.print(toolCallId, piece.piece, piece.how) : undefined;

                // The arguments of a call that was reported without them.
                const given = printed ? undefined : this.lateInput(toolCallId, update);

                if (given && status !== "completed" && status !== "failed" && status !== "cancelled")
                    return given;

                // Any other update that is not a terminal status is a
                // content revision on a call already logged as started -
                // not worth a second log line each time one arrives, the
                // same call `CopilotEventTranslator` makes for
                // `tool.execution_progress`.
                if (status !== "completed" && status !== "failed" && status !== "cancelled") {

                    if (!printed)
                        return undefined;

                    const running = this.calls.get(toolCallId);
                    const linesCut = this.live.linesCut(toolCallId);

                    return {
                        name: "tool_call_update",
                        raw: update,
                        kind: "tool.output",
                        callId: toolCallId,
                        text: printed,
                        ...(linesCut !== undefined ? { linesCut } : {}),
                        ...(running ? { tool: running.tool } : {})
                    };
                }

                const call = toolCallId ? this.calls.get(toolCallId) : undefined;

                if (toolCallId)
                    this.calls.delete(toolCallId);

                // What the call printed while it ran. It is the call's
                // only output when the agent sent it as terminal output:
                // claude-agent-acp then leaves it out of the end.
                const ran = toolCallId ? this.live.end(toolCallId) : undefined;

                // A failed call's detail is why it failed, in the words
                // the agent wrote for a person.
                const detail = (status === "completed"
                    ? describeArguments(update.rawOutput)
                    : acpFailureReason((update as { content?: unknown }).content, update.rawOutput))
                    || ran;

                const whole = acpOutputText((update as { content?: unknown }).content, update.rawOutput) || ran;

                return {
                    name: "tool_call_update",
                    raw: update,
                    kind: "tool.end",
                    ...(toolCallId ? { callId: toolCallId } : {}),
                    tool: call?.tool ?? "tool",
                    success: status === "completed",
                    ...(detail ? { detail: clip(detail, LINE_LIMIT) } : {}),
                    ...(call ? { ms: Date.now() - call.started } : {}),
                    ...(whole ? { wholeOutput: whole } : {})
                };
            }

            // The whole plan each time - the chat's plan strip shows the newest.
            case "plan": {

                const plan = planFromAcp(update.entries);

                return {
                    name: "plan",
                    raw: update,
                    kind: "notice",
                    text: planText(plan),
                    plan
                };
            }

            case "current_mode_update":

                return {
                    name: "current_mode_update",
                    raw: update,
                    kind: "notice",
                    text: `Mode: ${asText(update.currentModeId)}`
                };

            case "usage_update": {

                // The cost is a figure ACP sends nowhere else, so it is
                // kept and spent on the next `flush`. The window fill
                // goes out now as a heartbeat notice - it replaces the
                // last one, so repeating on a timer stacks nothing up.
                this.cost = describeAcpCost(update.cost) ?? this.cost;

                if (update.cost && typeof update.cost.amount === "number")
                    this.costSoFar = update.cost;

                const context = acpContext(update);

                if (!context)
                    return undefined;

                return {
                    name: "usage_update",
                    raw: update,
                    kind: "notice",
                    progress: true,
                    text: `Context ${Math.round((context.used / context.size) * 100)}% of ${context.size} tokens used`,
                    context
                };
            }

            case "session_info_update": {

                // A title the agent gave the conversation - ACP's own
                // field. Kiro v3 sends the start of the message first,
                // then a short one it writes; one live line, the newest.
                // One made from our own instructions is left out.
                const title = agentTitle(update.title);

                return title
                    ? { name: "session_info_update", raw: update, kind: "notice", progress: true, text: `Title: ${title}`, title }
                    : undefined;
            }

            // The agent shortening the conversation to fit its window -
            // sent only because we said we take it (see
            // `COMPACTION_CAPABILITIES`). The same lines the other
            // runtimes' compaction becomes. Each later update with the
            // same id carries the new status, so a repeat costs nothing.
            case "compaction_update": {

                // claude-agent-acp sends `completed` twice for one
                // compaction: one line per status.
                const id = asText((update as { compactionId?: unknown }).compactionId);
                const status = asText(update.status);

                if (id && this.compactions.get(id) === status)
                    return undefined;

                if (id)
                    this.compactions.set(id, status);

                const said = this.compactionSaid;

                this.compactionSaid = false;

                // The agent's own line is already there - see `saidCompaction`.
                if (said && status === "completed")
                    return undefined;

                return describeCompaction(update);
            }

            // The summary the agent wrote of what it dropped - text
            // for the model, not a line for the chat.
            case "compaction_summary_chunk":
            case "available_commands_update":
            case "user_message_chunk":

                // Runtime bookkeeping, or an echo of what we sent -
                // nothing a person reading the log needs a line for.
                return undefined;

            default:

                return { name: update.sessionUpdate || "unknown", raw: update, kind: "other" };
        }
    }
}

/**
 * The turn's bill as one line, or nothing when the agent counted
 * nothing.
 *
 * Cache reads and writes are folded into "in": the split matters for
 * pricing archaeology, not for the "what did this stage cost me"
 * question the line answers.
 *
 * `usage` is marked unstable in ACP's own schema, so every field is
 * read as optional and an agent that sends none of it costs no line.
 */
export function describeAcpUsage(usage: AcpUsage | undefined, cost = ""): string | undefined {

    const parts: string[] = [];

    if (usage) {

        const read = (usage.inputTokens ?? 0)
            + (usage.cachedReadTokens ?? 0)
            + (usage.cachedWriteTokens ?? 0);

        parts.push(`tokens in=${read} out=${usage.outputTokens ?? 0}`);
    }

    if (cost)
        parts.push(cost);

    return parts.length ? parts.join(" ") : undefined;
}

/**
 * A turn's `usage` as a model's token figures: "in" counts the cache
 * the same way {@link describeAcpUsage} does, and the cached share is
 * the cache reads - ACP's own field, or the ones an extension found
 * already inside `inputTokens`. Nothing when the agent sent no counts.
 *
 * Exported for tests.
 */
export function acpTokens(usage: AcpUsage | undefined): Pick<ModelSpend, "inputTokens" | "outputTokens" | "cachedTokens"> | undefined {

    if (!usage || (typeof usage.inputTokens !== "number" && typeof usage.outputTokens !== "number"))
        return undefined;

    const cached = (usage.cachedReadTokens ?? 0) + (usage.cachedInsideTokens ?? 0);

    return {
        inputTokens: (usage.inputTokens ?? 0) + (usage.cachedReadTokens ?? 0) + (usage.cachedWriteTokens ?? 0),
        outputTokens: usage.outputTokens ?? 0,
        ...(cached > 0 ? { cachedTokens: cached } : {})
    };
}

/**
 * The context window from a `usage_update`, or nothing when the agent
 * gave no size to measure against. ACP counts the whole only, so
 * there is no breakdown.
 */
export function acpContext(update: AcpSessionUpdate): ContextUsage | undefined {

    if (typeof update.used !== "number" || typeof update.size !== "number" || update.size <= 0)
        return undefined;

    return { used: update.used, size: update.size };
}

/**
 * The session's cost so far, from a `usage_update`.
 *
 * `$` only for USD: ACP sends an ISO 4217 code beside the amount, and
 * printing another currency with a dollar sign would be a lie the log
 * gives no way to catch.
 */
export function describeAcpCost(cost: AcpCost | undefined): string | undefined {

    if (!cost || typeof cost.amount !== "number")
        return undefined;

    return !cost.currency || cost.currency === "USD"
        ? `cost=$${cost.amount.toFixed(4)}`
        : `cost=${cost.amount.toFixed(4)} ${cost.currency}`;
}

/**
 * A vendor message's charge as text - `0.785 credits`. Up to three
 * decimals, trailing zeros dropped: Kiro bills fractions of a credit.
 *
 * Exported for tests.
 */
export function describeCharge(spend: Spend): string {

    return `${Number(spend.amount.toFixed(3))} ${spend.unit}`;
}

/**
 * Why the turn stopped, when that is worth a line.
 *
 * `end_turn` is the clean finish and says nothing - the `idle` event
 * after it already reports that the turn is over. `cancelled` is this
 * engine's own {@link AcpAgentSession.abort} coming back the way the
 * protocol requires, so it is a notice rather than a failure.
 *
 * Every other reason means the agent stopped before the work was done,
 * so it becomes an `error` event - a run that hit a token ceiling
 * should not read as a run that finished.
 *
 * Exported for tests - the stop reasons come from ACP's own
 * `StopReason`, and an agent sending one this build has not seen still
 * gets a line naming it.
 */
export function describeStopReason(stopReason: string | undefined, raw?: unknown): AgentEvent | undefined {

    switch (stopReason) {

        case undefined:
        case "":
        case "end_turn":

            return undefined;

        case "cancelled":

            return { name: PROMPT, raw, kind: "notice", text: "The turn was cancelled." };

        case "refusal":

            return {
                name: PROMPT,
                raw,
                kind: "error",
                message: "The agent refused to continue, so the turn ended without finishing the work."
            };

        case "max_tokens":

            return {
                name: PROMPT,
                raw,
                kind: "error",
                message: "The turn ended early: the agent reached its maximum number of tokens."
            };

        case "max_turn_requests":

            return {
                name: PROMPT,
                raw,
                kind: "error",
                message: "The turn ended early: the agent reached its maximum number of requests for one turn."
            };

        default:

            return { name: PROMPT, raw, kind: "error", message: `The turn ended: ${stopReason}` };
    }
}

/**
 * The client capability that asks an agent to report compaction as
 * `compaction_update`. Without it claude-agent-acp reports a compaction
 * as a tool call instead.
 */
export const COMPACTION_CAPABILITIES = { compaction: {} };

/**
 * One `compaction_update` as a line, in the same words the Copilot CLI
 * extension uses for its own compaction. A status this build does not
 * know gives nothing.
 *
 * Exported for tests.
 */
export function describeCompaction(update: AcpSessionUpdate): AgentEvent | undefined {

    const name = "compaction_update";

    switch (asText(update.status)) {

        case "in_progress":

            return { name, raw: update, kind: "notice", progress: true, text: "The agent is compacting the conversation." };

        case "completed":

            return { name, raw: update, kind: "notice", text: "Conversation compacted.", compaction: {} };

        case "cancelled":

            return { name, raw: update, kind: "notice", text: "Compaction was cancelled." };

        case "failed": {

            const reason = asText((update as { error?: unknown }).error);

            return { name, raw: update, kind: "error", message: `Compaction failed: ${reason || "no reason given."}` };
        }

        default:

            return undefined;
    }
}
