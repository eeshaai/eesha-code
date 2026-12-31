import { AskOption, AskPermission, LogAttachment, ModelSpend, ToolArg, ToolText } from "../../core/models/run";
import { labelVerb } from "../../core/agent/providers/describe";
import { toolHeading } from "../chat/toolKinds";
import { LogEntry } from "../templates/logEntry";

export { turnsFrom } from "./turns/turnsFrom";

/*
 * Turning the run's log entries into the turns the thread shows.
 */

/**
 * One tool call: `tool.start` and `tool.end` are two lines about one
 * call, and the thread shows them as one row.
 */
export interface ToolCall {

    id: string;

    name: string;

    /** The vendor's id for the call, when it gave one - what its end is matched on. */
    callId?: string;

    /** What the call was given. */
    detail?: string;

    /**
     * The engine said "yes" to this call by itself (Allow all, or Manual
     * with nobody watching). The row says so on its header.
     */
    allowed?: boolean;

    /**
     * Our own check's word on the call, drawn after its name:
     * "allowed by your answer `npm run build *` (this session)",
     * "refused: ~/.ssh is never allowed, in any mode".
     */
    note?: string;

    /** Our own check refused the call - it did not run. */
    refused?: boolean;

    /**
     * A row that is only a request, with no call of its own - one with no
     * call id. Its argument is what was asked.
     */
    request?: boolean;

    /**
     * On an `allowed` call: what the runtime asked to run, exactly as it
     * sent it. Shown when the row is opened, if it says something the
     * call's own argument does not.
     */
    asked?: string;

    /**
     * What the call has printed so far, while it is still running -
     * only when the provider streams it. It is dropped as the call
     * finishes: the outcome is the record of what came back.
     */
    output?: string;

    /**
     * How many lines were cut from the front of `output`, so the lines
     * shown carry their real numbers. Absent when not known.
     */
    outputCut?: number;

    /**
     * False when the runtime sends no output while the call runs. A
     * running command then says so, instead of looking stuck.
     */
    liveOutput?: boolean;

    /** Each argument the call was given, as the chat keeps it - see `ToolBodyProps.args`. Absent on an older chat. */
    args?: readonly ToolArg[];

    /** Absent while it is still running. `returned`: what it gave back, kept like `args`. */
    outcome?: { ok?: boolean; ms?: number; detail?: string; returned?: ToolText };

    /**
     * The call never ended: its turn was stopped, or nothing is running
     * any more. `outcome` then says so ({@link CUT_OFF}). A real end that
     * still comes later replaces it.
     */
    cutOff?: boolean;
}

/** Why a call that started and never ended is shown failed - see {@link turnsFrom}. */
export const CUT_OFF = "Stopped before it finished.";

/**
 * A turn that is text and nothing else. Named because `ThinkingBlock`
 * and the merge rule in `turnsFrom` both take one on its own.
 */
export type ProseTurn = {
    id: string;
    shape: "user" | "ai" | "thought" | "failed";
    agent?: string;
    text: string;

    /**
     * When its last line arrived - the moment it was finished. A turn
     * is several log lines joined, and the newest one's time is when
     * the agent stopped writing it.
     */
    at: number;

    /**
     * This turn is the message the task was sent. It is the only turn
     * that can be edited and rerun: an `answer` looks identical and sits
     * on the same side, but it is a reply to a mid-turn question, and
     * rerunning with it would send the reply as the instruction.
     */
    prompt?: boolean;

    /** The files sent with the message, on the prompt turn only. They are not in `text`. */
    attachments?: readonly LogAttachment[];

    /** Lines sent to the agent under the message - see `LogMeta.sentWith`. On the prompt turn only. */
    sentWith?: readonly string[];

    /** A prompt the view drew before the host logged it - see `LogMeta.pending`. */
    pending?: "sending" | "failed";

    /**
     * Still being written. Drawn with a caret, and never joined to the
     * turn before it; the completed line that follows replaces it. See
     * `withLine`.
     */
    live?: boolean;

    /**
     * The tokens the turn that ended with this answer read and wrote, as
     * the runtime reported them - drawn under the answer by the UI
     * library's UsageBar. Absent when the runtime reported no counts.
     */
    usage?: { inputTokens: number; outputTokens: number };
};

