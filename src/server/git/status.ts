import * as fs from "fs";
import * as path from "path";

import type { GitBranch, GitLists, GitOperation, GitRepo, GitStatus } from "../protocol";
import { git } from "../git";

/*
 * A repository's state: git status read into the panel's shape, and its branches, tags, stashes and remotes.
 */

// -------------------------------------------------------------------
// Status
// -------------------------------------------------------------------

/** The first `count` space-separated fields of a line, and the rest - a path may hold spaces. */
export function fields(line: string, count: number): { parts: string[]; rest: string } {

    const parts: string[] = [];

    let at = 0;

    for (let index = 0; index < count; index++) {

        const next = line.indexOf(" ", at);

        if (next < 0)
            return { parts, rest: "" };

        parts.push(line.slice(at, next));
        at = next + 1;
    }

    return { parts, rest: line.slice(at) };
}

/** `git status --porcelain=v2 --branch --show-stash -z` read into the panel's shape. Exported for the tests. */
export function parseStatus(text: string): Omit<GitStatus, "root" | "name" | "operation" | "head"> {

    const status: Omit<GitStatus, "root" | "name" | "operation" | "head"> = {
        branch: undefined,
        commit: undefined,
        ahead: 0,
        behind: 0,
        stashes: 0,
        files: []
    };

    const records = text.split("\0");

    for (let index = 0; index < records.length; index++) {

        const record = records[index];

        if (!record)
            continue;

        if (record.startsWith("# ")) {

            const [, key, ...value] = record.split(" ");
            const joined = value.join(" ");

            if (key === "branch.oid" && joined !== "(initial)")
                status.commit = joined;
            else if (key === "branch.head" && joined !== "(detached)")
                status.branch = joined;
            else if (key === "branch.upstream")
                status.upstream = joined;
            else if (key === "branch.ab") {

                const match = /^\+(\d+) -(\d+)$/.exec(joined);

                if (match) {

                    status.ahead = Number(match[1]);
                    status.behind = Number(match[2]);
                }

            } else if (key === "stash")
                status.stashes = Number(joined) || 0;

            continue;
        }

        const kind = record[0];

        if (kind === "1") {

            const { parts, rest } = fields(record, 8);

            status.files.push({ path: rest, index: parts[1][0], work: parts[1][1] });

        } else if (kind === "2") {

            const { parts, rest } = fields(record, 9);

            // The path it came from is the next record.
            const from = records[++index] ?? "";

            status.files.push({ path: rest, from, index: parts[1][0], work: parts[1][1] });

        } else if (kind === "u") {

            const { parts, rest } = fields(record, 10);

            status.files.push({ path: rest, index: parts[1][0], work: parts[1][1], conflict: true });

        } else if (kind === "?")
            status.files.push({ path: record.slice(2), index: "?", work: "?" });

        else if (kind === "!")
            (status.ignored ??= []).push(record.slice(2));
    }

    return status;
}

/** A merge, rebase, cherry-pick or revert that stopped and waits for Continue or Abort. */
export async function operationOf(root: string): Promise<GitOperation | undefined> {

    const names = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"];

    let lines: string[];

    try {

        lines = (await git(root, ["rev-parse", ...names.flatMap(name => ["--git-path", name])], {})).split(/\r?\n/);

    } catch {

        return undefined;
    }

    const there = (index: number): boolean => Boolean(lines[index]) && fs.existsSync(path.resolve(root, lines[index].trim()));

    if (there(0) || there(1))
        return "rebase";

    if (there(2))
        return "merge";

    if (there(3))
        return "cherry-pick";

    if (there(4))
        return "revert";

    return undefined;
}

/** One repository's state, for the panel. */
export async function repoStatus(repo: GitRepo): Promise<GitStatus> {

    // "matching": an ignored folder is one line, not every file in it.
    const text = await git(repo.root, ["status", "--porcelain=v2", "--branch", "--show-stash", "--untracked-files=all", "--ignored=matching", "-z"], {});

    const parsed = parseStatus(text);

    let head: string | undefined;

    if (parsed.commit)
        try {

            head = (await git(repo.root, ["log", "-1", "--format=%s"], {})).trim();

        } catch {

            // No commit yet.
        }

    return { root: repo.root, name: repo.name, ...parsed, ...(head !== undefined ? { head } : {}), operation: await operationOf(repo.root) };
}

// -------------------------------------------------------------------
// Lists: branches, tags, stashes, remotes, commits
// -------------------------------------------------------------------

export const UNIT = "\x1f";

export const RECORD = "\x1e";

export function records(text: string): string[][] {

    return text.split(RECORD).map(one => one.replace(/^\r?\n/, "")).filter(Boolean).map(one => one.split(UNIT));
}

/**
 * How far a local branch is from its upstream, from git's
 * `%(upstream:track,nobracket)`: "ahead 1, behind 2", "ahead 1",
 * "behind 2", "gone" or "". A count of 0 is left out.
 */
export function trackOf(text: string | undefined): { ahead?: number; behind?: number } {

    const ahead = Number(/ahead (\d+)/.exec(text ?? "")?.[1] ?? 0);
    const behind = Number(/behind (\d+)/.exec(text ?? "")?.[1] ?? 0);

    return { ...(ahead ? { ahead } : {}), ...(behind ? { behind } : {}) };
}

/** Branches, tags, stashes and remotes - for the branch window and the panel's menus. */
export async function repoLists(repo: GitRepo): Promise<GitLists> {

    const refs = await git(repo.root, [
        "for-each-ref",
        `--format=%(refname)${UNIT}%(refname:short)${UNIT}%(objectname:short)${UNIT}%(upstream:short)${UNIT}%(HEAD)${UNIT}%(symref)${UNIT}%(committerdate:unix)${UNIT}%(upstream:track,nobracket)${RECORD}`,
        "refs/heads", "refs/remotes", "refs/tags"
    ], {});

    const branches: GitBranch[] = [];
    const tags: string[] = [];

    for (const [full, short, commit, upstream, head, symref, date, track] of records(refs)) {

        if (full.startsWith("refs/tags/")) {

            tags.push(short);

            continue;
        }

        // origin/HEAD only points at another branch.
        if (symref)
            continue;

        branches.push({
            name: short,
            remote: full.startsWith("refs/remotes/"),
            commit,
            ...(upstream ? { upstream } : {}),
            ...(head === "*" ? { current: true } : {}),
            ...(Number(date) > 0 ? { at: Number(date) * 1000 } : {}),
            ...(upstream ? trackOf(track) : {})
        });
    }

    let stashes: GitLists["stashes"] = [];

    try {

        stashes = records(await git(repo.root, ["stash", "list", `--format=%gd${UNIT}%s${UNIT}%ct${RECORD}`], {}))
            .map(([ref, text, at]) => ({ index: Number(/\{(\d+)\}/.exec(ref)?.[1] ?? -1), text, at: Number(at) * 1000 }))
            .filter(one => one.index >= 0);

    } catch {

        // No stash yet.
    }

    const remotes: GitLists["remotes"] = [];

    for (const line of (await git(repo.root, ["remote", "-v"], {})).split(/\r?\n/)) {

        const match = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line.trim());

        if (match)
            remotes.push({ name: match[1], url: match[2] });
    }

    return { branches, tags, stashes, remotes };
}
