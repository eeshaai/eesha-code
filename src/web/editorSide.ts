import { useSyncExternalStore } from "react";

import type { EditorAreaChoice } from "../server/protocol";

/*
 * Which side of a session its open files take (eesha.editorArea in
 * settings.json):
 *
 *   right    the files on the right, the session in the center.
 *   center   the files in the center, the chat on the right.
 *
 * The server writes the choice into the page's <html>
 * (`data-editor-area`), so the page is drawn the right way round from
 * the start, and sends a new one when it changes - on the settings page
 * or with the button in a tab row.
 */

const listeners = new Set<() => void>();

const readSide = (): EditorAreaChoice => document.documentElement.dataset.editorArea === "center" ? "center" : "right";

/** Moves the editor area on this page now. */
export function applyEditorSide(side: EditorAreaChoice): void {

    document.documentElement.dataset.editorArea = side;

    for (const listener of [...listeners])
        listener();
}

function listen(listener: () => void): () => void {

    listeners.add(listener);

    return () => { listeners.delete(listener); };
}

/** Which side the editor area is on, drawn again when it moves. */
export function useEditorSide(): EditorAreaChoice {

    return useSyncExternalStore(listen, readSide);
}

/** The same, for code outside a draw. */
export const editorSide = readSide;