/**
 * A turn of the conversation. `tools` is a run of calls with nothing
 * said between them, drawn as one block with one row per call.
 */
export type Turn =
    | ProseTurn
    | { id: string; shape: "tools"; agent?: string; calls: ToolCall[] }

    /**
     * A line across the thread where the chat moved to another runtime
     * (the Handover button). `file` is the saved transcript, opened on a
     * click.
     */
    | { id: string; shape: "handover"; agent?: string; text: string; file?: string }

    /**
     * A line across the thread about background work (see
     * `server/background`): a wakeup set, a job started or stopped - and
     * a message Eesha Code sent itself (a wakeup, a job's end), drawn as
     * this line, not as the person's. `file`: what the Output button
     * under it opens - a job's whole output. `prompt`: it is such a
     * message, which started a turn.
     */
    | { id: string; shape: "background"; agent?: string; text: string; file?: string; prompt?: boolean }

    /**
     * A line across the thread where the Compact button compacted the
     * conversation, or says why it did not. `file`: the summary the
     * runtime wrote, opened by the Summary button under it.
     * `offerSummary`: nothing was done, and a Summarise instead button
     * goes under it.
     */
    | { id: string; shape: "compacted"; agent?: string; text: string; file?: string; offerSummary?: boolean }

    /**
     * The agent asking, and waiting. Open, it carries the answer box;
     * answered, it carries the answer. An `answer` line closes the
     * question it names and is drawn inside it, not as its own turn.
     */
    | {
        id: string;
        shape: "ask";
        agent?: string;
        askId: string;
        text: string;
        options?: AskOption[];
        multi?: boolean;

        /** Stays answerable after the turn ends - see `LogMeta.lasting`. */
        lasting?: boolean;

        /** Set when the question is a permission request - drawn as a request, not a question. */
        permission?: AskPermission;

        /** When it was asked, so an unanswered one can say how long it has been waiting. */
        at: number;

        /** The person's reply, once there is one. */
        answer?: string;

        /**
         * Closed by a message the person sent into the conversation
         * rather than by an answer naming it - see `turnsFrom`. `answer`
         * is empty then, and the question is drawn as plain text with
         * no answer row: the reply is the message turn that follows.
         */
        viaMessage?: boolean;
    };

/**
 * The kinds that are turns in the conversation, and which side of the
 * thread each sits on. Everything else is narration about it.
 */
export const SPOKEN: Record<string, "user" | "ai" | "thought" | "failed"> = {
    "prompt": "user",
    "message": "ai",
    "reasoning": "thought",

    // The person's reply to a question sits on their side.
    "answer": "user",

    "error": "failed"

    /*
     * `notice` is deliberately absent. Notices are the bulk of what a
     * session emits, and drawn here they buried the exchange. The Logs
     * tab has every one.
     */
};

export type AskTurn = Extract<Turn, { shape: "ask" }>;

/**
 * Groups adjacent questions into batches - several questions asked in
 * the same message land as consecutive `ask` turns with nothing between
 * them, and that run is what a batch is. A question asked long after an
 * unrelated one happened to still be open is not adjacent, and is its
 * own batch of one.
 */
export function askBatches(turns: readonly Turn[]): readonly AskTurn[][] {

    const batches: AskTurn[][] = [];

    for (let i = 0; i < turns.length;) {

        if (turns[i].shape !== "ask") {

            i++;
            continue;
        }

        let end = i;

        while (end < turns.length && turns[end].shape === "ask")
            end++;

        batches.push(turns.slice(i, end) as AskTurn[]);

        i = end;
    }

    return batches;
}

/** The name of a row that is only a request allowed without asking - one with no call id. */
export const ALLOWED_PREFIX = "Allowed without asking: ";

/** The mark on a call's row when the engine allowed it by itself. */
export const ALLOWED_MARK = "auto-allowed";

/**
 * How many of your messages, each with what came after it, the thread
 * draws at first - and how many more each "Show earlier turns" adds. Only
 * the drawing is cut: usage, changed files and Go back still read every line.
 */
