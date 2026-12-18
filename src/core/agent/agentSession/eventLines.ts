import type { AccountUsage, AskOption, AskPermission, ContextUsage, McpServerState, ModelSpend, PlanStep, Spend } from "../../models/run";
import type { AgentEvent, AgentEventKind, DeltaChannel } from "../AgentSession";

/*
 * Events as log lines: what a line holds, the line for each event, and the texts for tools, permissions and questions.
 */

/**
 * A duration a person can read at a glance. Shared so a provider and a
 * surface spell "1.2s" the same way.
 */
export function describeDuration(ms: number): string {

    return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

/** One line of a session's log: what it says, and enough to render it. */
export interface AgentEventLine {

    /**
     * The line itself, with no attribution baked in - see {@link agent}.
     * {@link flatten} joins the two for a plain-text consumer.
     */
    text: string;

    stream: "stdout" | "stderr" | "system";

    /**
     * What produced the line, so a surface can tell prose from a tool
     * call from the model's thinking without parsing the text. The
     * stream cannot do this: most of what a session says is `system`.
     */
    kind: AgentEventKind;

    /** The sub-agent that produced it, if it was not the main agent. */
    agent?: string;

    /**
     * A tool call's own parts, on the two lines that are about one.
     * Carried beside `text` so a surface can draw a call as a call
     * without parsing "write_file done in 1.2s" back apart.
     */
    tool?: string;

    /** Which call the two lines are about - the vendor's own id. See the `tool.start` event. */
    callId?: string;

    /** What the call was given (`tool.start`), or why it failed and what came back (`tool.end`). */
    detail?: string;

    /** On a `tool.start` line: the call's arguments, whole - see the `tool.start` event. */
    wholeInput?: unknown;

    /** On a `tool.end` line: everything the call returned - see the `tool.end` event. */
    wholeOutput?: string;

    /** The vendor's verdict, on a finished call. */
    ok?: boolean;

    /** How long a finished call took, in milliseconds. */
    ms?: number;

    /** On a `tool.start` line: false when the runtime sends no output while the call runs - see the `tool.start` event. */
    liveOutput?: boolean;

    /** On a `tool.output` line: how many lines were cut from the front of its text - see the `tool.output` event. */
    linesCut?: number;

    /** A notice that replaces the last one like it - see the `notice` event. */
    progress?: boolean;

    /** On a `notice` line: what it charged - see the `notice` event. */
    cost?: Spend[];

    /** On a `notice` line: the charge split by model - see the `notice` event. */
    models?: ModelSpend[];

    /** On a `notice` line: how many model calls the charge covers - see the `notice` event. */
    calls?: number;

    /** On a `notice` line: how full the context window is - see the `notice` event. */
    context?: ContextUsage;

    /** On a `notice` line: the account's usage - see the `notice` event. */
    account?: AccountUsage;

    /** On a `notice` line: the MCP servers - see the `notice` event. */
    mcp?: McpServerState[];

    /** On a `notice` line: the conversation's name - see the `notice` event. */
    title?: string;

    /** On a `notice` line: the agent's plan - see the `notice` event. */
    plan?: PlanStep[];

    /** On an `ask` line: the id a reply must name - see the `ask` event. */
    askId?: string;

    /**
     * On an `ask` line: the question by itself, without the choices.
     * `text` has the choices written in as a numbered list for a plain
     * log; a surface that draws them as buttons needs the question
     * alone.
     */
    prompt?: string;

    /** On an `ask` line: the choices offered, when there were any. */
    options?: AskOption[];

    /** On an `ask` line: whether more than one choice may be picked. */
    multi?: boolean;

    /** On an `ask` line that is a permission request: what it asks to run. */
    permission?: AskPermission;

    /** On a `delta` line: which half of the answer it is painting. */
    channel?: DeltaChannel;

    /**
     * This line is for painting only - never logged, never stored. A
     * streaming delta carries the answer so far, so keeping every one
     * would store the same paragraph many times over. The completed
     * event that follows is the record.
     */
    ephemeral?: boolean;
}

/**
 * One line as plain text, with everything a panel would draw instead
 * written into it.
 *
 * For consumers that have nowhere to put the parts. `PluginContext.log`
 * carries a `LogMeta` and `ai@1` sends the parts, so surfaces skip
 * this. The sandbox still needs it: its log message is text and a
 * stream (see `sandbox/protocol.ts`).
 *
 * Kept out of `describeEvent` because a marker baked into `text` would
 * have to be stripped back off, and a line that really began
 * "Thinking:" would then be mislabelled.
 */
export function flatten(line: AgentEventLine): string {

    const marked = line.kind === "reasoning" ? `Thinking: ${line.text}`
        : line.kind === "message" ? `[AGENT]: ${line.text}`
        : line.text;

    return line.agent ? `[${line.agent}] ${marked}` : marked;
}

/**
 * One event as a line of log, or nothing when it is not worth one.
 *
 * Shared by every surface that shows a conversation, so they all show
 * the same one. Which events are worth a line is one decision, made
 * here.
 *
 * `stdout` is what the agent produced, `system` is everything that
 * explains how it got there, `stderr` is what went wrong.
 */
export function describeEvent(event: AgentEvent): AgentEventLine | undefined {

    switch (event.kind) {

        case "message":

            return { ...whose(event), text: event.text, stream: "stdout" };

        // On the system stream, not stdout: thinking is not the answer.
        case "reasoning":

            return { ...whose(event), text: event.text, stream: "system" };

        case "tool.start":

            return {
                ...whose(event),
                text: toolLine(event)
                    + (event.call ? `\n${event.call}` : ""),
                stream: "system",

                // Never empty. `ClaudeProvider` builds this from
                // `block.name ?? ""`, and a surface keyed on the name
                // would drop a nameless call entirely.
                tool: event.tool || "tool",

                ...(event.callId ? { callId: event.callId } : {}),

                // Only the "no" is worth carrying: it is what puts the
                // note on a running command.
                ...(event.liveOutput === false ? { liveOutput: false } : {}),

                detail: event.detail,

                ...(event.wholeInput !== undefined ? { wholeInput: event.wholeInput } : {})
            };

        case "tool.update":

            return {
                ...whose(event),
                text: toolLine(event),
                stream: "system",
                tool: event.tool || "tool",
                callId: event.callId,
                detail: event.detail,
                ...(event.wholeInput !== undefined ? { wholeInput: event.wholeInput } : {})
            };

        /*
         * Marked `ephemeral`, so it paints and is forgotten - the same
         * treatment a `delta` gets, and for the same reason: it carries
         * the whole output each time.
         */
        case "tool.output":

            return {
                ...whose(event),
                text: event.text,
                stream: "system",
                ...(event.tool ? { tool: event.tool } : {}),
                ...(event.callId ? { callId: event.callId } : {}),
                ...(event.linesCut !== undefined ? { linesCut: event.linesCut } : {}),
                ephemeral: true
            };

        // Logged even for a plain success: duration and result are
        // what a start line cannot say, and a call with no second line
        // is one that never returned.
        case "tool.end":

            return {
                ...whose(event),
                text: `${event.tool || "tool"} `
                    + `${event.success === false ? "failed" : "done"}`
                    + `${event.ms === undefined ? "" : ` in ${describeDuration(event.ms)}`}`
                    + `${event.detail ? ` - ${event.detail}` : ""}`,
                stream: "system",
                tool: event.tool || "tool",
                ...(event.callId ? { callId: event.callId } : {}),
                detail: event.detail,

                // `undefined` is "it did not say", which is not the
                // same as success.
                ok: event.success,
                ms: event.ms,

                ...(event.wholeOutput !== undefined ? { wholeOutput: event.wholeOutput } : {})
            };

        case "notice":

            return {
                ...whose(event),
                text: event.text,
                stream: "system",
                ...(event.progress ? { progress: true } : {}),
                ...(event.cost ? { cost: event.cost } : {}),
                ...(event.models ? { models: event.models } : {}),
                ...(event.calls ? { calls: event.calls } : {}),
                ...(event.context ? { context: event.context } : {}),
                ...(event.account ? { account: event.account } : {}),
                ...(event.mcp ? { mcp: event.mcp } : {}),
                ...(event.title ? { title: event.title } : {}),
                // Kept when empty: an empty plan says the agent dropped it.
                ...(event.plan ? { plan: event.plan } : {}),
                ...(event.permission ? { permission: event.permission } : {}),
                ...(event.callId ? { callId: event.callId } : {})
            };

        case "error":

            return { ...whose(event), text: event.message, stream: "stderr" };

        // On stdout, because it is the agent speaking to the person.
        // The choices go into the text as a numbered list for a plain
        // log, and beside it as parts for a surface that draws them.
        case "ask":

            return {
                ...whose(event),
                text: askText(event.prompt, event.options),
                stream: "stdout",
                askId: event.askId,
                prompt: event.prompt,
                ...(event.options?.length ? { options: event.options } : {}),
                ...(event.multi ? { multi: true } : {}),
                ...(event.permission ? { permission: event.permission } : {})
            };

        // The closing line for a question nobody answered. On stdout
        // with the ask's id - the same shape a person's answer has, so a
        // surface closes the question the same way.
        case "answer":

            return { ...whose(event), text: event.text, stream: "stdout", askId: event.askId };

        // Marked `ephemeral` to keep it out of the log and the store.
        // On the stream its channel would use, so thinking is painted
        // where thinking goes.
        case "delta":

            return {
                ...whose(event),
                text: event.text,
                stream: event.channel === "reasoning" ? "system" : "stdout",
                channel: event.channel,
                ephemeral: true
            };

        default:

            // `idle` and `other` say nothing a reader needs. They still
            // reach every subscriber.
            return undefined;
    }
}

/**
 * A tool call's summary line: its title, the runtime's own tool name in
 * brackets when it says something the title does not, then the
 * arguments - `Reading app.ts (Read): file_path=app.ts`. The name is
 * what the "turn off" setting takes, so it can be copied from
 * here.
 *
 * Exported for tests.
 */
export function toolLine(event: { tool: string; toolName?: string; detail?: string }): string {

    const name = event.toolName?.trim();
    const title = name && name.toLowerCase() !== event.tool.toLowerCase() ? `${event.tool} (${name})` : event.tool;

    return event.detail ? `${title}: ${event.detail}` : title;
}

/** The half of a line that says who produced it and what it is. */
export function whose(event: AgentEvent): { kind: AgentEventKind; agent?: string } {

    return event.agent ? { kind: event.kind, agent: event.agent } : { kind: event.kind };
}

/**
 * The notice for a permission request the engine answered "yes" to by
 * itself. Every provider raises the same one, so the chat thread shows
 * each call that ran without a card, with what it asked for.
 *
 * @param name   The vendor's name for the request, for the log.
 * @param raw    The vendor's request, untouched.
 * @param callId The vendor's id for the tool call the request was for, when it gave one.
 */
export function allowedNotice(name: string, raw: unknown, permission: AskPermission, callId?: string): AgentEvent {

    // The permission check says how it was decided (see `permissions/gate.ts`);
    // without a note it only ever allowed without asking.
    const head = permission.note
        ? `${permission.refused ? "Refused" : "Allowed"} (${permission.note}): ${permission.tool}`
        : `Allowed without asking: ${permission.tool}`;

    return {
        kind: "notice",
        name,
        raw,
        text: `${head}${permission.input ? `
${permission.input}` : ""}`,
        permission,
        ...(callId ? { callId } : {})
    };
}

/**
 * A question with its choices as text, numbered from 1 so a person can
 * answer with the number. Shared so the Logs tab and the conversation
 * agree on what was asked.
 */
export function askText(prompt: string, options?: readonly AskOption[]): string {

    if (!options?.length)
        return prompt;

    const lines = options.map((option, index) =>
        `${index + 1}. ${option.label}${option.description ? ` - ${option.description}` : ""}`);

    return `${prompt}\n${lines.join("\n")}`;
}
