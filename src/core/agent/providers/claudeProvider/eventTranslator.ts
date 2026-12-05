import { ClaudeTotalsStore } from "../claudeTotals";
import { TaskBoard, isPlanTool, planFromTodos } from "../../plan";
import { claudeCall } from "../../permissions";
import type { GateCall } from "../../permissions";

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { AgentEvent, DELTA_INTERVAL_MS, DeltaChannel, describeDuration, isAskTool } from "../../AgentSession";
import { LINE_LIMIT, VALUE_LIMIT, asText, clip, describeArguments, toolPath, toolTitle } from "../describe";
import type { Sdk, SdkToolResult } from "./claudeSdk";
import { result } from "./resultMessages";
import { system } from "./systemMessages";

/*
 * Turning the Claude SDK's messages into Eesha events, and describing tool results, usage and MCP server states.
 */

/**
 * The SDK's message stream in the engine's terms.
 *
 * A class because a `tool_result` block carries only the id of the call
 * it answers, so calls in flight are remembered here, as are sub-agent
 * labels, which are announced once on `task_started`.
 *
 * Anything unrecognised becomes `other` with `raw` intact.
 */
export class ClaudeEventTranslator {

    /**
     * `tool_use_id` to the call it started, so a `tool_result` can name
     * and time the call it answers. Entries go as they are matched; a
     * call whose result never arrives leaks a small string until the
     * session ends.
     *
     * `silent` is a call with no `tool.start`/`tool.end` pair: the agent
     * asking a person, which has the `ask` event instead. Still recorded
     * so its result can be recognised and dropped too.
     *
     * `plan` is a to-do tool call (see `plan.ts`): logged as two notices
     * instead of a tool call, and what it did goes into the plan.
     *
     * `name` and `input` are the call as the agent sent it, for the
     * person's `afterTool` hooks when the result comes in.
     */
    private readonly calls = new Map<string, { tool: string; started: number; silent?: boolean; plan?: { input: unknown }; name?: string; input?: unknown }>();

    /** The tasks the `Task*` to-do tools built up this session - see `plan.ts`. */
    private readonly tasks = new TaskBoard();

    /** The MCP line last shown - see the `init` case of `system`. */
    mcpShown?: string;

    /**
     * Sub-agent labels under both ids a later message might use: the
     * task's own id and the `tool_use_id` of the Task call that spawned
     * it, which a forwarded message carries as `parent_tool_use_id`.
     */
    readonly agents = new Map<string, { label: string; shell: boolean }>();

    /**
     * The running dollar total the last `result` carried.
     *
     * The SDK's `total_cost_usd` is cumulative over one `query()` call,
     * and one translator lives exactly that long - so the difference
     * from this is what the turn just finished cost, which is what the
     * notice carries. A total below the last one is the CLI having
     * reset its counter, and the whole of it is new.
     */
    lastCostUsd = 0;

    /**
     * The same running totals, per model, from the result's
     * `modelUsage`. Cumulative for the same reason and over the same
     * life as {@link lastCostUsd}, so each turn reports the difference.
     */
    readonly lastByModel = new Map<string, { cost: number; input: number; output: number; cached: number }>();

    /**
     * The current message's text so far, per speaker and channel; what
     * a `delta` event carries. Accumulated here because the SDK sends
     * only the piece that just arrived, and a consumer that missed one
     * delta would otherwise be permanently short a few words.
     *
     * Keyed by speaker as well as channel: with `forwardSubagentText`
     * on, a sub-agent's text streams while the main agent is still
     * writing, and one buffer per channel would splice the two together.
     * See {@link paintKey}.
     */
    private streamed = new Map<string, string>();

    /** When each channel last published a delta - see {@link DELTA_INTERVAL_MS}. */
    private readonly lastDelta = new Map<string, number>();

    /**
     * Whether {@link lastCostUsd} and {@link lastByModel} were started
     * from the conversation's stored totals yet - once, on the first
     * `result`, which is the first message that names the conversation.
     */
    seeded = false;