export const TURN_STEP = 20;

/**
 * The first row drawn when only the newest `count` turns show: the
 * `count`-th last of your messages. 0 - draw all - when there are not
 * that many, or when none of yours is above it to hide.
 */
export function firstDrawn(rows: readonly Turn[], count: number): number {

    let seen = 0;

    for (let index = rows.length - 1; index >= 0; index--)
        if (rows[index].shape === "user" && ++seen === count)
            return rows.slice(0, index).some(turn => turn.shape === "user") ? index : 0;

    return 0;
}

/** A call's row by its call id, in any turn. */
export function callById(turns: readonly Turn[], callId: string): ToolCall | undefined {

    for (const turn of turns)
        if (turn.shape === "tools") {

            const call = turn.calls.find(one => one.callId === callId);

            if (call)
                return call;
        }

    return undefined;
}

/**
 * A running command whose runtime sends what it prints while it runs: it
 * can be watched in the drawer.
 */
export function watchable(call: ToolCall): boolean {

    return !call.outcome && call.callId !== undefined && labelVerb(call.name) === "Executing" && call.liveOutput !== false;
}

/**
 * The newest command that can be watched - see {@link watchable}. Looks
 * back only to the last message of the person: a running command belongs
 * to the turn after it.
 */
export function newestWatchable(turns: readonly Turn[]): string | undefined {

    for (let index = turns.length - 1; index >= 0; index--) {

        const turn = turns[index];

        if (turn.shape === "user")
            return undefined;

        if (turn.shape !== "tools")
            continue;

        for (let at = turn.calls.length - 1; at >= 0; at--)
            if (watchable(turn.calls[at]))
                return turn.calls[at].callId;
    }

    return undefined;
}

/** A call as its row names it: "Run npm test", or the bare tool name. */
export function callSubject(name: string): string {

    const heading = toolHeading(name);

    return heading ? `${heading.verb} ${heading.target}` : name;
}

/** How a call ended, from its `tool.end` entry. */
export function outcomeOf(entry: LogEntry): NonNullable<ToolCall["outcome"]> {

    return { ok: entry.ok, ms: entry.ms, detail: entry.detail, ...(entry.returned ? { returned: entry.returned } : {}) };
}

/**
 * Puts the agent's thinking above the answer it led to.
 *
 * The Copilot SDK sends a model call's finished answer first and its
 * thinking a moment after, so the thinking would be drawn under the answer
 * and the answer's time would sit between them. A thinking row straight after
 * a finished answer from the same agent, with nothing between, belongs
 * to that answer: the two swap places. Thinking for a later step always
 * has a tool row before it, so it is left where it is. A thinking row
 * that ends up next to another one from the same agent is joined to it.
 */
export function thinkingFirst(turns: Turn[]): void {

    for (let index = 1; index < turns.length; index++) {

        const turn = turns[index];
        const before = turns[index - 1];

        if (turn.shape !== "thought" || before.shape !== "ai" || before.live || turn.agent !== before.agent)
            continue;

        turns[index - 1] = turn;
        turns[index] = before;

        const earlier = turns[index - 2];

        if (index >= 2 && earlier.shape === "thought" && earlier.agent === turn.agent && !earlier.live && !turn.live) {

            earlier.text += "\n" + turn.text;
            earlier.at = turn.at;

            turns.splice(index - 1, 1);
        }
    }
}

/**
 * Adds one turn's reported tokens to the newest agent answer. A runtime
 * that reports no counts leaves the answer without any.
 */
export function countTokens(turns: Turn[], models: readonly ModelSpend[]): void {

    const input = models.reduce((sum, model) => sum + (model.inputTokens ?? 0), 0);
    const output = models.reduce((sum, model) => sum + (model.outputTokens ?? 0), 0);

    if (!input && !output)
        return;

    for (let index = turns.length - 1; index >= 0; index--) {

        const turn = turns[index];

        if (turn.shape === "ai") {

            turn.usage = {
                inputTokens: (turn.usage?.inputTokens ?? 0) + input,
                outputTokens: (turn.usage?.outputTokens ?? 0) + output
            };

            return;
        }
    }
}
