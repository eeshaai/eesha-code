import type { AgentEvent } from "../../AgentSession";
import type { AcpExtensionTurn } from "../acpExtensions";
import { HELD, STARTED } from "../kiroV3AcpExtension";

/*
 * Kiro v3's warnings and notices as chat lines: system notices, rate limits, and a missing or broken agent file.
 */

/** An error message on one line, short enough to sit in the chat. */
export function clipLine(text: string, max = 160): string {

    const line = text.replace(/\s+/g, " ").trim();

    return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}

/**
 * One of Kiro's warnings as a log line - shown at once after the first
 * message, kept until then (see {@link heldWarnings}). Nothing when the
 * text is empty.
 */
export function warning(name: string, raw: unknown, text: string | undefined, turn: AcpExtensionTurn): AgentEvent | undefined {

    if (!text)
        return undefined;

    const event: AgentEvent = { name, raw, kind: "notice", text };

    if (turn.noted(STARTED) === true)
        return event;

    const held = turn.noted(HELD);

    turn.note(HELD, [...(Array.isArray(held) ? held : []), event]);

    return undefined;
}

/** The warnings kept from before the first message, in order, once. Marks the session started. */
export function heldWarnings(session: AcpExtensionTurn): AgentEvent[] {

    session.note(STARTED, true);

    const held = session.noted(HELD);

    session.note(HELD, []);

    return Array.isArray(held) ? held as AgentEvent[] : [];
}

/** A non-empty, trimmed string, or undefined. */
export function textOf(value: unknown): string | undefined {

    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Kiro's own `_meta.kiro` on a message, when it is an object. */
export function kiroMetaOf(message: unknown): Record<string, unknown> | undefined {

    const kiro = (message as { _meta?: { kiro?: unknown } } | undefined)?._meta?.kiro;

    return kiro && typeof kiro === "object" && !Array.isArray(kiro) ? kiro as Record<string, unknown> : undefined;
}

/**
 * `_kiro/system/notify` - `{ level, message }`, a notice Kiro shows in its
 * own UI. Seen in KAS 0.66.70's code: "Model X isn't available for the
 * current account. Switched to Y." (level `info`), MCP servers still
 * connecting or failing to connect (level `warning`). It names no
 * session; the process serves one.
 *
 * Exported for tests.
 */
export function kiroV3SystemText(params: unknown): string | undefined {

    const { level, message } = (params ?? {}) as { level?: unknown; message?: unknown };

    const text = textOf(message);

    if (!text)
        return undefined;

    const label = level === "warning" ? "Kiro warning" : level === "error" ? "Kiro error" : "Kiro";

    return `${label}: ${clipLine(text, 400)}`;
}

/**
 * `_kiro/error/rate_limit` - `{ sessionId, message }`, sent when the
 * model has no capacity or the service is under high load. Kiro also
 * puts the same message in the chat when it stops the turn; this line
 * says what kind of failure it was.
 *
 * Exported for tests.
 */
export function kiroV3RateLimitText(params: unknown): string {

    const text = textOf((params as { message?: unknown } | undefined)?.message);

    return `Kiro is overloaded - the model has no capacity right now${text ? `: ${clipLine(text, 400)}` : "."}`;
}

/**
 * `_kiro/customAgent/not_found` - `{ sessionId, requestedAgent,
 * fallbackAgent, skipped? }`, sent when the mode asked for is not one
 * Kiro has (or is not allowed), so it runs another one instead - `vibe`,
 * which Kiro calls Default. `skipped` is the agent file Kiro could not
 * load for it: `{ path, reasonCode, error }`.
 *
 * Exported for tests.
 */
export function kiroV3ModeNotFoundText(params: unknown): string | undefined {

    const { requestedAgent, fallbackAgent, skipped } = (params ?? {}) as Record<string, unknown>;

    const asked = textOf(requestedAgent);

    if (!asked)
        return undefined;

    const fallback = textOf(fallbackAgent);

    const instead = fallback === "vibe" ? "Default" : fallback;

    const { path, reasonCode, error } = (skipped ?? {}) as Record<string, unknown>;

    const why = textOf(error) ?? textOf(reasonCode);

    const file = textOf(path);

    return `Kiro has no mode "${asked}"${instead ? ` - it runs in ${instead} mode instead` : ""}.`
        + (why || file ? ` Its agent file was skipped${file ? ` (${file})` : ""}${why ? `: ${clipLine(why)}` : ""}.` : "");
}

/**
 * `_kiro/customAgent/config_error` - `{ sessionId, path, reasonCode,
 * error }`, sent for each agent file Kiro could not load (read from
 * kiro-cli 3.2.1's own code). The mode it describes is then missing.
 *
 * Exported for tests.
 */
export function kiroV3AgentFileErrorText(params: unknown): string | undefined {

    const { path, reasonCode, error } = (params ?? {}) as Record<string, unknown>;

    const file = textOf(path);
    const why = textOf(error) ?? textOf(reasonCode);

    if (!file && !why)
        return undefined;

    return `Kiro could not load an agent file${file ? ` (${file})` : ""}${why ? `: ${clipLine(why, 400)}` : ""}.`;
}
