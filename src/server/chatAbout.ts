import * as fs from "fs";
import * as path from "path";

import { folderKey, type Workspace, workspaceKey } from "./protocol";

/*
 * File explorer's Chat about this: which workspace a new session about a
 * file or folder goes to. It is the workspace named like the repository's
 * folder (eesha-code) whose main folder is that repository:
 *
 *   there     an open one: the session goes there
 *   archived  only an archived one: it is brought back first
 *   new       none: one is made, with that name and folder, and no work item
 *
 * A work item's workspace (a link or a worktree) is never picked: a chat
 * about the code is not part of a work item. Never No workspace either:
 * a session there gets no workspace memory.
 */

/** Where Chat about this goes, as the popup says it. `key`: the workspace's, when there is one. */
export interface ChatAboutPlace {

    /** The repository's folder: the new session's main folder. */
    root: string;

    /** The workspace's name: the repository folder's name. */
    name: string;

    state: "there" | "archived" | "new";

    key?: string;
}

/**
 * The repository a full path is in: the nearest folder up from it that
 * holds `.git` (a folder, or a worktree's file). Not in one: the folder
 * itself, or a file's own folder.
 */
export function repoRootOf(target: string): string {

    let folder = fs.statSync(target, { throwIfNoEntry: false })?.isDirectory() ? target : path.dirname(target);
    const start = folder;

    for (;;) {

        if (fs.existsSync(path.join(folder, ".git")))
            return folder;

        const up = path.dirname(folder);

        if (up === folder)
            return start;

        folder = up;
    }
}

/** The folder's own name - a drive's letter for a drive. */
function folderName(folder: string): string {

    return path.basename(folder) || folder.replace(/[\\/:]+$/g, "") || folder;
}

/** Which workspace a session about the repository at `root` goes to - see the top of this file. */
export function chatAboutPlace(workspaces: readonly Workspace[], root: string): ChatAboutPlace {

    const name = folderName(root);

    const fits = workspaces.filter(one =>
        !one.link && !one.worktree
        && one.name.trim().toLowerCase() === name.toLowerCase()
        && folderKey(one.folders[0] ?? "") === folderKey(root));

    const open = fits.find(one => !one.archived);
    const found = open ?? fits[0];

    if (!found)
        return { root, name, state: "new" };

    return { root, name: found.name, state: open ? "there" : "archived", key: workspaceKey(found) };
}