    /**
     * @param now Injected so a test can pin the throttle.
     * @param totals Where each conversation's running totals are kept
     * between runtime processes - see `claudeTotals.ts`. Absent, a
     * reopened conversation counts from zero.
     * @param ended Told each call that ends with a `tool.end`, as the
     * agent sent it - for the person's `afterTool` hooks. A result whose
     * call was never seen is not told.
     */
    constructor(
        private readonly now: () => number = () => Date.now(),
        readonly totals?: ClaudeTotalsStore,
        private readonly ended?: (call: GateCall, outcome: "done" | "failed") => void
    ) { }

    public translate(message: SDKMessage): AgentEvent[] {

        switch (message.type) {

            /* The answer being typed. Ephemeral and throttled; see {@link partial}. */
            case "stream_event":

                return this.partial(message);

            case "assistant":

                return this.assistant(message);

            case "user":

                return this.user(message);

            case "result":

                return result(this, message);

            case "system":

                return system(this, message);

            /*
             * Heartbeats are dropped; a sub-agent being retried after an
             * API failure is reported nowhere else.
             */
            case "tool_progress": {

                const retry = message.subagent_retry;

                if (!retry)
                    return [this.other(message)];

                return [this.notice(message,
                    `Sub-agent retrying after ${retry.error_category ?? "an error"} `
                    + `(attempt ${retry.attempt ?? "?"} of ${retry.max_retries ?? "?"}).`)];
            }

            /* The CLI's own summary of a run of tool calls. */
            case "tool_use_summary":

                return asText(message.summary)
                    ? [this.notice(message, clip(asText(message.summary), LINE_LIMIT))]
                    : [this.other(message)];

            case "rate_limit_event":

                return [this.notice(message, "The account's rate limit state changed.")];

            case "conversation_reset":

                return [this.notice(message, "The conversation was reset.")];

            default:

                return [this.other(message)];
        }
    }

    /**
     * One streaming frame as a `delta`, or nothing.
     *
     * Only a `content_block_delta` carrying text or thinking says
     * anything new, and those are published at most every
     * {@link DELTA_INTERVAL_MS}. Dropping one costs nothing because each
     * carries the whole block so far.
     */
    private partial(message: Sdk<"stream_event">): AgentEvent[] {

        const event = message.event;

        // A fresh message: whatever was half-written belonged to the
        // last one. This speaker's buffers only, so a sub-agent starting
        // to write does not wipe the main agent's paragraph.
        if (event.type === "message_start") {

            for (const channel of ["message", "reasoning"] as const)
                this.streamed.delete(this.paintKey(message, channel));

            return [];
        }

        if (event.type !== "content_block_delta")
            return [];

        // The delta is a union: a `text_delta` has `text` and a
        // `thinking_delta` has `thinking`, so the channel and the field
        // are decided together.
        const delta = event.delta;

        const piece: { channel: DeltaChannel; text: string } | undefined =
            "text" in delta && typeof delta.text === "string"
                ? { channel: "message", text: delta.text }
                : "thinking" in delta && typeof delta.thinking === "string"
                    ? { channel: "reasoning", text: delta.thinking }
                    : undefined;

        if (!piece)
            return [];

        const key = this.paintKey(message, piece.channel);

        const text = (this.streamed.get(key) ?? "") + piece.text;

        this.streamed.set(key, text);

        const now = this.now();

        // Throttled per speaker, or two agents writing at once share one
        // budget and one starves the other.
        if (now - (this.lastDelta.get(key) ?? 0) < DELTA_INTERVAL_MS)
            return [];

        this.lastDelta.set(key, now);

        return [{
            ...this.common(message),
            kind: "delta",
            channel: piece.channel,
            text
        }];
    }

