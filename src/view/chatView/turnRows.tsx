import { type Turn } from "./turns";

export { ToolRow } from "./turnRows/ToolRow";
export { StatusMark } from "./turnRows/StatusMark";
export { SubagentFold } from "./turnRows/SubagentFold";
export { TurnRow } from "./turnRows/TurnRow";

/*
 * Drawing one turn and one tool call in the thread, and keeping turns that did not change so they are not drawn again.
 */

/**
 * Whether two turns would draw the same thing.
 *
 * `turnsFrom` builds every turn afresh each time the log changes, and
 * while an answer streams the log changes several times a second. The
 * turns before the live one are the same turns each time, just new
 * objects - so this is what decides whether a drawn row can be left
 * alone. Field by field rather than by identity for that reason.
 */
/** Two kept texts (or lists of kept arguments) say the same. Small: a kept text is at most ten lines. */
export function sameKept(a: unknown, b: unknown): boolean {

    return a === b || JSON.stringify(a) === JSON.stringify(b);
}

export function sameTurn(a: Turn, b: Turn): boolean {

    if (a === b)
        return true;

    if (a.id !== b.id || a.shape !== b.shape || a.agent !== b.agent)
        return false;

    if (a.shape === "tools" && b.shape === "tools")
        return a.calls.length === b.calls.length && a.calls.every((call, index) => {

            const other = b.calls[index];

            return call.id === other.id && call.name === other.name && call.callId === other.callId
                && call.detail === other.detail && call.allowed === other.allowed && call.asked === other.asked
                && call.note === other.note && call.refused === other.refused
                && call.output === other.output && call.outputCut === other.outputCut && call.liveOutput === other.liveOutput
                && sameKept(call.args, other.args)
                && call.outcome?.ok === other.outcome?.ok && call.outcome?.ms === other.outcome?.ms
                && call.outcome?.detail === other.outcome?.detail
                && sameKept(call.outcome?.returned, other.outcome?.returned);
        });

    if (a.shape === "ask" && b.shape === "ask")
        return a.askId === b.askId && a.text === b.text && a.at === b.at && a.answer === b.answer
            && a.viaMessage === b.viaMessage && a.multi === b.multi
            && JSON.stringify(a.options) === JSON.stringify(b.options)
            && JSON.stringify(a.permission) === JSON.stringify(b.permission);

    if ((a.shape === "handover" && b.shape === "handover") || (a.shape === "background" && b.shape === "background")
        || (a.shape === "compacted" && b.shape === "compacted"))
        return a.text === b.text && a.file === b.file;

    if (a.shape !== "tools" && a.shape !== "ask" && a.shape !== "handover" && a.shape !== "background" && a.shape !== "compacted"
        && b.shape !== "tools" && b.shape !== "ask" && b.shape !== "handover" && b.shape !== "background" && b.shape !== "compacted")
        return a.text === b.text && a.at === b.at && a.prompt === b.prompt && a.live === b.live
            && a.pending === b.pending
            && JSON.stringify(a.attachments) === JSON.stringify(b.attachments)
            && JSON.stringify(a.usage) === JSON.stringify(b.usage);

    return false;
}

/**
 * The new turn list, with every turn that has not changed swapped for
 * the object drawn last time - so a row's `turn` prop keeps its
 * identity and `TurnRow`'s memo can skip it.
 */
export function reuseTurns(previous: readonly Turn[], next: Turn[]): Turn[] {

    const byId = new Map(previous.map(turn => [turn.id, turn]));

    return next.map(turn => {

        const before = byId.get(turn.id);

        return before && sameTurn(before, turn) ? before : turn;
    });
}
