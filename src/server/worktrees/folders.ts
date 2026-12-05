import * as fs from "fs";
import * as path from "path";
import { git, GitError } from "../git";
import { worktreesHome } from "../paths";
import { folderKey, type WorkspaceWorktree, type WorktreeFolderView } from "../protocol";
import { ADD_MS, DISCARDED_REFS, cloneFolderOf, isUnder, quiet, said } from "../worktrees";
import { rememberDiscarded } from "./discarded";

/*
 * Worktree folders on disk: checking and making them again at start, setup files, sizes, and removing unused ones.
 */

/**
 * A worktree record checked against the disk, at server start:
 *
 * - Open, folder gone, branch still there: kept as it is - its line says
 *   the folder is gone and offers Make it again.
 * - Open, and the branch or the repository is gone too: `gone`.
 * - Thrown away, and its kept last commit still there: put on the list
 *   with the time it was thrown away, for one thrown away before the list
 *   was kept. `dropOldDiscarded` lets it go after 14 days.
 *
 * Gives back the record, changed or not.
 */
export async function checkWorktree(worktree: WorkspaceWorktree, now: number = Date.now()): Promise<WorkspaceWorktree> {

    if (worktree.state === "discarded") {

        const ref = `${DISCARDED_REFS}${worktree.branch}`;

        if (worktree.ended !== undefined && fs.existsSync(worktree.repo) && await quiet(worktree.repo, ["rev-parse", "--verify", "-q", ref]))
            rememberDiscarded(worktree.repo, ref, worktree.ended);

        return worktree;
    }

    if (worktree.state !== "open" && worktree.state !== "pr")
        return worktree;

    if (!fs.existsSync(worktree.repo) || !await quiet(worktree.repo, ["rev-parse", "--verify", "-q", `refs/heads/${worktree.branch}`]))
        return fs.existsSync(worktree.path) ? worktree : { ...worktree, state: "gone", ended: now };

    return worktree;
}

/** Makes a worktree's folder again from its branch, when the folder is gone and the branch is still there. */
export async function remakeWorktree(worktree: WorkspaceWorktree, label: string): Promise<void> {

    if (fs.existsSync(worktree.path))
        throw new GitError("The worktree folder is there already.");

    // git still lists the missing folder until it is pruned.
    await quiet(worktree.repo, ["worktree", "prune"]);

    try {

        await git(worktree.repo, ["worktree", "add", worktree.path, worktree.branch], { timeout: ADD_MS });

    } catch (error) {

        throw new GitError(`Could not make the worktree again: ${said(error)}`);
    }

    await quiet(worktree.repo, ["worktree", "lock", "--reason", `Eesha Code workspace ${label}`, worktree.path]);
}

/**
 * Copies a workspace's setup files from your clone's main folder into
 * the worktree's: each when it is there. Gives back what was copied.
 */
export function copySetupFiles(mainFolder: string, worktreeFolder: string, paths: readonly string[]): string[] {

    const copied: string[] = [];

    for (const one of paths) {

        const from = path.resolve(mainFolder, one);
        const to = path.resolve(worktreeFolder, one);

        // Never outside either folder - the paths were checked when saved, and again here.
        if (!isUnder(from, mainFolder) || !isUnder(to, worktreeFolder) || !fs.existsSync(from))
            continue;

        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.cpSync(from, to, { recursive: true, force: true });
        copied.push(one);
    }

    return copied;
}

/** The most files counted for one folder's size in Settings › Storage. */
export const SIZE_FILE_LIMIT = 200_000;

/** A folder's size on disk, counting at most `SIZE_FILE_LIMIT` files. */
export function folderSize(folder: string): { bytes: number; more?: true } {

    let bytes = 0;
    let files = 0;
    const waiting = [folder];

    while (waiting.length) {

        const at = waiting.pop()!;
        let entries: fs.Dirent[];

        try {

            entries = fs.readdirSync(at, { withFileTypes: true });

        } catch {

            continue;
        }

        for (const entry of entries) {

            if (++files > SIZE_FILE_LIMIT)
                return { bytes, more: true };

            const full = path.join(at, entry.name);

            if (entry.isDirectory())
                waiting.push(full);
            else if (entry.isFile()) {

                try {

                    bytes += fs.statSync(full).size;

                } catch {

                    // Gone while counting.
                }
            }
        }
    }

    return { bytes };
}

/**
 * Every worktree folder under ~/.eesha/wt (`<repo>-<hash>/<name>`), with
 * its size, and who uses it from `owners` (a folder's key to a name).
 */
export function worktreeFolders(owners: ReadonlyMap<string, { name: string; branch: string }>, home: string = worktreesHome()): WorktreeFolderView[] {

    const folders: WorktreeFolderView[] = [];

    const list = (folder: string): string[] => {

        try {

            return fs.readdirSync(folder, { withFileTypes: true }).filter(one => one.isDirectory()).map(one => path.join(folder, one.name));

        } catch {

            return [];
        }
    };

    for (const repo of list(home))
        for (const one of list(repo)) {

            const owner = owners.get(folderKey(one));

            folders.push({ path: one, ...(owner ? { owner: owner.name, branch: owner.branch } : {}), ...folderSize(one) });
        }

    return folders;
}

/**
 * Removes a folder under ~/.eesha/wt that nothing uses any more: through
 * git when it is still a worktree of its repository, else from disk.
 */
export async function removeWorktreeFolder(folder: string): Promise<void> {

    const home = worktreesHome();
    const relative = path.relative(home, path.resolve(folder)).split(path.sep);

    if (relative.length !== 2 || relative.some(part => !part || part === ".."))
        throw new GitError("Only a worktree folder under ~/.eesha/wt can be removed here.");

    const clone = cloneFolderOf(folder);

    if (clone !== folder && fs.existsSync(clone)) {

        await quiet(clone, ["worktree", "unlock", folder]);
        await quiet(clone, ["worktree", "remove", "--force", folder]);
    }

    fs.rmSync(folder, { recursive: true, force: true });

    if (clone !== folder && fs.existsSync(clone))
        await quiet(clone, ["worktree", "prune"]);
}