    /** What the agent said, thought, and decided to run. */
    private assistant(message: Sdk<"assistant">): AgentEvent[] {

        // The complete message is the record, so the live text for it
        // is done. Cleared before the events go out, so a surface
        // swapping the live text for the real thing cannot be handed a
        // stale delta after it. This speaker's buffers only, so a
        // sub-agent finishing does not wipe the main agent's paragraph.
        for (const channel of ["message", "reasoning"] as const)
            this.streamed.delete(this.paintKey(message, channel));

        const events: AgentEvent[] = [];

        for (const block of message.message.content) {

            if (block.type === "text" && block.text)
                events.push({ ...this.common(message), kind: "message", text: block.text });

            // Not folded into `message`: a phase records its closing
            // message as what it produced, and thinking is not that.
            if (block.type === "thinking" && block.thinking)
                events.push({ ...this.common(message), kind: "reasoning", text: block.thinking });

            // A to-do tool: the plan strip shows what it does, so it is not
            // drawn as a tool call. Still logged, as a notice. `TodoWrite`
            // carries the whole list; the `Task*` ones change the list
            // when their result comes back - see `user`.
            if (block.type === "tool_use" && isPlanTool(block.name ?? "")) {

                const name = block.name ?? "";

                if (block.id)
                    this.calls.set(block.id, { tool: name, started: Date.now(), silent: true, plan: { input: block.input } });

                const todos = name === "TodoWrite" ? planFromTodos(block.input) : undefined;

                events.push({
                    ...this.common(message),
                    kind: "notice",
                    text: `${name}: ${JSON.stringify(block.input ?? {})}`,
                    ...(todos ? { plan: todos } : {})
                });

                continue;
            }

            if (block.type === "tool_use") {

                const tool = toolTitle(block.name ?? "", block.input);

                // The agent asking is drawn as a question, not a tool
                // call (see `isAskTool`). Still recorded, so the result
                // that closes it is recognised and dropped too.
                const silent = isAskTool(block.name ?? "");

                if (block.id)
                    this.calls.set(block.id, { tool, started: Date.now(), silent, name: block.name ?? "", input: block.input });

                if (silent)
                    continue;

                const detail = describeArguments(block.input);
                const path = toolPath(block.input);

                events.push({
                    ...this.common(message),
                    kind: "tool.start",
                    tool,
                    ...(block.name ? { toolName: block.name } : {}),
                    ...(block.id ? { callId: block.id } : {}),
                    ...(detail ? { detail } : {}),
                    ...(path ? { path } : {}),
                    call: JSON.stringify(block),
                    ...(block.input !== undefined ? { wholeInput: block.input } : {})
                });
            }
        }

        // An assistant message can carry a turn-ending failure of its
        // own, separate from the one on the result.
        if (message.error)
            events.push({ ...this.common(message), kind: "error", message: message.error });

        return events;
    }

    /** Tool results, which arrive as user messages. */
    private user(message: Sdk<"user">): AgentEvent[] {

        const events: AgentEvent[] = [];

        // Content is a string or a list of blocks. The string form
        // carries no tool_result.
        const content = message.message.content;

        if (!Array.isArray(content))
            return [];

        for (const block of content) {

            if (block.type !== "tool_result")
                continue;

            const call = block.tool_use_id ? this.calls.get(block.tool_use_id) : undefined;

            if (block.tool_use_id)
                this.calls.delete(block.tool_use_id);

            // A to-do tool's result: a notice for the log, and the plan
            // when the call changed the task list. A failed call changes
            // nothing.
            if (call?.plan) {

                const ok = !block.is_error;
                const detail = describeToolResult(block);
                const changed = ok && this.tasks.apply(call.tool, call.plan.input, block.content);

                events.push({
                    ...this.common(message),
                    kind: "notice",
                    text: `${call.tool} ${ok ? "done" : "failed"}${detail ? ` - ${detail}` : ""}`,
                    ...(changed ? { plan: this.tasks.steps() } : {})
                });

                continue;
            }

            // The other half of a question's pair. A refusal is not
            // lost: `canUseTool` logs its own line.
            if (call?.silent)
                continue;

            const detail = describeToolResult(block);
            const whole = toolResultText(block);

            events.push({
                ...this.common(message),
                kind: "tool.end",
                ...(block.tool_use_id ? { callId: block.tool_use_id } : {}),
                tool: call?.tool ?? "",
                success: !block.is_error,
                ...(detail ? { detail } : {}),
                ...(call ? { ms: Date.now() - call.started } : {}),
                ...(whole ? { wholeOutput: whole } : {})
            });

            if (call?.name !== undefined)
                this.ended?.(claudeCall(call.name, call.input), block.is_error ? "failed" : "done");
        }

        return events;
    }

