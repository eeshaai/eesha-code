/*
 * Small pieces the SDD run view (SddRunView.tsx) uses: its constants,
 * the link to another spec document with its hover preview, the EARS
 * word marks, the outline list and its sticky section bar, the wave
 * badge, task text, the view's icons, and text-box helpers.
 */

import React from "react";
import { LogLine } from "../../core/models/run";
import { SpecStage } from "../../shared/runMessages";
import { Field } from "./mdKeys";
import { OutlineItem } from "./outline";

export { SpecRefLink, highlightEars } from "./runViewHelpers/SpecRefLink";
export { OutlineList } from "./runViewHelpers/OutlineList";
export { type WaveRow, WaveBadge } from "./runViewHelpers/WaveBadge";
export { TASK_TEXT, TaskText } from "./runViewHelpers/TaskText";
export { ICONS, type IconSize, ICON_SIZES, Icon } from "./runViewHelpers/Icon";

/**
 * A session's mark in the sessions pane, as the UI library's status dot:
 * pulsing yellow while a question waits, blue while the agent works, red
 * when the run failed - and the words a screen reader says for each.
 */
export const PANE_DOT: Record<string, { status: "connecting" | "busy" | "error"; words: string }> = {
    waiting: { status: "connecting", words: "Waiting for you" },
    running: { status: "busy", words: "Working" },
    failed: { status: "error", words: "Failed" }
};

/** The lane picker's row for the phase's own lines rather than one chat. */
export const COMMON = "@common";

/** How many levels of a plan's tasks the outline lists: `1.`, `1.1` and `1.1.1`. */
export const OUTLINE_TASK_LEVELS = 3;

/** A document with nothing collapsed in its outline. */
export const NOTHING_CLOSED: ReadonlySet<number> = new Set();

/** A question or a permission request in these lines that has no answer yet. */
export function hasOpenAsk(lines: readonly LogLine[]): boolean {

    const answered = new Set(lines.filter(line => line.kind === "answer" && line.askId).map(line => line.askId));

    return lines.some(line => line.kind === "ask" && line.askId && !answered.has(line.askId));
}

/** basename without importing path into the page bundle. */
export function fileName(artifact: string): string {

    return artifact.split(/[\\/]/).pop() ?? artifact;
}

/** The position: the first document phase whose artifact is missing. Undefined when every document exists. */
export function positionOf(stages: SpecStage[]): SpecStage | undefined {

    return stages.find(stage => stage.artifact && !stage.exists);
}

/** The stage before a hidden gate - the actionable one whose page starts what the gate runs. */
export function beforeGate(stages: SpecStage[], gateName: string): SpecStage | undefined {

    const index = stages.findIndex(stage => stage.name === gateName);

    return index > 0 ? stages[index - 1] : undefined;
}

/** The hidden gate right after a stage, when there is one. */
export function hiddenGateAfter(stages: SpecStage[], name: string): SpecStage | undefined {

    const index = stages.findIndex(stage => stage.name === name);

    const next = index >= 0 ? stages[index + 1] : undefined;

    return next?.hidden ? next : undefined;
}

/** The last document that exists - when a gate is parked, this is the one being approved. */
export function underReview(stages: SpecStage[]): SpecStage | undefined {

    return [...stages].reverse().find(stage => stage.artifact && stage.exists);
}

/** The class a followed reference's landing place wears while it flashes, and for how long. */
export const FLASH = "sdd-ref-target--flash";

/**
 * What Next and a group's ▶ do, for their tooltip: the open tasks are
 * worked one after another in the plan's order, each the way its line
 * says.
 */
export const NEXT_TITLE = "one after another in the plan's order, wave by wave: agent tasks in an agent chat, a Run: command in a shell, a Run: workflow in the run panel, and a task done by hand waits for your tick. A command or workflow that succeeds ticks its own box; one that fails stops the plan there";
export const FLASH_MS = 1100;

/**
 * The same flash on a note card, when a margin mark has just brought the
 * panel to it. Same length as the reference flash on purpose.
 */
export const NOTE_FLASH = "ee-comment--highlight";

/**
 * Whether two paths name the same file.
 *
 * A stage's artifact arrives in the platform's spelling and a resolved
 * citation is always forward-slashed, so both are normalised. Compared
 * case-insensitively because Windows treats `Requirements.md` and
 * `requirements.md` as one file.
 */
export function samePath(left: string | undefined, right: string): boolean {

    return left !== undefined
        && left.replace(/\\/g, "/").toLowerCase() === right.replace(/\\/g, "/").toLowerCase();
}

/** The plain words a node renders to - a reference is recognised by its text, not its markup. */
export function plainText(node: React.ReactNode): string {

    if (typeof node === "string" || typeof node === "number")
        return String(node);

    if (Array.isArray(node))
        return node.map(plainText).join("");

    if (React.isValidElement(node))
        return plainText((node.props as { children?: React.ReactNode }).children);

    return "";
}

/**
 * What to call a phase on screen. Messages carry the id; a style that
 * wants its own word sets a label, and this is where it is applied.
 */
