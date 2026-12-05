import { plainLine } from "../text/plainLine";
import type { Turn } from "./turns";

/*
 * Which turns the thread shows, how they fold into blocks, and where the jump buttons go.
 */

/**
 * Whether a turn names its speaker: only where the speaker changes, so
 * a sub-agent's name is not repeated on every turn it takes.
 */
/**
 * Whether a turn is left out of the thread. The turn is still kept: the
 * card pinned at the foot is drawn from it.
 *
 * An open question is not in the thread yet: it shows only in the card at
 * the foot, and joins the thread with its answer once that is sent.
 * Drawing it in both places put the same sentence on screen twice. With no
 * session to answer into, or with the turn that asked it over, it stays
 * here - nothing else would show it.
 *
 * A permission request never joins the thread. The call's own tool row
 * says how it was decided ("allowed by your answer ...", "denied by you",
 * "not answered, so it did not run"), so a block per request only said the
 * same thing twice, and a real chat asks hundreds of times. It shows here
 * only while it is waiting in a view that has no card to answer it with -
 * nothing else would say what the agent is waiting on.
 */
export function hiddenInThread(turn: Turn, askLive: boolean, canAnswer: boolean): boolean {

    if (turn.shape !== "ask")
        return false;

    const open = turn.answer === undefined;

    if (turn.permission)
        return !(open && askLive && !canAnswer);

    return open && askLive && canAnswer;
}

/**
 * The rows the thread draws: the turns left after {@link hiddenInThread},
 * with tool blocks of the same agent that now sit side by side joined into
 * one. `turnsFrom` joins only blocks that were side by side in the log, so
 * a permission question between two calls kept them apart even though
 * the question itself is not drawn - one call alone, then "Used 2 tools".
 * The turns given are not changed: a joined block is a new object.
 */
export function threadRows(turns: readonly Turn[], askLive: boolean, canAnswer: boolean): Turn[] {

    const rows: Turn[] = [];

    for (const turn of turns) {

        if (hiddenInThread(turn, askLive, canAnswer))
            continue;

        const before = rows[rows.length - 1];

        if (turn.shape === "tools" && before?.shape === "tools" && before.agent === turn.agent)
            rows[rows.length - 1] = { ...before, calls: [...before.calls, ...turn.calls] };
        else
            rows.push(turn);
    }

    return rows;
}

export function namesSpeaker(turns: readonly Turn[], index: number): boolean {

    const turn = turns[index];

    if (!turn.agent)
        return false;

    const before = turns[index - 1];

    return !before || before.agent !== turn.agent;
}

/**
 * What the thread draws, in order: a row on its own, or a sub agent's
 * back-to-back rows folded into one line under its name (see
 * {@link SubagentFold}). `at`, `from` and `to` are indexes into `rows`.
 *
 * `nth` counts the folds from the thread's first row, drawn or not. It is
 * the fold's key, so a fold stays open while its rows change (a live row
 * gets its final id) and when earlier turns are drawn.
 */
export type ThreadBlock =
    | { kind: "row"; at: number }
    | { kind: "subagent"; agent: string; from: number; to: number; nth: number };

/**
 * The rows a sub agent's fold holds: what it said, thought and ran. A
 * question it asks or a failure stays outside, in view.
 */
export const FOLDED_SHAPES: ReadonlySet<Turn["shape"]> = new Set(["ai", "thought", "tools"]);

/**
 * `rows` from `from` on, with each run of back-to-back rows from one sub
 * agent made one block. The main agent's rows, and a sub agent's rows of
 * any other shape, stay one block each. A run that starts before `from`
 * is cut there and keeps its `nth`.
 */
export function threadBlocks(rows: readonly Turn[], from = 0): ThreadBlock[] {

    const blocks: ThreadBlock[] = [];
    let folds = 0;
    let folding: string | undefined;

    for (let at = 0; at < rows.length; at++) {

        const turn = rows[at];
        const folded = turn.agent && FOLDED_SHAPES.has(turn.shape) ? turn.agent : undefined;
        const goesOn = folded !== undefined && folded === folding;

        if (folded !== undefined && !goesOn)
            folds++;

        folding = folded;

        if (at < from)
            continue;

        const last = blocks[blocks.length - 1];

        if (folded === undefined)
            blocks.push({ kind: "row", at });
        else if (goesOn && last?.kind === "subagent")
            last.to = at;
        else
            blocks.push({ kind: "subagent", agent: folded, from: at, to: at, nth: folds - 1 });
    }

    return blocks;
}

/**
 * The closed line of a sub agent's fold, after its name. While it works:
 * "working", its tool calls so far and the newest one. Once done: its tool
 * calls and the first line of what it said last.
 *
 * @param running Whether the chat's turn is still running. A call with no
 *                end after the turn ended is not work going on.
 */
export function subagentSummary(turns: readonly Turn[], running: boolean): { text: string; live: boolean } {

    const calls = turns.flatMap(turn => turn.shape === "tools" ? turn.calls : []);
    const count = calls.length ? `${calls.length} tool ${calls.length === 1 ? "call" : "calls"}` : "";

    const live = running && turns.some(turn =>
        turn.shape === "tools" ? turn.calls.some(call => !call.outcome) : "live" in turn && turn.live === true);

    if (live) {

        const newest = calls[calls.length - 1];

        return { text: ["working", count, newest ? `last: ${newest.name}` : ""].filter(Boolean).join(" · "), live };
    }

    const said = [...turns].reverse().find(turn => turn.shape === "ai");
    const firstLine = said?.shape === "ai" ? said.text.split("\n").find(line => line.trim()) ?? "" : "";

    return { text: [count, plainLine(firstLine)].filter(Boolean).join(" · "), live };
}

/**
 * How far from the top of the view a message of yours still counts as
 * at the top - where the last jump left it. A little more than the
 * scroll margin a jump stops at, so pressing ↑ again goes on to the
 * message before it instead of to the same one.
 */
export const JUMP_SLACK = 8;

/**
 * Where ↑ and ↓ beside Usage go: from what is on screen. ↑ goes to the
 * nearest message of yours above the top of the view, ↓ to the first
 * one below it. Your messages are given as how far each one's top is
 * below the top of the view (negative: scrolled past), in thread order;
 * `room` is how far the thread can still scroll down. With no room
 * left, ↓ has nowhere to go - the rest is already on screen.
 *
 * The index of the message each way, or undefined for a way with none.
 */
export function jumpTargets(tops: readonly number[], room: number): { up?: number; down?: number } {

    let up: number | undefined;
    let down: number | undefined;

    tops.forEach((top, index) => {

        if (top < -JUMP_SLACK)
            up = index;
        else if (top > JUMP_SLACK && down === undefined && room > 1)
            down = index;
    });

    return { up, down };
}
