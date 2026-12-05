import { LINE_LIMIT, VALUE_LIMIT, asText, clip, describeArguments } from "../describe";
import { describeDuration } from "../../AgentSession";

/*
 * Describing how a Copilot tool call or subagent ended, and how long it took.
 */

/**
 * What a finished tool call has to say for itself: why it failed, or a
 * short account of what came back.
 *
 * A preview rather than the output - the full result is what the
 * *model* reads, and a log carrying it would be a transcript of the
 * repository. Exit codes and the tool's own telemetry come first,
 * since those are always worth the line.
 */
export function describeOutcome(data: Record<string, unknown>): string | undefined {

    const error = data.error as { code?: string; message?: string } | undefined;

    if (error?.message)
        return clip(`${error.code ? `${error.code}: ` : ""}${error.message}`, LINE_LIMIT);

    const result = data.result as {
        content?: string;
        contents?: { exitCode?: number }[];
    } | undefined;

    const parts: string[] = [];

    const exit = result?.contents?.find(block => typeof block?.exitCode === "number")?.exitCode;

    if (typeof exit === "number")
        parts.push(`exit ${exit}`);

    // Whatever the tool chose to count about itself - grep's match
    // count, a checker's finding count. The one summary the vendor
    // wrote on purpose.
    const telemetry = describeArguments(data.toolTelemetry);

    if (telemetry)
        parts.push(telemetry);

    const preview = result?.content ? clip(result.content, VALUE_LIMIT) : "";

    if (preview)
        parts.push(preview);

    return parts.length ? clip(parts.join(" - "), LINE_LIMIT) : undefined;
}

/**
 * Everything a finished call returned, as text, never cut: what the
 * model read back, or on a failure the whole reason. What an opened row
 * shows; {@link describeOutcome} is the log line's short form.
 */
export function outcomeText(data: Record<string, unknown>): string | undefined {

    const error = data.error as { code?: string; message?: string } | undefined;

    if (error?.message)
        return `${error.code ? `${error.code}: ` : ""}${error.message}`;

    const result = data.result as { content?: unknown; detailedContent?: unknown } | undefined;

    return asText(result?.content) || asText(result?.detailedContent) || undefined;
}

/** A sub-agent by the name a person would recognise. */
export function agentName(data: Record<string, unknown>): string {

    return asText(data.agentDisplayName) || asText(data.agentName) || "(unnamed)";
}

/** A duration a person can read at a glance. See {@link describeDuration}. */
export const took = describeDuration;
