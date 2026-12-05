import type { GitCommit, GitCommitDetails, GitCommitFile, GitCommitPage, GitGraphRefs, GitRepo } from "../protocol";
import { git } from "../git";
import { RECORD, UNIT, records } from "./status";
import { checkHash, checkName } from "./checks";
import { hasHead } from "./actions";

/*
 * Graph: the branches it shows, its commits, and what one commit changed.
 */

/** How many commits Graph reads at a time - one page; "Load more commits" reads the next. */
export const COMMIT_LIMIT = 50;

/** The most commits read to mark which ones are not pulled or not pushed yet. */
export const SYNC_LIMIT = 1000;

/** A local or remote branch, as Graph needs it to pick Auto's branches. */
export interface BranchRef {

    /** Full name: "refs/heads/main", "refs/remotes/origin/main", "refs/remotes/origin/HEAD". */
    full: string;

    /** Its upstream's full name. Empty: none. It may be gone. */
    upstream: string;

    /** What a symbolic ref like origin/HEAD points at, full name. Empty: not one. */
    symref: string;

    /** The branch checked out. */
    current: boolean;
}

export async function branchRefs(root: string): Promise<BranchRef[]> {

    const text = await git(root, ["for-each-ref", `--format=%(refname)${UNIT}%(upstream)${UNIT}%(symref)${UNIT}%(HEAD)${RECORD}`, "refs/heads", "refs/remotes"], {});

    return records(text).map(([full, upstream, symref, head]) => ({ full, upstream: upstream ?? "", symref: symref ?? "", current: head === "*" }));
}

/**
 * The base branch other branches start from: the branch a remote's HEAD
 * points at (origin's first), else a local "main", else "master". Its
 * short local name, and the refs that stand for it - the local branch
 * and its remote copy, those that exist.
 */
export function baseOf(refs: readonly BranchRef[]): { name: string; revs: string[] } | undefined {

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
export async function isCommit(root: string, name: string): Promise<boolean> {

    try {

        await git(root, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`], {});

        return true;

    } catch {

        return false;
    }
}

/** The refs of a Pick that exist, a few at a time. The commit checked out when none do. */
export async function pickedRevs(root: string, names: readonly string[]): Promise<string[]> {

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
export async function idsIn(root: string, range: string): Promise<Set<string>> {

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
export async function parentOf(root: string, hash: string): Promise<string | undefined> {

    const line = (await git(root, ["rev-list", "--parents", "-n", "1", hash], {})).trim().split(/\s+/);

    return line[1];
}

/**
 * `git diff-tree -z --numstat` read into the lines each file gained and
 * lost, by its path (the new path of a renamed file). A binary file shows
 * "-": it gets no numbers.
 */
export function lineCounts(text: string): Map<string, { added?: number; removed?: number }> {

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
