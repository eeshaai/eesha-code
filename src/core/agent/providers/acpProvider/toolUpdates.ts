import { AcpExtension } from "../acpExtensions";
import { AcpPermissionToolCall } from "../acpApproval";
import { LINE_LIMIT, asText, clip, describeArguments } from "../describe";
import { AgentEvent } from "../../AgentSession";
import { LiveOutputPiece } from "../../liveOutput";
import type { AcpToolCallUpdate } from "./acpSdk";

/*
 * Reading tool call updates: names, live terminal output, failure reasons and output text.
 */

/**
 * A `tool.start` with the runtime's own tool name added, when one of its
 * extensions can read it off the `tool_call` (Claude's `_meta`, Kiro v3's
 * known titles) - see `AcpExtension.toolName`. Unchanged otherwise.
 *
 * Exported for tests.
 */
export function withToolName(
    event: Extract<AgentEvent, { kind: "tool.start" }>,
    toolCall: AcpPermissionToolCall | undefined,
    extensions: readonly AcpExtension[]
): AgentEvent {

    const toolName = extensions.map(extension => extension.toolName?.(toolCall)).find(Boolean);

    return toolName ? { ...event, toolName } : event;
}

/**
 * The `clientCapabilities._meta` key that asks an agent to send a
 * running command's output as terminal output - see
 * {@link readTerminalOutput}. claude-agent-acp sends it only when asked
 * with this key (read from its 0.109.0 code).
 */
export const TERMINAL_OUTPUT_DELTA = "terminal_output_delta";

/**
 * A running command's output from a `tool_call_update`, for an agent
 * that was asked with {@link TERMINAL_OUTPUT_DELTA}. It sits in the
 * update's `_meta`, as `{ terminal_id, data }`:
 *
 * 1. `terminal_output_delta` - only the new text.
 * 2. `terminal_output` - everything so far. claude-agent-acp also sends
 *    this once the command ends, with the whole output.
 *
 * Undefined when the update carries neither.
 *
 * Exported for tests.
 */
export function readTerminalOutput(update: unknown): { piece: string; how: LiveOutputPiece } | undefined {

    const meta = (update as { _meta?: unknown } | undefined)?._meta;

    if (!meta || typeof meta !== "object")
        return undefined;

    const dataOf = (value: unknown): string | undefined => {

        const data = value && typeof value === "object" ? (value as { data?: unknown }).data : undefined;

        return typeof data === "string" ? data : undefined;
    };

    const delta = dataOf((meta as Record<string, unknown>)[TERMINAL_OUTPUT_DELTA]);

    if (delta !== undefined)
        return { piece: delta, how: "append" };

    const whole = dataOf((meta as Record<string, unknown>).terminal_output);

    return whole !== undefined ? { piece: whole, how: "replace" } : undefined;
}

/**
 * A `tool.start` marked with whether the call's output will come while
 * it runs. Yes when:
 *
 * 1. one of the runtime's extensions reads the vendor's own messages for
 *    it (`AcpExtension.liveOutput`: Kiro v3, Copilot CLI), or
 * 2. the `tool_call` names a terminal in `_meta.terminal_info` - the
 *    agent will send terminal output (see {@link readTerminalOutput});
 *    claude-agent-acp does this for each command.
 *
 * No otherwise, which puts the "not supported" note on a running command.
 *
 * Exported for tests.
 */
export function withLiveOutput(
    event: Extract<AgentEvent, { kind: "tool.start" }>,
    toolCall: unknown,
    extensions: readonly AcpExtension[]
): Extract<AgentEvent, { kind: "tool.start" }> {

    const meta = (toolCall as { _meta?: unknown } | undefined)?._meta;
    const terminal = !!meta && typeof meta === "object" && !!(meta as { terminal_info?: unknown }).terminal_info;

    return { ...event, liveOutput: terminal || extensions.some(extension => extension.liveOutput) };
}

/**
 * Why an ACP tool call failed, as one plain line.
 *
 * The text in ACP's `content` comes first: it is what the agent wrote
 * for a person to read. Listing every field of `rawOutput` instead
 * printed "message=..." and, for a Kiro command, the same error twice:
 * once as `output`, again inside `message`. A call with no text there
 * (Kiro's refused write sends only its diff) falls back to `rawOutput`
 * itself as text, then its `message`, then its `error`, and only then
 * to every field.
 *
 * Exported for tests.
 */
export function acpFailureReason(content: unknown, rawOutput: unknown): string | undefined {

    const written = Array.isArray(content)
        ? content
            .map(block => (block as { type?: unknown; content?: { text?: unknown } } | undefined)?.type === "content"
                ? asText((block as { content?: { text?: unknown } }).content?.text)
                : "")
            .filter(text => text.trim())
            .join("\n")
        : "";

    const raw = rawOutput && typeof rawOutput === "object" && !Array.isArray(rawOutput)
        ? rawOutput as { message?: unknown; error?: unknown }
        : undefined;

    const said = written
        || asText(rawOutput)
        || asText(raw?.message)
        || asText(raw?.error)
        || asText((raw?.error as { message?: unknown } | undefined)?.message);

    return said.trim() ? clip(said, LINE_LIMIT) : describeArguments(rawOutput);
}

/**
 * Everything a finished ACP call returned, as text, never cut - what an
 * opened row shows. The text the agent wrote in `content` first, as
 * {@link acpFailureReason} reads it; else `rawOutput`, a string as it is
 * and anything else as indented JSON. Nothing when it sent neither.
 *
 * Exported for tests.
 */
export function acpOutputText(content: unknown, rawOutput: unknown): string | undefined {

    const written = Array.isArray(content)
        ? content
            .map(block => (block as { type?: unknown; content?: { text?: unknown } } | undefined)?.type === "content"
                ? asText((block as { content?: { text?: unknown } }).content?.text)
                : "")
            .filter(text => text.trim())
            .join("\n")
        : "";

    if (written)
        return written;

    if (rawOutput === undefined || rawOutput === null)
        return undefined;

    if (typeof rawOutput === "string")
        return rawOutput || undefined;

    try {

        return JSON.stringify(rawOutput, undefined, 2) || undefined;

    } catch {

        return undefined;
    }
}

/** The file a tool call is about, from ACP's own `locations` - best effort, same stance as `describe.ts`'s `toolPath`. */
export function toolPath(update: AcpToolCallUpdate): string | undefined {

    const path = update.locations?.[0]?.path;

    return typeof path === "string" && path.length ? path : undefined;
}
