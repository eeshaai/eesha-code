import type { Turn } from "./turns";

/*
 * Find in this chat: which messages hold the searched text, and where in
 * the page the text is, to mark it.
 *
 * It searches your messages and the agent's answers, the same as Search
 * sessions does. Not searched: tool calls, the agent's thinking, and what
 * a helper agent (a sub agent) said, which is folded away in the thread.
 */

/** Whether a row of the thread is searched. */
export function searched(row: Turn): boolean {

    return (row.shape === "user" || row.shape === "ai") && !row.agent;
}

/** A message's text as it reads on the page: without the Markdown marks for bold, code and links. In small letters. */
export function readText(text: string): string {

    return text
        .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
        .replace(/\*\*|`/g, "")
        .toLowerCase();
}

/** Each row's text is worked out once: a row that did not change is the same object on the next draw. */
const texts = new WeakMap<Turn, string>();

function textOf(row: Turn): string {

    let text = texts.get(row);

    if (text === undefined) {

        text = "text" in row ? readText(row.text) : "";
        texts.set(row, text);
    }

    return text;
}

/** The rows that hold `query`, as indexes into `rows`, the newest first. */
export function findRows(rows: readonly Turn[], query: string): number[] {

    const wanted = query.trim().toLowerCase();

    if (!wanted)
        return [];

    return rows.flatMap((row, index) => searched(row) && textOf(row).includes(wanted) ? [index] : []).reverse();
}

/** How many turns must be drawn, counted from the newest, for the row at `at` to be on the page. */
export function turnsToReach(rows: readonly Turn[], at: number): number {

    const yours = rows.slice(at).filter(row => row.shape === "user").length;

    // An answer belongs to the message before it.
    return rows[at]?.shape === "user" ? yours : yours + 1;
}

/** Every place `query` is in the text of `element`, as ranges to mark. */
function rangesIn(element: Element, query: string): Range[] {

    const wanted = query.trim().toLowerCase();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts: { node: Text; from: number }[] = [];

    let text = "";

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {

        parts.push({ node: node as Text, from: text.length });

        const own = (node as Text).data;
        const small = own.toLowerCase();

        // A few letters get longer in small letters, which would move every place after them.
        text += small.length === own.length ? small : own;
    }

    const place = (at: number) => {

        let index = parts.length - 1;

        while (index > 0 && parts[index].from > at)
            index--;

        return { node: parts[index].node, offset: at - parts[index].from };
    };

    const ranges: Range[] = [];

    for (let at = wanted ? text.indexOf(wanted) : -1; at >= 0; at = text.indexOf(wanted, at + wanted.length)) {

        // The end is read from the last letter, so it stays in that letter's own node.
        const start = place(at);
        const end = place(at + wanted.length - 1);
        const range = document.createRange();

        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset + 1);
        ranges.push(range);
    }

    return ranges;
}

/** The names the marks are styled by - see _chat.scss. */
const ALL = "eesha-find";
const CURRENT = "eesha-find-current";

/** Takes every mark off. */
export function clearMarks(): void {

    if (typeof CSS === "undefined" || !CSS.highlights)
        return;

    CSS.highlights.delete(ALL);
    CSS.highlights.delete(CURRENT);
}

/**
 * Marks `query` in the messages drawn, the one at `current` in a stronger
 * colour.
 *
 * @param inner The box the thread's rows are drawn in.
 * @param from  The first row drawn.
 *
 * @returns The element to scroll to for `current`. Nothing when that row is not drawn.
 */
export function markFound(inner: Element, rows: readonly Turn[], from: number, found: readonly number[], current: number, query: string): Element | undefined {

    // The searched rows are drawn as direct children, in order. A folded
    // sub agent's rows are deeper, so they are not among these.
    const drawn = inner.querySelectorAll(":scope > .ee-chat-turn--user, :scope > .ee-chat-turn--ai");
    const places = rows.flatMap((row, index) => index >= from && searched(row) ? [index] : []);

    const all: Range[] = [];
    const strong: Range[] = [];
    let target: Element | undefined;

    for (const at of found) {

        const element = drawn[places.indexOf(at)];

        if (!element)
            continue;

        const ranges = rangesIn(element.querySelector(".md-body") ?? element, query);

        (at === current ? strong : all).push(...ranges);

        if (at === current)
            target = ranges[0]?.startContainer.parentElement ?? element;
    }

    // An older browser has no marks. Going from message to message still works.
    if (typeof CSS !== "undefined" && CSS.highlights) {

        CSS.highlights.set(ALL, new Highlight(...all));
        CSS.highlights.set(CURRENT, new Highlight(...strong));
    }

    return target;
}
