import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";

import type {
    GitAction, GitBlame, GitBlameCommit, GitBranch, GitCommit, GitCommitDetails, GitCommitFile, GitCommitPage, GitDiff, GitDiffAsk, GitFile,
    GitGraphRefs, GitLists, GitOperation, GitRepo, GitStatus
} from "./protocol";
import { inWorktrees } from "./paths";
import { type ConflictPick, parseConflicts, resolveConflicts } from "../view/diff/conflicts";
import { splitLines } from "../view/diff/lineDiff";
import { applyPicked, diffStamp, isPickedLines, type PickedLines } from "../view/diff/partApply";

/*
 * The git panel's side on the server: which repositories a chat's folders
 * give, what each one's state is, a file's two sides for a diff, and every
 * action the panel's buttons run.
 *
 * Every git call goes through `git()` here: no shell, the repository as
 * its working folder, never waiting for typed input. Every path the page
 * sends is checked to be inside the repository and goes after `--`; every
 * name is checked before it reaches git (see `checkName`).
 */

/** Large enough for a big status or log. */
const MAX_BUFFER = 64 * 1024 * 1024;

/** Reads and local writes. A network step (fetch, pull, push) gets `NETWORK_MS`. */
const LOCAL_MS = 2 * 60_000;

const NETWORK_MS = 10 * 60_000;

/** The largest file side the panel shows in a diff. */
const MAX_SIDE_BYTES = 2 * 1024 * 1024;

/** How many commits Graph reads at a time - one page; "Load more commits" reads the next. */
export const COMMIT_LIMIT = 50;

/** The most commits read to mark which ones are not pulled or not pushed yet. */
const SYNC_LIMIT = 1000;

/** A failed git call: its own words, first. */
export class GitError extends Error { }

/**
 * Runs git in `cwd`. Git never waits for typed input: no password prompt
 * (`GIT_TERMINAL_PROMPT=0`) and a no-op editor for steps that would open
 * one. `GIT_OPTIONAL_LOCKS=0` keeps a status from taking the index lock
 * while the agent or the person runs git too. `input`: text written to
 * git's stdin (utf8), for a step that reads it.
 */
export function git(cwd: string, args: string[], options: { timeout?: number; raw?: false; input?: string }): Promise<string>;
export function git(cwd: string, args: string[], options: { timeout?: number; raw: true; input?: string }): Promise<Buffer>;
export function git(cwd: string, args: string[], options: { timeout?: number; raw?: boolean; input?: string } = {}): Promise<string | Buffer> {

    return new Promise((resolve, reject) => {

        const child = execFile("git", args, {
            cwd,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true", GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat" },
            windowsHide: true,
            maxBuffer: MAX_BUFFER,
            timeout: options.timeout ?? LOCAL_MS,
            encoding: options.raw ? "buffer" : "utf8"
        }, (error, stdout, stderr) => {

            if (error) {

                // Git puts part of a failure on each stream: a pull that stops
                // on a conflict writes the fetch lines to stderr and the
                // "CONFLICT" lines to stdout. Both are kept, stderr first.
                const said = [stderr, stdout].map(one => String(one ?? "").trim()).filter(Boolean).join("\n");

                reject(new GitError(said || error.message));

                return;
            }

            resolve(stdout);
        });

        if (options.input !== undefined) {

            // Git may stop before it reads it all: its own error says why, not the broken pipe.
            child.stdin?.on("error", () => undefined);
            child.stdin?.end(options.input, "utf8");
        }
    });
}

/** Git's own text, for the panel - a few lines at most. */
function shortText(text: string): string {

    const lines = text.split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean);

    return lines.slice(0, 12).join("\n");
}

// -------------------------------------------------------------------
// Which repositories
// -------------------------------------------------------------------

/** The repository a folder is inside, or nothing. */
async function topOf(folder: string): Promise<string | undefined> {

    try {

        return path.resolve((await git(folder, ["rev-parse", "--show-toplevel"], {})).trim());

    } catch {

        return undefined;
    }
}

function sameKey(folder: string): string {

    const resolved = path.resolve(folder);

    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * The repositories a chat's folders give, in the folders' order: the one a
 * folder is inside, or - for a folder that is in none - the ones directly
 * inside it, A to Z. Each repository once.
 */
export async function findRepos(folders: readonly string[]): Promise<GitRepo[]> {

    const found: GitRepo[] = [];
    const seen = new Set<string>();

    const add = (root: string): void => {

        const key = sameKey(root);

        if (seen.has(key))
            return;

        seen.add(key);
        found.push({ root, name: path.basename(root) || root });
    };

    for (const folder of folders) {

        const top = await topOf(folder);

        if (top) {

            add(top);

            continue;
        }

        let entries: fs.Dirent[];

        try {

            entries = await fs.promises.readdir(folder, { withFileTypes: true });

        } catch {

            continue;
        }

        const inside = entries
            .filter(entry => entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, ".git")))
            .map(entry => path.join(folder, entry.name))
            .sort((a, b) => a.localeCompare(b));

        for (const child of inside) {

            const childTop = await topOf(child);

            if (childTop)
                add(childTop);
        }
    }

    return found;
}

