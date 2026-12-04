import type { ToolText } from "../models/run";

/**
 * The short form a chat keeps of a tool call's text. Shared by the
 * server, which makes it, and the page, which draws it - so the two never
 * disagree on what "long" means. No file access here: the page loads it.
 */

/** A text with this many lines or fewer is kept whole. */
export const WHOLE_LINES = 10;

/** A longer text keeps this many lines from its start, and as many from its end. */
export const EDGE_LINES = 3;

/** The name an input that is not a set of named arguments - a bare string, a list - is shown under. */
export const WHOLE_INPUT = "input";

/** The text's lines, with one line ending at the very end not counted as a line of its own. */
export function linesOf(text: string): string[] {

    const flat = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");

    return flat ? flat.split("\n") : [];
}

/** A text as a chat keeps it: whole when short, else its first and last lines. */
export function toolText(text: string): ToolText {

    const lines = linesOf(text);

    if (lines.length <= WHOLE_LINES)
        return { head: lines.join("\n"), lines: lines.length };

    return {
        head: lines.slice(0, EDGE_LINES).join("\n"),
        tail: lines.slice(-EDGE_LINES).join("\n"),
        lines: lines.length
    };
}

/** How many lines of a kept text the chat has: all of a short one, the first and last of a long one. */
export function keptLines(text: ToolText): number {

    return text.tail === undefined ? text.lines : linesOf(text.head).length + linesOf(text.tail).length;
}
