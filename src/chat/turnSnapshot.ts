import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";

import type { TurnChanges } from "../core/models/run";
import { SAFE_GIT, safeGitEnv } from "../core/process/safeGit";

/*
 * What one chat turn did to the files.
 *
 * Before the turn and after it, the whole working tree is written into
 * git's object store as a tree - through a copy of a file list kept in
 * the git folder (see `snapshot`), so the real index, the branch and the
 * working files are never touched. Comparing the two trees lists the files the turn added,
 * changed or deleted, whoever did the writing (the agent's own tools, a
 * shell command it ran). The "before" tree is also what a diff shows on
 * the left and what Undo puts back.
 *
 * What it cannot see: files git ignores. And outside a git repository
 * there is nothing to write a tree into, so a turn there lists nothing.
 *
 * What is left behind: loose objects in `.git/objects` that no branch
 * points at, which git's own garbage collection removes, and the kept
 * file list, `.git/eesha-snapshot-index`.
 */

/** Big enough for any file a diff would show. */
const MAX_BUFFER = 256 * 1024 * 1024;

/** Runs git with the repository's own fsmonitor and filter programs turned off (see core/process/safeGit.ts). */
async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {

    const safeEnv = await safeGitEnv(cwd, env ?? process.env);

    return new Promise((resolve, reject) => {

        execFile("git", [...SAFE_GIT, ...args], { cwd, env: safeEnv, windowsHide: true, maxBuffer: MAX_BUFFER }, (error, stdout, stderr) => {

            if (error)
                reject(new Error(`git ${args[0]} failed: ${String(stderr || error.message).trim()}`));
            else
                resolve(stdout);
        });
    });
}

/** The repository's top folder, or `undefined` when the workspace is not in one. */
export async function repoRoot(workspace: string): Promise<string | undefined> {

    try {

        return path.resolve((await git(workspace, ["rev-parse", "--show-toplevel"])).trim());

    } catch {

        return undefined;
    }
}

/**
 * Where a repository's snapshots keep their own copy of the file list
 * between turns, inside its git folder - see {@link snapshot}.
 */
export const SNAPSHOT_INDEX = "eesha-snapshot-index";

/**
 * The working tree as it is now, as a git tree id - tracked files as
 * they are on disk, and untracked ones git does not ignore.
 *
 * Git works through a copy of a file list, never the real one, so the
 * real index is not touched. The copy starts from the list the last
 * snapshot of this repository left in `.git/eesha-snapshot-index`, or
 * from the real index the first time. That list knows the size and time
 * of every file the last snapshot saw, untracked ones too, so git reads
 * again only the files that changed since. Started from the real index
 * every time, git read and saved every untracked file on every turn -
 * minutes on a repository full of logs and test output.
 *
 * Whatever list it starts from, `add -A` makes it match the files on
 * disk, so the tree is the same. The copy is kept for next time by
 * renaming it over the last one; when that fails, it is deleted and the
 * next snapshot is only slower.
 */
export async function snapshot(root: string): Promise<string> {

    const [index, kept] = (await git(root, ["rev-parse", "--git-path", "index", "--git-path", SNAPSHOT_INDEX]))
        .split(/\r?\n/)
        .map(line => path.resolve(root, line.trim()));

    // Beside the kept list, so the rename below stays on one drive.
    const temp = `${kept}.${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    try {

        const from = fs.existsSync(kept) ? kept : index;

        if (fs.existsSync(from))
            fs.copyFileSync(from, temp);

        const env = { ...process.env, GIT_INDEX_FILE: temp };

        await git(root, ["add", "-A", "--", "."], env);

        const tree = (await git(root, ["write-tree"], env)).trim();

        try {

            fs.renameSync(temp, kept);

        } catch {

            // Another snapshot is reading it right now. Kept next time.
        }

        return tree;

    } finally {

        fs.rmSync(temp, { force: true });
    }
}

/** Reads `git diff-tree --name-status` output. Renames are off, so every row is A, M or D. */
export function parseNameStatus(output: string): TurnChanges["files"] {

    const files: TurnChanges["files"] = [];

    // `-z`: fields end in NUL, so a path with a tab or a quote in it
    // comes through as written.
    const fields = output.split("\0");

    for (let index = 0; index + 1 < fields.length; index += 2) {

        const code = fields[index].trim();
        const file = fields[index + 1];

        if (!file)
            continue;

        const status = code.startsWith("A") ? "added" : code.startsWith("D") ? "deleted" : "modified";

        files.push({ path: file, status });
    }

    return files;
}

/**
 * Reads `git diff-tree --numstat -z` output: each file's lines added and
 * removed, by path. Renames are off, so each row is "added<TAB>removed<TAB>path".
 * A binary file has "-" for both and is left out: it has no lines.
 */
export function parseNumstat(output: string): Map<string, { added: number; removed: number }> {

    const counts = new Map<string, { added: number; removed: number }>();

    for (const row of output.split("\0")) {

        const match = /^(\d+)\t(\d+)\t([\s\S]+)$/.exec(row);

        if (match)
            counts.set(match[3], { added: Number(match[1]), removed: Number(match[2]) });
    }

    return counts;
}

/**
 * The same files with how many lines each gained and lost between the two
 * snapshots. The counts are extra: when git cannot give them, the files
 * come back as they were.
 */
export async function withLineCounts(root: string, before: string, after: string, files: TurnChanges["files"]): Promise<TurnChanges["files"]> {

    if (!files.length)
        return files;

    try {

        const counts = parseNumstat(await git(root, ["diff-tree", "-r", "-z", "--no-renames", "--numstat", before, after]));

        return files.map(file => {

            const count = counts.get(file.path);

            return count ? { ...file, ...count } : file;
        });

    } catch {

        return files;
    }
}

/** Every file that differs between two snapshots. */
export async function changedBetween(root: string, before: string, after: string): Promise<TurnChanges["files"]> {

    if (before === after)
        return [];

    return parseNameStatus(await git(root, ["diff-tree", "-r", "-z", "--no-renames", "--name-status", before, after]));
}

/**
 * One file's bytes in a snapshot, as they would be checked out - line
 * endings and other filters applied, so putting it back gives the file
 * the person had. `undefined` when the file is not in that snapshot.
 */
export async function contentAt(root: string, tree: string, file: string): Promise<Buffer | undefined> {

    // Line endings still apply; a filter program the repository's own config names does not run.
    const env = await safeGitEnv(root, process.env);

    return new Promise(resolve => {

        execFile(
            "git", [...SAFE_GIT, "cat-file", "--filters", `${tree}:${file}`],
            { cwd: root, env, windowsHide: true, maxBuffer: MAX_BUFFER, encoding: "buffer" },
            (error, stdout) => resolve(error ? undefined : stdout));
    });
}
