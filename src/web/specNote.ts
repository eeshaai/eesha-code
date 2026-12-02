/*
 * The note typed in the box beside a spec that no chat has worked on yet
 * (WorkspacePage.tsx), shared with the spec's Start button
 * (SddEditor.tsx), which sends it along. One note per spec, kept for
 * this browser tab only.
 */

const notes = new Map<string, string>();

/** The key of one spec: its workspace, its folder and its name. */
export function specNoteKey(workspace: string, spec: string, folder?: string): string {

    return JSON.stringify([workspace, folder ?? "", spec]);
}

export function readSpecNote(key: string): string {

    return notes.get(key) ?? "";
}

export function writeSpecNote(key: string, text: string): void {

    if (text)
        notes.set(key, text);
    else
        notes.delete(key);

    for (const listener of listeners)
        listener(key);
}

const listeners = new Set<(key: string) => void>();

/** Calls `listen` with a spec's key whenever its note changes. Returns the stop. */
export function onSpecNote(listen: (key: string) => void): () => void {

    listeners.add(listen);

    return () => void listeners.delete(listen);
}
