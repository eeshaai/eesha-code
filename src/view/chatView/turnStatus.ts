import { TURN_STOPPED } from "../../shared/chatMessages";
import { LogEntry } from "../templates/logEntry";
import type { SentFile } from "../../shared/composeFiles";
import type { Turn } from "./turns";

/*
 * Whether a turn is working, finished or waiting, and what Retry and Resume send.
 */

/**
 * Where the turn stands, for the status line at the foot of the thread.
 *
 * `working` counts up from `since` and says what the agent is doing
 * right now; `finished` says how long the last turn took; `stopped` is
 * a turn that was cut off - see {@link turnStatus}. Undefined when
 * nothing has been sent, so a thread with no turn shows no line.
 */
export type TurnStatus =
    | { state: "working"; since: number; doing: string }
    | { state: "finished" | "stopped"; since: number; until: number };

/**
 * The lines that are the turn's own work: what was sent, what the agent
 * wrote, thought, ran or asked, and the error that ended it. A finished
 * turn ends at the last of these - see {@link turnStatus}.
 */
export const TURN_WORK = new Set(["prompt", "answer", "message", "delta", "reasoning", "tool.start", "tool.update", "tool.output", "tool.end", "ask", "error"]);

/**
 * Reads the turn's state off the log.
 *
 * The turn starts at the last thing the person sent - the prompt, or
 * the answer to a question, since answering one sets the agent going
 * again. With no such line but a session that is running (the prompt
 * has not been logged yet), the first line stands in.
 *
 * What it is doing is read off the tail of the log: text still
 * streaming means it is writing or thinking, a tool call with no end
 * yet means that call is running, and anything else is the gap between
 * two events - the model wait. That gap is the one state with nothing
 * else on screen, and the reason this line exists.
 *
 * A finished turn ends at the last thing the agent said or did; the log
 * has no "idle" line of its own. Not at its last line of any kind: notes
 * written later - "Kept the changes.", "Undone: ...", "Folders changed"
 * - are saved with the time they were written, and the "Finished in"
 * time grew to that, and stayed grown after a reload.
 *
 * A turn that is over is `stopped`, not `finished`, when the chat wrote
 * that it was stopped (Stop, a closed tab, `eesha stop`), or when a
 * tool call in it started and never ended - the server went away
 * without writing even the stop line.
 */
export function turnStatus(entries: readonly LogEntry[], running: boolean | undefined, doing?: string, turnSince?: number): TurnStatus | undefined {

    // Before the message is sent, the host says what the turn does -
    // the snapshot, the session's start: those leave no line in the log.
    // Counted from the message the view drew, or from when the host says
    // the turn started where the view drew none: after a reload, in a
    // second tab, or for a message Eesha Code sent itself. Never from the
    // log's last prompt while either is known: that is the turn before,
    // and in an old chat the clock showed days.
    if (running && (doing || turnSince !== undefined)) {

        const sending = [...entries].reverse().find(entry => entry.category === "prompt" && entry.pending === "sending");
        const read = turnStatus(entries, running);

        const since = sending?.at ?? turnSince ?? (read?.state === "working" ? read.since : undefined);

        if (since !== undefined)
            return { state: "working", since, doing: doing ?? "starting" };
    }

    // A prompt the view drew itself has not started a turn yet, and it
    // is not where the last one ended either.
    entries = entries.filter(entry => !entry.pending);

    let start = -1;

    for (let index = entries.length - 1; index >= 0; index--) {

        if (entries[index].category === "prompt" || entries[index].category === "answer") {

            start = index;
            break;
        }
    }

    if (start < 0 && running && entries.length)
        start = 0;

    if (start < 0)
        return undefined;

    const since = entries[start].at;

    if (!running) {

        let until = since;

        for (let index = entries.length - 1; index > start; index--)
            if (TURN_WORK.has(entries[index].category)) {

                until = entries[index].at;
                break;
            }

        const turn = entries.slice(start);
        const stopped = turn.some(entry => entry.category === TURN_STOPPED) || openCalls(turn).length > 0;

        return { state: stopped ? "stopped" : "finished", since, until: Math.max(since, until) };
    }

    const last = entries[entries.length - 1];

    if (last.category === "delta")
        return { state: "working", since, doing: last.channel === "reasoning" ? "thinking" : "writing" };

    const open = openCalls(entries.slice(start));
    const call = open[open.length - 1];

    return { state: "working", since, doing: call ? `running ${call.tool}` : "waiting for the model" };
}

