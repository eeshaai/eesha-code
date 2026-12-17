import * as path from "path";

import { listFiles, listFolders, workingFoldersHere } from "./folders";
import type { FileItem } from "./protocol";
import { readShown, type Shown } from "./ServerChatHost";

/*
 * What File explorer reads: folders and files anywhere on this machine,
 * with no session (shared/explorerAddress.ts). It only reads - nothing
 * is made, changed or deleted. The server answers only its own page,
 * signed in with the key, as for every other request.
 */

/** A full path from a request, or nothing. */
function fullPath(value: unknown): string | undefined {

    return typeof value === "string" && path.isAbsolute(value) ? path.resolve(value) : undefined;
}

/**
 * One folder's files and folders, as the files pane lists them. No path:
 * the drives, by their letter ("C:"), or `/` off Windows - and in
 * `working`, the working folders set on the settings page that are there,
 * each named by its full path.
 */
export async function explorerFiles(value: unknown, workingFolders: readonly string[] = []): Promise<{ entries: FileItem[]; working?: FileItem[] } | { problem: string }> {

    if (value === undefined) {

        const top = await listFolders(undefined);
        const working = workingFoldersHere(workingFolders).map(folder => path.resolve(folder));

        return {
            working: working.map(folder => ({ name: folder, path: folder, folder: true })),
            entries: top.entries.map(one => ({ name: one.name.replace(/[\\/]+$/, "") || one.name, path: one.path, folder: true }))
        };
    }

    const folder = fullPath(value);

    if (!folder)
        return { problem: "Not a full folder path." };

    try {

        return { entries: await listFiles(folder) };

    } catch (error) {

        return { problem: (error as Error).message };
    }
}

/** One file's text: not a folder, not past 2 MB (10 MB with `openLarge`), not binary - each says why it is not shown. */
export function explorerFile(value: unknown, openLarge = false): Shown {

    const file = fullPath(value);

    return file ? readShown(file, openLarge) : { problem: "Not a full file path." };
}