    /**
     * What this turn cost, from the running total the result carries -
     * see {@link lastCostUsd}. Undefined when the SDK sent no figure.
     */
    charged(message: Sdk<"result">): number | undefined {

        if (typeof message.total_cost_usd !== "number")
            return undefined;

        const total = message.total_cost_usd;

        const charged = total >= this.lastCostUsd ? total - this.lastCostUsd : total;

        this.lastCostUsd = total;

        return charged;
    }

    /** One speaker's buffer for one channel. See {@link streamed}; same key as `CopilotProvider.bufferKey`. */
    private paintKey(message: SDKMessage, channel: DeltaChannel): string {

        return `${this.attribution(message) ?? ""}|${channel}`;
    }

    /** The fields every translated event carries, attribution included. */
    common(message: SDKMessage): { name: string; raw: unknown; agent?: string } {

        const agent = this.attribution(message);

        return agent
            ? { name: name(message), raw: message, agent }
            : { name: name(message), raw: message };
    }

    notice(message: SDKMessage, text: string): AgentEvent {

        return { ...this.common(message), kind: "notice", text };
    }

    /**
     * Lifecycle notices, which are about a sub-agent rather than from
     * one, so they carry no attribution. The `task_*` messages name
     * their agent in `subagent_type`, and through {@link common} that
     * came out as "[Explore] Sub-agent Explore started".
     */
    about(message: SDKMessage, text: string, progress = false): AgentEvent {

        return {
            name: name(message),
            raw: message,
            kind: "notice",
            text,

            // A heartbeat replaces the last one; see the `notice` event.
            ...(progress ? { progress: true } : {})
        };
    }

    other(message: SDKMessage): AgentEvent {

        return { ...this.common(message), kind: "other" };
    }

    /**
     * Whose message this is.
     *
     * `subagent_type` is the SDK's own answer; `parent_tool_use_id` is
     * the fallback, non-null exactly when a sub-agent produced the
     * message. An id with no registered label still gets one, because a
     * forwarded message whose `task_started` was missed is still not the
     * main agent talking.
     *
     * A sub-agent's text and thinking arrive only because
     * `sessionOptions` sets `forwardSubagentText`.
     */
    private attribution(message: SDKMessage): string | undefined {

        const declared = "subagent_type" in message ? asText(message.subagent_type) : "";

        if (declared)
            return declared;

        const parent = "parent_tool_use_id" in message ? asText(message.parent_tool_use_id) : "";

        if (!parent)
            return undefined;

        return this.agents.get(parent)?.label ?? `sub-agent ${parent.slice(0, 8)}`;
    }

    /**
     * How a running task's lines name it, by either id a message names
     * it with: "Sub-agent Explore", or "Shell command" for a shell
     * command Claude runs.
     */
    agentTitle(message: SDKMessage): string {

        const [task, call] = agentIds(message);
        const known = this.agents.get(task) ?? this.agents.get(call);
        const declared = "subagent_type" in message ? asText(message.subagent_type) : "";

        return taskTitle(declared || known?.label || "sub-agent", !declared && !!known?.shell);
    }

    /** A finished sub-agent is never referenced again; its labels go with it. */
    forget(message: SDKMessage): void {

        for (const key of agentIds(message))
            if (key)
                this.agents.delete(key);
    }
}

/**
 * What a tool returned, short enough for a log line. Content is a
 * string for most tools and a list of blocks for the rest; only `text`
 * blocks contribute, since an image or document has no text to log.
 */
export function describeToolResult(block: SdkToolResult): string | undefined {

    const content = block.content;

    if (typeof content === "string")
        return clip(content, VALUE_LIMIT) || undefined;

    if (!Array.isArray(content))
        return undefined;

    const text = content
        .map(part => part.type === "text" ? part.text : "")
        .filter(Boolean)
        .join(" ");

    return clip(text, VALUE_LIMIT) || undefined;
}