/**
 * The `tool.start` lines with no `tool.end` after them, oldest first.
 * Ends are matched the way `turnsFrom` matches them: by the vendor's id
 * where both sides carry one, by name otherwise.
 */
function openCalls(entries: readonly LogEntry[]): LogEntry[] {

    const open: LogEntry[] = [];

    for (const entry of entries) {

        if (entry.category === "tool.start" && entry.tool)
            open.push(entry);

        // Its title, once the runtime said what the call was given.
        if (entry.category === "tool.update" && entry.tool && entry.callId) {

            const index = open.findIndex(one => one.callId === entry.callId);

            if (index >= 0)
                open[index] = { ...open[index], tool: entry.tool };
        }

        if (entry.category === "tool.end") {

            const index = open.findIndex(one => entry.callId && one.callId
                ? one.callId === entry.callId
                : one.tool === entry.tool);

            if (index >= 0)
                open.splice(index, 1);
        }
    }

    return open;
}

/**
 * What the Retry button sends when the thread has no message of yours
 * to send again - see {@link retrySend}. Plain text, the same as typing
 * it: it goes through the surface's own send, so every rule a typed
 * message meets (a runtime hand-over, a chat that has finished, a
 * conversation that cannot be reopened) applies to it too.
 */
export const RETRY_MESSAGE = "continue";

/** What the Resume button sends. Plain text, sent the same way as Retry's. */
export const RESUME_MESSAGE = "continue";

/**
 * Whether the Resume button shows: the surface says the agent was
 * stopped with work left, nothing is running, a message can be sent,
 * and the last turn has no Retry button of its own - one button under
 * the error is enough.
 */
export function showsResume(resumable: boolean | undefined, running: boolean | undefined, canSend: boolean, retryId: string | undefined): boolean {

    return resumable === true && !running && canSend && retryId === undefined;
}

/**
 * The error turn that gets the Retry button, or nothing.
 *
 * Only when the conversation's last turn is an error and nothing is
 * running: that error is what ended it. An error the agent carried on
 * past - a sub-agent failing mid-turn - has turns after it, so it never
 * gets one. And only where a message could be typed and sent now
 * (`canSend`), since Retry is nothing more than sending one.
 */
export function retryTurnId(turns: readonly Turn[], running: boolean | undefined, canSend: boolean): string | undefined {

    if (running || !canSend)
        return undefined;

    const last = turns[turns.length - 1];

    return last?.shape === "failed" ? last.id : undefined;
}

/**
 * What the Retry button sends, for a conversation whose last turn is the
 * error that ended it - see {@link retryTurnId}.
 *
 * Your last message again, with the files it carried, whatever the agent
 * did with it before the error. It sends the message again, not
 * "continue", because an agent that had never started on the message
 * answered that there was nothing to continue.
 *
 * Your last message is the last one you sent as a task - never an answer
 * to the agent's question, which sent again would read as the
 * instruction. {@link RETRY_MESSAGE} only when the thread has no such
 * message at all, as a spec chat whose prompt was not logged.
 *
 * `again` says which, for the button's tooltip.
 */
export function retrySend(turns: readonly Turn[]): { text: string; files?: SentFile[]; again: boolean } {

    if (turns[turns.length - 1]?.shape === "failed")
        for (let index = turns.length - 2; index >= 0; index--) {

            const turn = turns[index];

            // The turn was Eesha Code's own message (a wakeup, a job's
            // end): the person's message before it is not what failed,
            // so the agent is asked to carry on instead.
            if (turn.shape === "background" && turn.prompt)
                break;

            if (turn.shape !== "user" || !turn.prompt)
                continue;

            const files = (turn.attachments ?? []).map((file): SentFile =>
                ({ kind: "path", path: file.path, ...(file.name ? { name: file.name } : {}) }));

            if (turn.text.trim() || files.length)
                return { text: turn.text, ...(files.length ? { files } : {}), again: true };

            break;
        }

    return { text: RETRY_MESSAGE, again: false };
}
