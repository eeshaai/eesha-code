import { createContext } from "react";

import type { LogEntry } from "../../view/templates/logEntry";

/*
 * What the page around a spec tells the spec's view (SddRunView.tsx),
 * without the view knowing the page: which stage's file this tab is, and
 * where the plan's buttons go. The page's SddEditor.tsx provides it.
 * Nothing provided: the view picks its own stage.
 */
export interface SpecPageExtras {

    /** The stage whose file is on screen. The view never moves to another one: `onStage` opens that one's own tab. */
    phase?: string;

    /** What of the stage shows, by the view's tab id: `prompt`, `waves` or a plugin's page. Absent: its file. */
    view?: string;

    /** Where the session shows the plan's Start and Stop buttons. None: they show over the plan. */
    controls?: HTMLElement | null;

    /**
     * Places in the file tab's top bar for the document's buttons: the
     * Outline button beside the path; and what changed, the review notes
     * and Edit (then Cancel and Save) beside the File/Doc switch. Absent: the tab has no top bar, and the
     * buttons are in the footer. `null`: the bar is not drawn yet.
     */
    head?: { outline: HTMLElement | null; edit: HTMLElement | null };

    /** The document is not on screen: its tab shows the file or a diff. It stays drawn, hidden, and takes no keys. */
    away?: boolean;

    /** Opens another stage's file. */
    onStage?(phase: string): void;

    /** Hears the spec's own log lines, for the drawer's Logs tab - see specLog.ts. */
    onLog?(entries: LogEntry[]): void;

    /**
     * A Markdown file that is no spec's: the same view, with only what a
     * plain file has - the outline, editing and saving. No review notes,
     * and nothing that runs. See src/web/editorArea/DocView.tsx.
     */
    plain?: boolean;
}

export const SpecPageContext = createContext<SpecPageExtras>({});

/** A place in one of the spec's documents: the criteria `refs` of it, or a task's row in the plan. */
export interface SpecJump {

    artifact: string;

    /** The stage that writes the document. */
    target: string;

    refs: string[];

    task?: string;

    nonce: number;
}

/** A place in a document whose own tab is still to be drawn: that tab takes it when it is. */
let waiting: SpecJump | undefined;

export function leaveJump(jump: SpecJump): void {

    waiting = jump;
}

/** The place left for this stage's document, taken once. A place left for another stage stays for that one. */
export function takeJump(phase: string | undefined): SpecJump | undefined {

    if (phase === undefined || waiting?.target !== phase)
        return undefined;

    const jump = waiting;

    waiting = undefined;

    return jump;
}