export function labelOf(stages: SpecStage[], name: string | undefined): string {

    return stages.find(stage => stage.name === name)?.label ?? name ?? "";
}

/** What an execution stage's lens reads: the last existing document before it. Undefined until that document exists. */
export function lensDocOf(stages: SpecStage[], name: string): SpecStage | undefined {

    const index = stages.findIndex(stage => stage.name === name);

    if (index < 0)
        return undefined;

    return [...stages.slice(0, index)].reverse().find(stage => stage.artifact && stage.exists);
}

/**
 * Scroll an outline list just enough to show its lit entry.
 *
 * By hand rather than `scrollIntoView`, which also scrolls every
 * scrolling box around the list - the document pane among them.
 */
export function keepHereInView(list: HTMLElement | null) {

    const item = list?.querySelector<HTMLElement>(".sdd-outline__item--here");

    if (!list || !item)
        return;

    const box = list.getBoundingClientRect();
    const place = item.getBoundingClientRect();

    if (place.top < box.top)
        list.scrollTop -= box.top - place.top;

    else if (place.bottom > box.bottom)
        list.scrollTop += place.bottom - box.bottom;
}

/**
 * The bar across the top of a scrolled document: the heading the top
 * of the pane is under, and every heading above that one it belongs
 * to. Pressing one goes to it.
 *
 * It sits in a sticky box of no height, so showing or hiding it moves
 * nothing under it - the gutter measured every block where it is, and
 * it stays there. It lies over the text, the way the heading it names
 * would if the heading itself stuck.
 */
export function stickyChain(chain: readonly OutlineItem[], go: (line: number) => void) {

    return (
        <div className="sdd-crumbs">

            {/* Always there, hidden when empty: the scroll reading counts
                the top of the pane from under it, and a heading jumped to
                lands under it, so the line it measures must not come and
                go with the text. */}
            <nav
                className={"sdd-crumbs__bar" + (chain.length === 0 ? " sdd-crumbs__bar--empty" : "")}
                aria-label="Section you are in"
                aria-hidden={chain.length === 0}>
                {chain.map((item, index) => (
                    <React.Fragment key={item.line}>

                        {index > 0 && <span className="sdd-crumbs__sep" aria-hidden="true">›</span>}

                        <button
                            className="sdd-crumbs__item"
                            title={"Go to " + item.text + " (line " + item.line + ")"}
                            onClick={() => go(item.line)}>
                            {item.text}
                        </button>
                    </React.Fragment>
                ))}
            </nav>
        </div>
    );
}

/**
 * One rendered block, and where it sits.
 *
 * The gutter is its own column rather than a `::before` on each block.
 * That costs a measuring pass but keeps line numbers out of a copied
 * selection, and gives the change bar and note mark somewhere to sit.
 */
export interface Mark {

    /** The file's own line number, frontmatter included. */
    line: number;

    /** The last file line this block covers - a paragraph is rarely one line. */
    end: number;

    /** Pixels from the top of the reading pane, and how tall the block is. */
    top: number;

    height: number;

    /**
     * The height of the block's first line. The line number is centred
     * in a box of this height so it sits on the line it names, whatever
     * size that line is set in.
     */
    lead: number;
}

/** Whether two measurements say the same thing - what stops a resize observer looping. */
export function sameMarks(left: readonly Mark[], right: readonly Mark[]): boolean {

    return left.length === right.length
        && left.every((mark, index) =>
            mark.line === right[index].line
            && mark.end === right[index].end
            && mark.top === right[index].top
            && mark.height === right[index].height
            && mark.lead === right[index].lead);
}

/**
 * The sizes the document can be read at. Fixed steps, each one checked
 * against the layout. 1 is the default size, where a document opens.
 */
export const TYPE_SCALES = [0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];

/** What a textarea currently holds and where its selection is - the shape every shortcut in {@link mdKeys} works on. */
export function fieldOf(area: HTMLTextAreaElement): Field {

    return { text: area.value, start: area.selectionStart, end: area.selectionEnd };
}

/**
 * A shortcut's result written back into the field it came from.
 *
 * Uses the prototype's value setter, not `area.value = text`. React
 * keeps a tracker on the DOM node with the last value it saw, and a
 * plain assignment updates that tracker too, so the `input` event that
 * follows looks like a no-op and React drops it. The setter leaves the
 * tracker stale, so React sees the change.
 *
 * The selection is restored after the text, because assigning a value
 * moves the caret to the end.
 */
export function applyToField(area: HTMLTextAreaElement, next: Field) {

    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;

    setter?.call(area, next.text);

    area.setSelectionRange(next.start, next.end);
    area.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A note's id. Time plus randomness, so two notes in the same second differ. */
export function noteId(): string {

    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * A path as a `file://` URI: forward slashes, and the third slash a
 * Windows drive letter needs. Display only; `openFile` takes the real
 * path.
 */
export function fileUri(path: string): string {

    const slashed = path.replace(/\\/g, "/");

    return "file://" + (slashed.startsWith("/") ? "" : "/") + slashed;
}
