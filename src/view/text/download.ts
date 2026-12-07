/** Triggers a browser download of `content` as a local file - no server round trip. */
export function downloadTextFile(filename: string, content: string, mimeType = 'text/markdown'): void {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

/** The browser's "Save as" window. Only Chrome and Edge have it. */
type SaveFilePicker = (options: { suggestedName: string }) => Promise<{
    createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}>;

/**
 * Saves `content` as a file. In Chrome and Edge the "Save as" window opens
 * with `filename` filled in, so the person picks the folder and can change
 * the name. Other browsers save straight to the Downloads folder.
 * Closing the window saves nothing.
 */
export async function saveTextFile(filename: string, content: string): Promise<void> {

    const picker = (globalThis as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;

    if (!picker) {
        downloadTextFile(filename, content, 'text/plain');
        return;
    }

    let handle: Awaited<ReturnType<SaveFilePicker>>;

    try {
        handle = await picker({ suggestedName: filename });
    } catch (error) {
        // The person closed the window: they chose not to save.
        if ((error as { name?: string } | undefined)?.name === 'AbortError')
            return;

        // The window could not open (a blocked frame, say): save the plain way.
        downloadTextFile(filename, content, 'text/plain');
        return;
    }

    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
}

/** Downloads a chat answer as a markdown file named `response-<time>.md`. */
export function downloadResponse(text: string): void {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadTextFile(`response-${stamp}.md`, text);
}