/**
 * Everything a tool returned, as text, never cut: the string, or its
 * text blocks one under the other. What an opened row shows; the short
 * form above is the log line's.
 */
export function toolResultText(block: SdkToolResult): string | undefined {

    const content = block.content;

    if (typeof content === "string")
        return content || undefined;

    if (!Array.isArray(content))
        return undefined;

    return content
        .map(part => part.type === "text" ? part.text : "")
        .filter(Boolean)
        .join("\n") || undefined;
}

/** `type`, or `type/subtype` where the SDK uses one. */
export function name(message: SDKMessage): string {

    const subtype = "subtype" in message ? asText(message.subtype) : "";

    return subtype ? `${message.type}/${subtype}` : message.type;
}

/**
 * The two ids a message might name a sub-agent by: the task's own, and
 * the `tool_use_id` of the Task call that spawned it.
 */
/** A task's name in its lines. A shell command is not called a sub-agent. */
export function taskTitle(label: string, shell: boolean): string {

    return shell ? "Shell command" : `Sub-agent ${label}`;
}

export function agentIds(message: SDKMessage): [task: string, call: string] {

    return [
        "task_id" in message ? asText(message.task_id) : "",
        "tool_use_id" in message ? asText(message.tool_use_id) : ""
    ];
}

/** One entry of the result's `modelUsage`, as much of it as the bill reads. */
export interface ClaudeModelUsage {

    costUSD?: number;

    inputTokens?: number;

    outputTokens?: number;

    cacheReadInputTokens?: number;

    cacheCreationInputTokens?: number;

    /** The id used for the pricing lookup, which is the one worth showing. */
    canonicalModel?: string;
}

/**
 * The result message's usage fields as one line, or undefined when the
 * SDK sent none. Cache reads are folded into "in"; the dollar figure
 * beside it is the SDK's own.
 */
export function describeUsage(message: Sdk<"result">): string | undefined {

    const parts: string[] = [];

    if (message.usage) {

        const read = (message.usage.input_tokens ?? 0)
            + (message.usage.cache_read_input_tokens ?? 0)
            + (message.usage.cache_creation_input_tokens ?? 0);

        parts.push(`tokens in=${read} out=${message.usage.output_tokens ?? 0}`);
    }

    if (typeof message.total_cost_usd === "number")
        parts.push(`cost=$${message.total_cost_usd.toFixed(4)}`);

    if (typeof message.num_turns === "number")
        parts.push(`turns=${message.num_turns}`);

    if (typeof message.duration_ms === "number")
        parts.push(`took=${describeDuration(message.duration_ms)}`);

    return parts.length ? parts.join(" ") : undefined;
}

/**
 * Whether a result message says the turn failed, and what it said.
 *
 * Two ways it can: an error subtype, or `subtype: "success"` carrying
 * `is_error: true`, which is how a turn that ended on an API error
 * arrives.
 */
export function resultFailure(message: Sdk<"result">): string | undefined {

    if (message.subtype && message.subtype !== "success")
        return message.errors?.join("; ") || `The session ended: ${message.subtype}`;

    if (message.is_error)
        return message.result || "The session reported an error.";

    return undefined;
}

/**
 * The `init` message's MCP servers as one line: `MCP: ado connected ·
 * github failed`. Undefined when there are none. The same form as the
 * Copilot and Kiro runtimes' line.
 *
 * Exported for tests.
 */
export function claudeMcpText(servers: unknown): string | undefined {

    const listed = Array.isArray(servers) ? servers as { name?: unknown; status?: unknown }[] : [];

    const parts = listed.flatMap(server => {

        const name = asText(server?.name);
        const status = asText(server?.status);

        if (!name || !status)
            return [];

        return [MCP_STATUS_WORDS[status] ? `${name} ${MCP_STATUS_WORDS[status]}` : `${name} ${status}`];
    });

    return parts.length ? `MCP: ${parts.join(" · ")}` : undefined;
}

export const MCP_STATUS_WORDS: Record<string, string> = {
    connected: "connected",
    failed: "failed",
    "needs-auth": "needs sign-in",
    pending: "still connecting",
    disabled: "turned off"
};
