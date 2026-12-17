import type { LogLine } from "../../core/models/run";
import type { Turn } from "./turns";

/*
 * The "New since you left" line: whether the agent did something while
 * the chat was not on screen, and above which row the line goes.
 */

/** The lines that are the agent's: what it wrote, ran or asked, and an error. */
const AGENT_LINES = new Set(["message", "delta", "reasoning", "tool.start", "ask", "error"]);

/** Whether the agent did something after `left`, the time the chat went off screen. */
export function hasNew(lines: readonly LogLine[], left: number): boolean {

    return lines.some(line => line.at > left && line.kind !== undefined && AGENT_LINES.has(line.kind));
}

/**
 * The first row that started after `left`, as an index into `rows`. Your
 * own message is passed over: one sent just before leaving gets its time
 * only once the session has started. Nothing: no row did.
 */
export function newRowAt(rows: readonly Turn[], left: number | undefined): number | undefined {

    if (left === undefined)
        return undefined;

    // A row's id starts with the time of its first line - see `entryFromLine`.
    const index = rows.findIndex(row => row.shape !== "user" && parseInt(row.id, 10) > left);

    return index < 0 ? undefined : index;
}