/** The URLs of a repository's remotes - for the connectors (connectors/remotes.ts). None when git cannot say. */
export async function repoRemoteUrls(repo: GitRepo): Promise<string[]> {

    try {

        const text = await git(repo.root, ["config", "--get-regexp", "^remote\\..*\\.url$"], {});

        return text.split(/\r?\n/).map(line => line.trim().split(/\s+/)[1]).filter((url): url is string => !!url);

    } catch {

        return [];
    }
}

/** The repository the page named, if the chat's folders give it. */
export function repoOf(repos: readonly GitRepo[], root: unknown): GitRepo | undefined {

    if (typeof root !== "string" || !path.isAbsolute(root))
        return undefined;

    const key = sameKey(root);

    return repos.find(repo => sameKey(repo.root) === key);
}

// -------------------------------------------------------------------
// Status
// -------------------------------------------------------------------

/** The first `count` space-separated fields of a line, and the rest - a path may hold spaces. */
function fields(line: string, count: number): { parts: string[]; rest: string } {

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
async function operationOf(root: string): Promise<GitOperation | undefined> {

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

const UNIT = "\x1f";
const RECORD = "\x1e";

function records(text: string): string[][] {

    return text.split(RECORD).map(one => one.replace(/^\r?\n/, "")).filter(Boolean).map(one => one.split(UNIT));
}

/**
 * How far a local branch is from its upstream, from git's
 * `%(upstream:track,nobracket)`: "ahead 1, behind 2", "ahead 1",
 * "behind 2", "gone" or "". A count of 0 is left out.
 */
function trackOf(text: string | undefined): { ahead?: number; behind?: number } {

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

/** A local or remote branch, as Graph needs it to pick Auto's branches. */
interface BranchRef {

    /** Full name: "refs/heads/main", "refs/remotes/origin/main", "refs/remotes/origin/HEAD". */
    full: string;

    /** Its upstream's full name. Empty: none. It may be gone. */
    upstream: string;

    /** What a symbolic ref like origin/HEAD points at, full name. Empty: not one. */
    symref: string;

    /** The branch checked out. */
    current: boolean;
}

async function branchRefs(root: string): Promise<BranchRef[]> {

    const text = await git(root, ["for-each-ref", `--format=%(refname)${UNIT}%(upstream)${UNIT}%(symref)${UNIT}%(HEAD)${RECORD}`, "refs/heads", "refs/remotes"], {});

    return records(text).map(([full, upstream, symref, head]) => ({ full, upstream: upstream ?? "", symref: symref ?? "", current: head === "*" }));
}

/**
 * The base branch other branches start from: the branch a remote's HEAD
 * points at (origin's first), else a local "main", else "master". Its
 * short local name, and the refs that stand for it - the local branch
 * and its remote copy, those that exist.
 */
function baseOf(refs: readonly BranchRef[]): { name: string; revs: string[] } | undefined {

    const have = new Set(refs.map(one => one.full));

    const remoteHeads = refs
        .filter(one => one.symref && one.full.startsWith("refs/remotes/") && one.full.endsWith("/HEAD"))
        .sort((a, b) => Number(b.full === "refs/remotes/origin/HEAD") - Number(a.full === "refs/remotes/origin/HEAD"));

    for (const one of remoteHeads) {

        // "refs/remotes/origin/" - the remote's own branches start with it.
        const prefix = one.full.slice(0, -"HEAD".length);

        if (!one.symref.startsWith(prefix))
            continue;

        const name = one.symref.slice(prefix.length);
        const revs = [`refs/heads/${name}`, one.symref].filter(rev => have.has(rev));

        if (revs.length)
            return { name, revs };
    }

    for (const name of ["main", "master"]) {

        const local = refs.find(one => one.full === `refs/heads/${name}`);

        if (local)
            return { name, revs: [local.full, ...(have.has(local.upstream) ? [local.upstream] : [])] };
    }

    return undefined;
}

/** `name` is a ref or id that gives a commit. */
async function isCommit(root: string, name: string): Promise<boolean> {

    try {

        await git(root, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`], {});

        return true;

    } catch {

        return false;
    }
}

/** The refs of a Pick that exist, a few at a time. The commit checked out when none do. */
async function pickedRevs(root: string, names: readonly string[]): Promise<string[]> {

    const wanted = [...new Set(names.map(one => checkName(one, "branch or tag name")))];
    const found: string[] = [];

    for (let at = 0; at < wanted.length; at += 8) {

        const batch = wanted.slice(at, at + 8);
        const there = await Promise.all(batch.map(name => isCommit(root, name)));

        found.push(...batch.filter((_name, index) => there[index]));
    }

    return found.length ? found : ["HEAD"];
}

/** The ids in a range, as `git rev-list` gives them - at most `SYNC_LIMIT`. None when git cannot say. */
async function idsIn(root: string, range: string): Promise<Set<string>> {

    try {

        const text = await git(root, ["rev-list", "-n", String(SYNC_LIMIT), range, "--"], {});

        return new Set(text.split(/\r?\n/).map(line => line.trim()).filter(Boolean));

    } catch {

        return new Set();
    }
}

/** Whether a value the page sent says which branches Graph shows - see `GitGraphRefs`. Each picked name is checked as the commits are read. */
export function isGraphRefs(value: unknown): value is GitGraphRefs {

    if (typeof value !== "object" || value === null)
        return false;

    const { kind, refs } = value as { kind?: unknown; refs?: unknown };

    if (kind === "auto" || kind === "all")
        return true;

    return kind === "pick" && Array.isArray(refs) && refs.length <= 200 && refs.every(one => typeof one === "string");
}

/**
 * Graph's commits, newest first in git's date order (a commit always
 * comes before its parents), one page at a time:
 * - Auto: the commit checked out, its upstream, and the base branch with
 *   its remote copy. Only the first two when this branch is the base.
 * - All: every branch, remote branch and tag, and the commit checked out.
 * - Pick: the refs named that exist; the commit checked out when none do.
 * When the branch has an upstream, a commit only on the upstream is
 * "in" and one only on the branch is "out". A repository with no commit
 * has none.
 */
export async function commitList(repo: GitRepo, options: { refs?: GitGraphRefs; skip?: number; limit?: number; line?: boolean } = {}): Promise<GitCommitPage> {

    const root = repo.root;

    if (!await hasHead(root))
        return { commits: [], more: false };

    const refs = options.refs ?? { kind: "auto" };
    const skip = options.skip ?? 0;
    const limit = options.limit ?? COMMIT_LIMIT;

    const branches = await branchRefs(root);
    const have = new Set(branches.map(one => one.full));
    const current = branches.find(one => one.current);
    const upstream = current && have.has(current.upstream) ? current.upstream : undefined;
    const base = baseOf(branches);

    let revs: string[];

    // The branch's own line, for "Undo commits till": the commit checked out and its first parents only.
    if (options.line)
        revs = ["--first-parent", "HEAD"];

    else if (refs.kind === "all")
        revs = ["--branches", "--remotes", "--tags", "HEAD"];

    else if (refs.kind === "pick")
        revs = await pickedRevs(root, refs.refs);

    else {

        const onBase = current !== undefined && base !== undefined && current.full === `refs/heads/${base.name}`;

        revs = ["HEAD", ...(upstream ? [upstream] : []), ...(base && !onBase ? base.revs : [])];
    }

    // One more than a page: when it comes, more wait.
    const text = await git(root, [
        "log", "--date-order", "--decorate=full", `-n${limit + 1}`, `--skip=${skip}`,
        `--format=%H${UNIT}%h${UNIT}%an${UNIT}%at${UNIT}%s${UNIT}%P${UNIT}%D${RECORD}`,
        ...revs, "--"
    ], {});

    const [incoming, outgoing] = upstream
        ? await Promise.all([idsIn(root, `HEAD..${upstream}`), idsIn(root, `${upstream}..HEAD`)])
        : [new Set<string>(), new Set<string>()];

    const read = records(text);

    const commits = read.slice(0, limit).map(([hash, short, author, at, subject, parents, decorations]): GitCommit => ({
        hash,
        short,
        author,
        at: Number(at) * 1000,
        subject,
        parents: (parents ?? "").split(" ").filter(Boolean),
        ...(decorations ? { refs: decorations } : {}),
        ...(incoming.has(hash) ? { sync: "in" as const } : outgoing.has(hash) ? { sync: "out" as const } : {})
    }));

    return { commits, more: read.length > limit, ...(base ? { base: base.name } : {}) };
}

/** A commit's first parent, or nothing for a root commit. */
async function parentOf(root: string, hash: string): Promise<string | undefined> {

    const line = (await git(root, ["rev-list", "--parents", "-n", "1", hash], {})).trim().split(/\s+/);

    return line[1];
}

/**
 * `git diff-tree -z --numstat` read into the lines each file gained and
 * lost, by its path (the new path of a renamed file). A binary file shows
 * "-": it gets no numbers.
 */
function lineCounts(text: string): Map<string, { added?: number; removed?: number }> {

    const parts = text.split("\0");
    const counts = new Map<string, { added?: number; removed?: number }>();

    let index = 0;

    while (index < parts.length) {

        const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(parts[index++]);

        if (!match)
            continue;

        let file = match[3];

        // A rename or a copy: the path is empty here, then come the old path and the new one.
        if (!file) {

            index++;
            file = parts[index++] ?? "";
        }

        counts.set(file, match[1] === "-" || match[2] === "-" ? {} : { added: Number(match[1]), removed: Number(match[2]) });
    }

    return counts;
}

/** What one commit changed, against its first parent, with the lines each file gained and lost, and the commit's whole message. */
export async function commitFiles(repo: GitRepo, hash: string): Promise<GitCommitDetails> {

    const id = checkHash(hash);
    const parent = await parentOf(repo.root, id);
    const sides = parent ? ["-M", parent, id] : ["--root", id];

    const [text, numbers, message] = await Promise.all([
        git(repo.root, ["diff-tree", "-r", "-z", "--name-status", ...sides], {}),
        git(repo.root, ["diff-tree", "-r", "-z", "--numstat", "--no-commit-id", ...sides], {}),
        git(repo.root, ["log", "-1", "--format=%B", id, "--"], {})
    ]);

    const counts = lineCounts(numbers);
    const parts = text.split("\0");
    const files: GitCommitFile[] = [];

    // With --root the commit's own id comes first.
    let index = parts[0] && /^[0-9a-f]{7,64}$/.test(parts[0]) ? 1 : 0;

    while (index < parts.length) {

        const status = parts[index++];

        if (!status)
            continue;

        if (status.startsWith("R") || status.startsWith("C")) {

            const from = parts[index++];
            const to = parts[index++];

            files.push({ path: to, from, status: status[0] });

        } else
            files.push({ path: parts[index++], status: status[0] });
    }

    return { files: files.map(file => ({ ...file, ...counts.get(file.path) })), message: message.trimEnd() };
}

// -------------------------------------------------------------------
// Diffs
// -------------------------------------------------------------------

/** One side of a diff from git: `rev:path`, or `:path` for the staged copy. Nothing when it is not there. */
async function sideAt(root: string, spec: string): Promise<Buffer | undefined> {

    try {

        return await git(root, ["cat-file", "blob", spec], { raw: true });

    } catch {

        return undefined;
    }
}

function fileOnDisk(absolute: string): Buffer | undefined {

    try {

        return fs.statSync(absolute).isFile() ? fs.readFileSync(absolute) : undefined;

    } catch {

        return undefined;
    }
}

const isBinary = (bytes: Buffer | undefined): boolean => bytes !== undefined && bytes.subarray(0, 8192).includes(0);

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
async function indexEntry(root: string, file: string): Promise<string | undefined> {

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

// -------------------------------------------------------------------
// Checks on what the page sends
// -------------------------------------------------------------------

/** A path the page sent: relative to the repository, inside it, with forward slashes. Throws when it is not. */
export function checkPath(root: string, value: unknown): string {

    if (typeof value !== "string" || !value || /[\0\r\n]/.test(value))
        throw new GitError("Not a file path.");

    if (path.isAbsolute(value) || /^[A-Za-z]:/.test(value))
        throw new GitError("A file path must be relative to its repository.");

    const absolute = path.resolve(root, value);
    const relative = path.relative(root, absolute);

    if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
        throw new GitError("Only files inside the repository.");

    return relative.split(path.sep).join("/");
}

function checkPaths(root: string, value: unknown): string[] {

    if (!Array.isArray(value) || !value.length || value.length > 5000)
        throw new GitError("Send the files to act on.");

    return value.map(one => checkPath(root, one));
}

/**
 * A branch, tag, remote or other ref name: never an option, no spaces, and
 * none of what git refuses in a ref (`..`, `~^:?*[\`, a trailing `.lock`).
 */
export function checkName(value: unknown, what = "name"): string {

    if (typeof value !== "string" || !value.trim())
        throw new GitError(`Type a ${what}.`);

    const name = value.trim();

    if (name.startsWith("-") || /[\s\0-\x1f\x7f~^:?*[\\]/.test(name) || name.includes("..") || name.includes("@{")
        || name.endsWith(".lock") || name.endsWith("/") || name.endsWith(".") || name.startsWith("/") || name.includes("//"))
        throw new GitError(`'${name}' is not a ${what} git takes.`);

    return name;
}

function checkHash(value: unknown): string {

    if (typeof value !== "string" || !/^[0-9a-f]{4,64}$/i.test(value))
        throw new GitError("Not a commit id.");

    return value;
}

function checkIndex(value: unknown): string {

    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000)
        throw new GitError("Not a stash.");

    return `stash@{${value}}`;
}

function checkMessage(value: unknown, required: boolean): string {

    const text = typeof value === "string" ? value.trim() : "";

    if (required && !text)
        throw new GitError("Type a commit message first.");

    if (text.length > 100_000 || text.includes("\0"))
        throw new GitError("That message is too long.");

    return text;
}

/** A remote's address: one line, never an option. */
function checkUrl(value: unknown): string {

    if (typeof value !== "string" || !value.trim() || value.trim().startsWith("-") || /[\s\0]/.test(value.trim()))
        throw new GitError("Type the remote's address.");

    return value.trim();
}

/** Lines picked in a diff: see `isPickedLines`. */
function checkPicked(value: unknown): PickedLines {

    if (!isPickedLines(value))
        throw new GitError("Pick the lines to change.");

    return { removed: value.removed, added: value.added };
}

/** The fingerprint of the diff the page drew - see `diffStamp`. */
function checkStamp(value: unknown): string {

    if (typeof value !== "string" || !value || value.length > 40)
        throw new GitError("The page sent no fingerprint of the diff. Look at it again.");

    return value;
}

/** A yes or no the page may leave out: false when it does. */
function checkFlag(value: unknown, name: string): boolean {

    if (value !== undefined && typeof value !== "boolean")
        throw new GitError(`${name} must be true or false.`);

    return value === true;
}

/** One pick per conflict of a file: a side, both, or null to keep its marks. */
function checkPicks(value: unknown): (ConflictPick | null)[] {

    const allowed: readonly unknown[] = ["current", "incoming", "both", null];

    if (!Array.isArray(value) || value.length > 1000 || !value.every(one => allowed.includes(one)))
        throw new GitError("Say which side each conflict takes.");

    return value as (ConflictPick | null)[];
}

// -------------------------------------------------------------------
// Actions
// -------------------------------------------------------------------

/** What the server lends an action: where a discarded file goes instead of being deleted. */
export interface ActionDeps {

    trash(absolute: string): Promise<void>;
}

/** The repository has a commit yet. */
async function hasHead(root: string): Promise<boolean> {

    try {

        await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], {});

        return true;

    } catch {

        return false;
    }
}

/** The remote a branch with no upstream is pushed to: origin, else the only one. */
async function pushRemote(root: string): Promise<string> {

    const names = (await git(root, ["remote"], {})).split(/\r?\n/).map(one => one.trim()).filter(Boolean);

    if (!names.length)
        throw new GitError("This repository has no remote to push to. Add one first (the panel's menu, Remotes).");

    return names.includes("origin") ? "origin" : names[0];
}

async function push(root: string): Promise<string> {

    const status = parseStatus(await git(root, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=no"], {}));

    if (!status.branch)
        throw new GitError("Not on a branch - switch to a branch to push.");

    if (status.upstream)
        return git(root, ["push"], { timeout: NETWORK_MS });

    return git(root, ["push", "--set-upstream", await pushRemote(root), status.branch], { timeout: NETWORK_MS });
}

/** What a part action says when the file is not what the page drew. */
const CHANGED_SINCE = "The file changed after the diff was drawn. Look at it again.";

/**
 * Bytes that are not UTF-8 read as U+FFFD. Writing such a text back would
 * change those bytes in lines nobody picked, so a part action refuses it.
 */
const notUtf8 = (...texts: (string | undefined)[]): boolean => texts.some(text => text?.includes("�"));

/** `applyPicked` on a git diff; its refusal said as a `GitError`. */
function applyPart(diff: GitDiff, picked: PickedLines, way: "forward" | "back", ignoreSpace: boolean): string {

    try {

        return applyPicked(diff.before ?? "", diff.after, picked, way, { ignoreSpace });

    } catch (error) {

        throw new GitError((error as Error).message);
    }
}

/**
 * Makes `text` the file's staged copy. Written as it is, with no line-end
 * filters: it is already in the staged copy's form. The file keeps its
 * mode; one not staged yet gets a plain file's.
 */
async function writeStaged(root: string, file: string, text: string): Promise<void> {

    const entry = await indexEntry(root, file);
    const mode = entry && /^\d{6} /.test(entry) ? entry.slice(0, 6) : "100644";
    const id = (await git(root, ["hash-object", "-w", "--no-filters", "--stdin"], { input: text })).trim();

    await git(root, ["update-index", "--add", "--cacheinfo", `${mode},${id},${file}`], {});
}

/** Runs one of the panel's actions. Resolves with git's own words when it said something worth showing; throws a `GitError` when it failed. */
export async function runAction(repo: GitRepo, action: GitAction, deps: ActionDeps): Promise<string | undefined> {

    const root = repo.root;
    const run = (args: string[], timeout?: number) => git(root, args, { ...(timeout ? { timeout } : {}) });

    // A work item's worktree stays on its branch: its workspace and
    // sessions are tied to that branch.
    if (inWorktrees(root)) {

        const onBranch = async (): Promise<string> => (await run(["symbolic-ref", "--short", "-q", "HEAD"]).catch(() => "")).trim();

        if (action.kind === "switch" || action.kind === "createBranch" || action.kind === "checkoutCommit"
            || (action.kind === "renameBranch" && checkName(action.from, "branch name") === await onBranch()))
            throw new GitError("This folder is a work item's worktree, and it stays on its branch. To work on another branch, use another workspace.");
    }

    switch (action.kind) {

        case "stage":
            await run(["add", "-A", "--", ...checkPaths(root, action.paths)]);

            return undefined;

        case "stageAll":
            await run(["add", "-A"]);

            return undefined;

        case "unstage": {

            const paths = checkPaths(root, action.paths);

            await run(await hasHead(root) ? ["restore", "--staged", "--", ...paths] : ["rm", "--cached", "-r", "-q", "--", ...paths]);

            return undefined;
        }

        case "unstageAll":
            await run(await hasHead(root) ? ["reset", "-q"] : ["rm", "--cached", "-r", "-q", "--", "."]);

            return undefined;

        case "discard":
        case "discardAll": {

            const status = parseStatus(await run(["status", "--porcelain=v2", "-z", "--untracked-files=all"]));
            const asked = action.kind === "discard" ? new Set(checkPaths(root, action.paths)) : undefined;
            const picked = status.files.filter(file => !file.conflict && (!asked || asked.has(file.path)));

            const untracked = picked.filter(file => file.index === "?");

            // A staged new file has nothing to go back to on disk but the
            // staged copy - restoring the working copy from it.
            const tracked = picked.filter(file => file.index !== "?" && file.work !== ".");

            if (tracked.length)
                await run(["restore", "--worktree", "--", ...tracked.map(file => file.path)]);

            // Never deleted: moved to the trash, as Undo does.
            for (const file of untracked)
                await deps.trash(path.join(root, file.path));

            return undefined;
        }

        case "commit": {

            const message = checkMessage(action.message, !action.amend);

            if (action.then !== undefined && action.then !== "push" && action.then !== "sync")
                throw new GitError("After a commit the panel can only push or sync.");

            if (action.all)
                await run(["add", "-A"]);

            const args = ["commit"];

            if (action.amend)
                args.push("--amend");

            if (message)
                args.push("-m", message);
            else
                args.push("--no-edit");

            const committed = await run(args);

            if (!action.then)
                return shortText(committed);

            // The commit is made by now. A failed pull or push says so, so
            // the person does not think the commit failed and make it again.
            try {

                const pulled = action.then === "sync" ? await run(["pull", "--no-edit"], NETWORK_MS) : "";
                const pushed = await push(root);

                return shortText(`${committed}\n${pulled}\n${pushed}`);

            } catch (error) {

                throw new GitError(`The commit is made, but the ${action.then} after it failed. ${(error as Error).message}`);
            }
        }

        case "ignore": {

            const paths = checkPaths(root, action.paths);
            const file = path.join(root, ".gitignore");

            let text = "";

            try {

                text = await fs.promises.readFile(file, "utf8");

            } catch {

                // No .gitignore yet: it is made.
            }

            const eol = text.includes("\r\n") ? "\r\n" : "\n";
            const have = new Set(text.split(/\r?\n/).map(line => line.trimEnd()));
            const lines: string[] = [];

            for (const one of paths) {

                // A line starting with # is a comment and one starting with
                // ! takes a file back in: a backslash keeps it a plain path.
                const line = /^[#!]/.test(one) ? `\\${one}` : one;

                if (have.has(line))
                    continue;

                have.add(line);
                lines.push(line);
            }

            if (lines.length)
                await fs.promises.appendFile(file, `${text && !text.endsWith("\n") ? eol : ""}${lines.join(eol)}${eol}`);

            return undefined;
        }

        case "undoCommit": {

            if (!await hasHead(root))
                throw new GitError("There is no commit to undo.");

            let hasParent = true;

            try {

                await run(["rev-parse", "--verify", "--quiet", "HEAD~1"]);

            } catch {

                hasParent = false;
            }

            // The first commit has no parent to go back to: the branch is
            // emptied, and its files stay staged.
            await run(hasParent ? ["reset", "--soft", "HEAD~1"] : ["update-ref", "-d", "HEAD"]);

            return undefined;
        }

        case "undoTo": {

            const id = checkHash(action.hash);

            // Only a commit the branch holds: one git would not find going back from HEAD is refused.
            try {

                await run(["merge-base", "--is-ancestor", id, "HEAD"]);

            } catch {

                throw new GitError("That commit is not on the branch checked out, so it cannot be undone from here.");
            }

            let parent: string | undefined;

            try {

                parent = (await run(["rev-parse", "--verify", "--quiet", `${id}^`])).trim();

            } catch {

                parent = undefined;
            }

            // Undoing till the first commit empties the branch: every file stays staged.
            await run(parent ? ["reset", "--soft", parent] : ["update-ref", "-d", "HEAD"]);

            return undefined;
        }

        case "fetch":
            return shortText(await run(["fetch", "--all", "--prune"], NETWORK_MS)) || undefined;

        case "pull":
            return shortText(await run(action.rebase ? ["pull", "--rebase"] : ["pull", "--no-edit"], NETWORK_MS));

        case "push":
            return shortText(await push(root)) || undefined;

        case "sync": {

            const pulled = await run(["pull", "--no-edit"], NETWORK_MS);
            const pushed = await push(root);

            return shortText(`${pulled}\n${pushed}`) || undefined;
        }

        case "pushTags":
            return shortText(await run(["push", "--tags"], NETWORK_MS)) || undefined;

        case "switch": {

            const name = checkName(action.branch, "branch name");

            if (!action.remote) {

                await run(["switch", name]);

                return undefined;
            }

            // A remote branch: its local branch when there is one, else a
            // new one that tracks it.
            const local = name.slice(name.indexOf("/") + 1);

            let exists = true;

            try {

                await run(["rev-parse", "--verify", "--quiet", `refs/heads/${local}`]);

            } catch {

                exists = false;
            }

            await run(exists ? ["switch", local] : ["switch", "--track", name]);

            return undefined;
        }

        case "createBranch": {

            const name = checkName(action.name, "branch name");

            await run(["check-ref-format", "--branch", name]);

            await run(action.from ? ["switch", "-c", name, checkName(action.from, "branch name")] : ["switch", "-c", name]);

            return undefined;
        }

        case "renameBranch": {

            const from = checkName(action.from, "branch name");
            const to = checkName(action.to, "branch name");

            await run(["check-ref-format", "--branch", to]);
            await run(["branch", "-m", from, to]);

            return undefined;
        }

        case "deleteBranch": {

            const name = checkName(action.name, "branch name");

            await run(["branch", action.force ? "-D" : "-d", name]);

            return undefined;
        }

        case "merge":
            return shortText(await run(["merge", "--no-edit", checkName(action.branch, "branch name")]));

        case "rebase":
            return shortText(await run(["rebase", checkName(action.branch, "branch name")]));

        case "continue":
        case "abort": {

            const operation = await operationOf(root);

            if (!operation)
                throw new GitError("Nothing to continue or abort - no merge, rebase, cherry-pick or revert is in progress.");

            const step = action.kind === "continue" ? "--continue" : "--abort";

            // A merge has no --continue before git 2.12; a commit with the
            // prepared message is the same.
            const args = operation === "merge" && action.kind === "continue"
                ? ["-c", "core.editor=true", "commit", "--no-edit"]
                : ["-c", "core.editor=true", operation, step];

            return shortText(await run(args)) || undefined;
        }

        case "stash": {

            const message = typeof action.message === "string" ? action.message.trim() : "";

            if (message.length > 1000 || /[\0\r\n]/.test(message))
                throw new GitError("A stash message is one line.");

            return shortText(await run(["stash", "push", "--include-untracked", ...(message ? ["-m", message] : [])]));
        }

        case "stashApply":
            return shortText(await run(["stash", "apply", checkIndex(action.index)]));

        case "stashPop":
            return shortText(await run(["stash", "pop", checkIndex(action.index)]));

        case "stashDrop":
            await run(["stash", "drop", checkIndex(action.index)]);

            return undefined;

        case "createTag": {

            const name = checkName(action.name, "tag name");

            // A commit id: the tag goes there. None: on the commit checked out.
            const at = action.at !== undefined ? [checkHash(action.at)] : [];

            await run(["check-ref-format", `refs/tags/${name}`]);

            const message = typeof action.message === "string" ? action.message.trim() : "";

            if (message.length > 100_000 || message.includes("\0"))
                throw new GitError("That message is too long.");

            await run(message ? ["tag", "-a", name, "-m", message, ...at] : ["tag", name, ...at]);

            return undefined;
        }

        case "deleteTag":
            await run(["tag", "-d", checkName(action.name, "tag name")]);

            return undefined;

        case "addRemote":
            await run(["remote", "add", checkName(action.name, "remote name"), checkUrl(action.url)]);

            return undefined;

        case "removeRemote":
            await run(["remote", "remove", checkName(action.name, "remote name")]);

            return undefined;

        case "revert":
            return shortText(await run(["revert", "--no-edit", checkHash(action.hash)]));

        case "cherryPick":
            return shortText(await run(["cherry-pick", checkHash(action.hash)]));

        case "checkoutCommit":
            await run(["switch", "--detach", checkHash(action.hash)]);

            return undefined;

        case "takeOurs":
        case "takeTheirs": {

            const paths = checkPaths(root, action.paths);

            await run(["checkout", action.kind === "takeOurs" ? "--ours" : "--theirs", "--", ...paths]);
            await run(["add", "--", ...paths]);

            return undefined;
        }

        case "resolve":
            await run(["add", "--", ...checkPaths(root, action.paths)]);

            return undefined;

        case "stagePart":
        case "unstagePart":
        case "revertPart": {

            const file = checkPath(root, action.path);
            const picked = checkPicked(action.picked);
            const ignoreSpace = checkFlag(action.ignoreSpace, "ignoreSpace");
            const stamp = checkStamp(action.stamp);

            // Stage and Revert work on the Changes diff, Unstage on the Staged diff.
            const diff = await fileDiff(repo, { side: action.kind === "unstagePart" ? "staged" : "changes", path: file });

            if (diff.binary || diff.tooLarge)
                throw new GitError("Not a text file.");

            if (diffStamp(diff.before, diff.after) !== stamp)
                throw new GitError(CHANGED_SINCE);

            if (notUtf8(diff.before, diff.after))
                throw new GitError("This file is not UTF-8 text, so only the whole file can be staged, unstaged or reverted.");

            // Stage makes the picked changes in the staged copy; Unstage and Revert undo them in the newer side.
            const text = applyPart(diff, picked, action.kind === "stagePart" ? "forward" : "back", ignoreSpace);

            if (action.kind === "revertPart") {

                const absolute = path.join(root, file);

                await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
                await fs.promises.writeFile(absolute, text, "utf8");

            } else if (action.kind === "unstagePart" && diff.before === undefined && text === "") {

                // Nothing left of a file the last commit does not have: it leaves the staged list.
                await run(["update-index", "--force-remove", "--", file]);

            } else
                await writeStaged(root, file, text);

            return undefined;
        }

        case "resolveConflicts": {

            const file = checkPath(root, action.path);
            const picks = checkPicks(action.picks);
            const stage = checkFlag(action.stage, "stage");
            const stamp = checkStamp(action.stamp);
            const absolute = path.join(root, file);
            const bytes = fileOnDisk(absolute);

            if (bytes === undefined)
                throw new GitError("That file is not on disk.");

            if (isBinary(bytes))
                throw new GitError("Not a text file.");

            const text = bytes.toString("utf8");

            if (diffStamp(undefined, text) !== stamp)
                throw new GitError(CHANGED_SINCE);

            if (notUtf8(text))
                throw new GitError("This file is not UTF-8 text, so its conflicts cannot be settled here.");

            const conflicts = parseConflicts(text);

            if (!conflicts)
                throw new GitError("This file has no conflict marks.");

            if (picks.length !== conflicts.count)
                throw new GitError(`This file has ${conflicts.count === 1 ? "1 conflict" : `${conflicts.count} conflicts`}: send one pick for each.`);

            if (stage && picks.some(pick => pick === null))
                throw new GitError("Pick a side for every conflict first.");

            await fs.promises.writeFile(absolute, resolveConflicts(conflicts, picks), "utf8");

            // Complete merge: the settled file is staged, which tells git it is resolved.
            if (stage)
                await run(["--literal-pathspecs", "add", "--", file]);

            return undefined;
        }
    }
}

/** Whether a value the page sent is an action this file knows - its fields are checked as it runs. */
export function isGitAction(value: unknown): value is GitAction {

    const kinds: readonly GitAction["kind"][] = [
        "stage", "stageAll", "unstage", "unstageAll", "discard", "discardAll", "commit", "ignore", "undoCommit",
        "fetch", "pull", "push", "sync", "pushTags", "switch", "createBranch", "renameBranch", "deleteBranch",
        "merge", "rebase", "continue", "abort", "stash", "stashApply", "stashPop", "stashDrop", "createTag",
        "deleteTag", "addRemote", "removeRemote", "revert", "cherryPick", "checkoutCommit", "takeOurs",
        "takeTheirs", "resolve", "undoTo", "stagePart", "unstagePart", "revertPart", "resolveConflicts"
    ];

    return typeof value === "object" && value !== null && (kinds as readonly unknown[]).includes((value as { kind?: unknown }).kind);
}

/** Changes under these parts of `.git` never change what the panel shows. */
const QUIET = /[\\/]\.git[\\/](objects|logs|lfs|hooks)([\\/]|$)|\.lock$/;

/**
 * Watches repositories while a tab's git panel is open: any change in one
 * calls `changed(root)` once things are quiet for a moment. Changes deep in
 * `.git` (objects, logs) and lock files are left out.
 */
export class RepoWatch {

    private readonly watchers = new Map<string, { watcher: fs.FSWatcher; timer?: ReturnType<typeof setTimeout> }>();

    constructor(private readonly changed: (root: string) => void, private readonly quietMs = 400) { }

    /** Watches exactly these repositories from now on. */
    set(roots: readonly string[]): void {

        const wanted = new Map(roots.map(root => [sameKey(root), root]));

        for (const [key, one] of [...this.watchers])
            if (!wanted.has(key)) {

                clearTimeout(one.timer);
                one.watcher.close();
                this.watchers.delete(key);
            }

        for (const [key, root] of wanted) {

            if (this.watchers.has(key))
                continue;

            let watcher: fs.FSWatcher;

            try {

                watcher = fs.watch(root, { recursive: true });

            } catch {

                // Not watchable here - the Refresh button still works.
                continue;
            }

            const entry: { watcher: fs.FSWatcher; timer?: ReturnType<typeof setTimeout> } = { watcher };

            watcher.on("change", (_event, file) => {

                if (typeof file === "string" && QUIET.test(path.join(root, file)))
                    return;

                clearTimeout(entry.timer);
                entry.timer = setTimeout(() => this.changed(root), this.quietMs);
            });

            // A folder removed under the watch: it stops quietly.
            watcher.on("error", () => undefined);

            this.watchers.set(key, entry);
        }
    }

    close(): void {

        this.set([]);
    }
}
