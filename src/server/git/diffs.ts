import * as fs from "fs";
import * as path from "path";

import type { GitBlame, GitBlameCommit, GitDiff, GitDiffAsk, GitRepo } from "../protocol";
import { splitLines } from "../../view/diff/lineDiff";
import { GitError, git } from "../git";
import { checkHash, checkPath } from "./checks";
import { parentOf } from "./graph";
import { hasHead } from "./actions";

/*
 * A file's two sides for a diff, and who last changed each line.
 */

/** The largest file side the panel shows in a diff. */
export const MAX_SIDE_BYTES = 2 * 1024 * 1024;

// -------------------------------------------------------------------
// Diffs
// -------------------------------------------------------------------

/** One side of a diff from git: `rev:path`, or `:path` for the staged copy. Nothing when it is not there. */
export async function sideAt(root: string, spec: string): Promise<Buffer | undefined> {

    try {

        return await git(root, ["cat-file", "blob", spec], { raw: true });

    } catch {

        return undefined;
    }
}

export function fileOnDisk(absolute: string): Buffer | undefined {

    try {

        return fs.statSync(absolute).isFile() ? fs.readFileSync(absolute) : undefined;

    } catch {

        return undefined;
    }
}

export const isBinary = (bytes: Buffer | undefined): boolean => bytes !== undefined && bytes.subarray(0, 8192).includes(0);

/**
 * A file's two sides:
 * - `staged`: the last commit against the staged copy.
 * - `changes`: the staged copy against the file on disk (nothing on the left for a new file).
 * - `conflict`: the last commit against the file on disk, with its conflict marks.
 * - `commit`: the commit's first parent against the commit.
 */
export async function fileDiff(repo: GitRepo, ask: GitDiffAsk): Promise<GitDiff> {

    const file = checkPath(repo.root, ask.path);
    const from = ask.from ? checkPath(repo.root, ask.from) : file;

    let before: Buffer | undefined;
    let after: Buffer | undefined;

    if (ask.side === "staged") {

        before = await sideAt(repo.root, `HEAD:${from}`);
        after = await sideAt(repo.root, `:${file}`);

    } else if (ask.side === "changes") {

        before = await sideAt(repo.root, `:${file}`);
        after = fileOnDisk(path.join(repo.root, file));

    } else if (ask.side === "conflict") {

        before = await sideAt(repo.root, `HEAD:${file}`);
        after = fileOnDisk(path.join(repo.root, file));

    } else {

        const hash = checkHash(ask.commit);
        const parent = await parentOf(repo.root, hash);

        before = parent ? await sideAt(repo.root, `${parent}:${from}`) : undefined;
        after = await sideAt(repo.root, `${hash}:${file}`);
    }

    if (isBinary(before) || isBinary(after))
        return { binary: true, after: "" };

    if ((before?.length ?? 0) > MAX_SIDE_BYTES || (after?.length ?? 0) > MAX_SIDE_BYTES)
        return { tooLarge: true, after: "" };

    return {
        ...(before !== undefined ? { before: before.toString("utf8") } : {}),
        after: after?.toString("utf8") ?? ""
    };
}

/** A file's entry in the staged list, as `git ls-files -s` writes it: "<mode> <id> <stage>\t<path>". None when git does not track it. */
export async function indexEntry(root: string, file: string): Promise<string | undefined> {

    // Literal: a name with * or ? in it names only itself.
    const text = await git(root, ["--literal-pathspecs", "ls-files", "-s", "-z", "--", file], {});

    return text.split("\0").find(entry => entry.slice(entry.indexOf("\t") + 1) === file);
}

/** `git blame --porcelain` read into each line's commit and the commits named. A line not committed yet gets "". Exported for the tests. */
export function parseBlame(text: string): GitBlame {

    const lines: string[] = [];
    const commits: Record<string, GitBlameCommit> = {};

    let current = "";

    for (const line of text.split("\n")) {

        // The line's own text: it belongs to the commit named last.
        if (line.startsWith("\t")) {

            lines.push(current);

            continue;
        }

        const head = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ \d+( \d+)?$/.exec(line);

        if (head) {

            // All zeros: not committed yet.
            current = /^0+$/.test(head[1]) ? "" : head[1];

            if (current && !commits[current])
                commits[current] = { hash: current, short: current.slice(0, 7), author: "", at: 0, subject: "" };

            continue;
        }

        const commit = current ? commits[current] : undefined;

        if (!commit)
            continue;

        const space = line.indexOf(" ");
        const key = space < 0 ? line : line.slice(0, space);
        const value = space < 0 ? "" : line.slice(space + 1);

        if (key === "author")
            commit.author = value;
        else if (key === "author-time")
            commit.at = Number(value) * 1000;
        else if (key === "summary")
            commit.subject = value;
    }

    return { lines, commits };
}

/**
 * Who last changed each line of a file on disk. A file git does not
 * track, or a repository with no commit yet, has "" on every line and no
 * commits: nothing of it is committed.
 */
export async function blame(repo: GitRepo, file: unknown): Promise<GitBlame> {

    const relative = checkPath(repo.root, file);
    const bytes = fileOnDisk(path.join(repo.root, relative));

    if (bytes === undefined)
        throw new GitError("That file is not on disk.");

    if (bytes.length > MAX_SIDE_BYTES)
        throw new GitError("Too large to show who changed each line.");

    if (isBinary(bytes))
        throw new GitError("Not a text file.");

    // Git blames a file it has in the last commit or in the staged list; any other it refuses.
    const known = await hasHead(repo.root)
        && (await indexEntry(repo.root, relative) !== undefined || await sideAt(repo.root, `HEAD:${relative}`) !== undefined);

    if (!known)
        return { lines: splitLines(bytes.toString("utf8")).map(() => ""), commits: {} };

    return parseBlame(await git(repo.root, ["blame", "--porcelain", "--", relative], {}));
}
