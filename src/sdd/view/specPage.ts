import { createContext } from "react";
import type React from "react";

import type { MenuEntry } from "../../view/ui";

/*
 * What the page around a spec adds to the spec's view (SddRunView.tsx),
 * without the view knowing the page: the box over the document that says
 * what waits for you, items at the end of the header's ⋯ menu - the
 * spec's older chats - and the note typed in the box beside the spec.
 * The page's SddEditor.tsx provides it. Nothing provided: the view draws
 * without them.
 */
export interface SpecPageExtras {

    /**
     * Drawn over the document, above everything else of the phase.
     * `end`: the spec's main button (Start Requirements), drawn at the
     * end of the box's line - the line that says when to press it.
     */
    box?(end: React.ReactNode): React.ReactNode;

    /** Added at the end of the header's ⋯ menu. */
    menu?: MenuEntry[];

    /** What is typed in the box beside the spec: Start sends it along as the phase's first note. */
    note?(): string;

    /** Start sent the note: the box beside the spec empties. */
    noteSent?(): void;
}

export const SpecPageContext = createContext<SpecPageExtras>({});
