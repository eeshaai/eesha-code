import type {
    GitGroup, GitPanelBranch, GitPanelCommit, GitPanelCommitFile, GitPanelCommitInfo, GitPanelLaneColor, GitPanelLists, GitPanelPart, GitPanelRef, GitPanelRepo,
    GitPanelRow, PathTreeNode
} from "../ui";
import { graphRows } from "./graphLanes";

/*
 * What the Git panel shows for a repository, worked out from its status.
 * No React here, so it can be tested alone. The panel itself only draws
 * what this file hands it.
 */

/** A changed file, as `git status` gives it. */
export interface GitPanelFile {

    /** Relative to the repository, with forward slashes. */
    path: string;

    /** A renamed file's old path. */
    from?: string;

    /** The staged letter, "." for none, "?" for a file git does not track. */
    index: string;

    /** The letter on disk, "." for none. */
    work: string;

    /** Both sides changed it in a merge, rebase or cherry-pick. */
    conflict?: boolean;
}

/** A merge, rebase, cherry-pick or revert that stopped part way. */
export type GitPanelOperation = "merge" | "rebase" | "cherry-pick" | "revert";

/** One repository's state, as the server sends it. */
export interface GitRepoStatus {

    /** Its folder - also its key. */
    root: string;

    name: string;

    /** The branch checked out. None: a detached commit. */
    branch?: string;

    /** The commit checked out. None: no commit yet. */
    commit?: string;

    upstream?: string;

    ahead: number;

    behind: number;

    stashes: number;

    files: GitPanelFile[];

    operation?: GitPanelOperation;
}

/** A commit, as the server sends it. */
export interface GitCommitInfo {

    hash: string;

    short: string;

    author: string;

    /** In ms. */
    at: number;

    subject: string;

    /** Its parents' full ids, first parent first. Empty: the first commit. */
    parents: readonly string[];

    /** The refs pointing at it, full names: "HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1". */
    refs?: string;

    /** "in": only on the upstream, not pulled yet. "out": only on the branch, not pushed yet. */
    sync?: "in" | "out";
}

/** A file of a commit, as the server sends it. */
export interface GitCommitFileInfo {

    path: string;

    from?: string;

    status: string;

    /** Lines added and removed. Absent for a binary file. */
    added?: number;

    removed?: number;
}

/** A repository's branches, tags and stashes, as the server sends them. */
export interface GitListsInfo {

    branches: readonly { name: string; remote: boolean; current?: boolean; at?: number; ahead?: number; behind?: number }[];

    tags: readonly string[];

    stashes: readonly { index: number; text: string; at: number }[];

    remotes: readonly { name: string; url: string }[];
}

/** The rows of each list, in path order. `isAgentFile` says which files the agent changed. */
export function groupsOf(files: readonly GitPanelFile[], isAgentFile: (path: string) => boolean = () => false): Record<GitGroup, GitPanelRow[]> {

    const groups: Record<GitGroup, GitPanelRow[]> = { conflicts: [], staged: [], changes: [] };

    const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));

    const row = (file: GitPanelFile, group: GitGroup, letter: string): GitPanelRow => {

        const { name, folder } = splitPath(file.path);

        return { file, group, letter, letterTitle: letterText(letter), name, folder, byAgent: isAgentFile(file.path) };
    };

    for (const file of sorted) {

        if (file.conflict) {

            groups.conflicts.push(row(file, "conflicts", "!"));

            continue;
        }

        if (file.index === "?") {

            groups.changes.push(row(file, "changes", "U"));

            continue;
        }

        if (file.index !== ".")
            groups.staged.push(row(file, "staged", file.index));

        if (file.work !== ".")
            groups.changes.push(row(file, "changes", file.work));
    }

    return groups;
}

const LETTER_TEXT: Record<string, string> = {
    M: "Changed",
    A: "Added",
    D: "Deleted",
    R: "Renamed",
    C: "Copied",
    T: "Type changed",
    U: "New file, not tracked by git yet",
    "!": "Conflict - both sides changed it"
};

/** What a git letter means, in words. */
export function letterText(letter: string): string {

    return LETTER_TEXT[letter] ?? letter;
}

/** A path as a row shows it: the file's name, and the folder it is in. */
export function splitPath(file: string): { name: string; folder: string } {

    const at = file.lastIndexOf("/");

    return at < 0 ? { name: file, folder: "" } : { name: file.slice(at + 1), folder: file.slice(0, at) };
}

/**
 * Items with paths as a folder tree:
 * folders first, then files, each by name. A folder that holds only one
 * folder and nothing else is shown on the same row as it ("src/core").
 */
export function pathTree<T>(items: readonly T[], pathOf: (item: T) => string): PathTreeNode<T>[] {

    interface Draft {
        folders: Map<string, Draft>;
        files: { kind: "file"; path: string; name: string; item: T }[];
        items: T[];
    }

    const top: Draft = { folders: new Map(), files: [], items: [] };

    for (const item of items) {

        const parts = pathOf(item).split("/").filter(Boolean);
        const name = parts.pop() ?? "";
        let at = top;

        for (const part of parts) {

            let next = at.folders.get(part);

            if (!next) {

                next = { folders: new Map(), files: [], items: [] };
                at.folders.set(part, next);
            }

            next.items.push(item);
            at = next;
        }

        at.files.push({ kind: "file", path: pathOf(item), name, item });
    }

    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

    const nodes = (draft: Draft, prefix: string): PathTreeNode<T>[] => {

        const folders: PathTreeNode<T>[] = [];

        for (const [part, sub] of draft.folders) {

            let name = part;
            let path = prefix + part;
            let inner = sub;

            // Only one folder inside and no files: one row for both.
            while (inner.files.length === 0 && inner.folders.size === 1) {

                const [nextPart, next] = [...inner.folders][0];

                name += `/${nextPart}`;
                path += `/${nextPart}`;
                inner = next;
            }

            folders.push({ kind: "folder", path, name, children: nodes(inner, `${path}/`), items: sub.items });
        }

        return [...folders.sort(byName), ...[...draft.files].sort(byName)];
    };

    return nodes(top, "");
}

/** The branch's name, or the short commit when none is checked out. */
export function branchLabel(status: Pick<GitRepoStatus, "branch" | "commit">): string {

    if (status.branch)
        return status.branch;

    return status.commit ? `${status.commit.slice(0, 8)} (no branch)` : "No commit yet";
}

/** Commits to pull and to push - or Publish for a branch with no upstream. */
export function syncLabel(status: Pick<GitRepoStatus, "branch" | "upstream" | "ahead" | "behind">): string {

    if (!status.branch)
        return "";

    if (!status.upstream)
        return "Publish";

    return waitingLabel(status.behind, status.ahead) || "Sync";
}

/** The hover text that goes with `syncLabel`. */
export function syncTitle(status: Pick<GitRepoStatus, "branch" | "upstream" | "ahead" | "behind">): string {

    if (!status.upstream)
        return "Push this branch and set it to track the remote branch of the same name";

    const parts = [
        status.behind ? `${status.behind} commit${status.behind === 1 ? "" : "s"} to pull` : "",
        status.ahead ? `${status.ahead} commit${status.ahead === 1 ? "" : "s"} to push` : ""
    ].filter(Boolean);

    return `Pull, then push (${status.upstream})${parts.length ? ` - ${parts.join(", ")}` : " - up to date the last time it was fetched"}`;
}

const OPERATION_TEXT: Record<GitPanelOperation, string> = {
    merge: "A merge stopped part way",
    rebase: "A rebase stopped part way",
    "cherry-pick": "A cherry-pick stopped part way",
    revert: "A revert stopped part way"
};

/** What to say about a merge or rebase that stopped. */
export function operationText(operation: GitPanelOperation): string {

    return `${OPERATION_TEXT[operation]}. Fix the conflicts, then Continue - or Abort to go back to where it started.`;
}

/** "5 min ago", "yesterday", or a date - for the commit list. */
export function shortAgo(at: number, now: number): string {

    const minutes = Math.floor((now - at) / 60_000);

    if (minutes < 1)
        return "just now";

    if (minutes < 60)
        return `${minutes} min ago`;

    const hours = Math.floor(minutes / 60);

    if (hours < 24)
        return `${hours} h ago`;

    const days = Math.floor(hours / 24);

    if (days === 1)
        return "yesterday";

    if (days < 30)
        return `${days} days ago`;

    return new Date(at).toLocaleDateString();
}

/**
 * The refs of a commit as the panel draws them, from git's full names: a
 * local branch, a remote branch or a tag, each by its short name. A bare
 * "HEAD" (no branch checked out) and a remote's HEAD ("origin/HEAD", which
 * only points at another branch) are left out.
 */
export function commitRefs(refs: string | undefined): GitPanelRef[] {

    const result: GitPanelRef[] = [];

    for (const one of (refs ?? "").split(",")) {

        const ref = one.trim().replace(/^HEAD -> /, "").replace(/^tag: /, "");

        if (ref.startsWith("refs/heads/"))
            result.push({ name: ref.slice("refs/heads/".length), kind: "branch" });
        else if (ref.startsWith("refs/remotes/") && !ref.endsWith("/HEAD"))
            result.push({ name: ref.slice("refs/remotes/".length), kind: "remote" });
        else if (ref.startsWith("refs/tags/"))
            result.push({ name: ref.slice("refs/tags/".length), kind: "tag" });
    }

    return result;
}

/** The names that give a lane its colour: the branch checked out, its upstream, and the base branch Auto took. */
export interface LaneNames {

    branch?: string;

    upstream?: string;

    /** Short local name, "main". Its remote copies ("origin/main") count too. */
    base?: string;
}

/**
 * The colour a commit gives its lane, from the refs on it: this branch,
 * its upstream, or the base branch (local or on a remote). Nothing for a
 * commit with none of them.
 */
export function laneColorOf(commits: readonly GitCommitInfo[], names: LaneNames): (hash: string) => GitPanelLaneColor | undefined {

    const colors = new Map<string, GitPanelLaneColor>();

    for (const commit of commits) {

        const refs = commitRefs(commit.refs);
        const has = (kind: GitPanelRef["kind"], test: (name: string) => boolean) => refs.some(ref => ref.kind === kind && test(ref.name));

        const color: GitPanelLaneColor | undefined =
            names.branch && has("branch", name => name === names.branch) ? "current"
            : names.upstream && has("remote", name => name === names.upstream) ? "upstream"
            : names.base && (has("branch", name => name === names.base) || has("remote", name => name.endsWith(`/${names.base}`))) ? "base"
            : undefined;

        if (color)
            colors.set(commit.hash, color);
    }

    return hash => colors.get(hash);
}

/** Graph's commits as it draws them: each with its badges, its "ago" text and its part of the branch lines. */
export function panelCommits(commits: readonly GitCommitInfo[], names: LaneNames, head: string | undefined, now: number): GitPanelCommit[] {

    const graph = graphRows(commits, laneColorOf(commits, names), head);

    return commits.map((commit, index) => ({
        hash: commit.hash,
        short: commit.short,
        author: commit.author,
        at: commit.at,
        subject: commit.subject,
        ago: shortAgo(commit.at, now),
        refs: commitRefs(commit.refs),
        graph: graph[index],
        ...(commit.sync ? { sync: commit.sync } : {})
    }));
}

/** A file of a commit as the panel draws it. */
export function panelCommitFile(file: GitCommitFileInfo): GitPanelCommitFile {

    return { ...file, ...splitPath(file.path), statusTitle: letterText(file.status) };
}

/** What the panel shows about one commit - under its row and on its hover card - from what the server read. */
export function panelCommitInfo(details: { files: readonly GitCommitFileInfo[]; message: string }): GitPanelCommitInfo {

    const files = details.files.map(panelCommitFile);

    return {
        files,
        tree: pathTree(files, file => file.path),
        message: details.message,
        added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
        removed: files.reduce((sum, file) => sum + (file.removed ?? 0), 0)
    };
}

/** "1↓ 2↑": commits to pull, then commits to push. Empty when none wait. */
export function waitingLabel(behind: number | undefined, ahead: number | undefined): string {

    return [behind ? `${behind}↓` : "", ahead ? `${ahead}↑` : ""].filter(Boolean).join(" ");
}

/**
 * The Repositories pane's lists for one repository: local branches with
 * the one checked out first, then the newest; remote branches grouped by
 * remote; tags; stashes. The branch checked out takes its counts from the
 * repository's status, which is read more often than the lists.
 */
export function panelLists(lists: GitListsInfo, status: Pick<GitRepoStatus, "ahead" | "behind">, now: number): GitPanelLists {

    const branch = (one: GitListsInfo["branches"][number]): GitPanelBranch => ({
        name: one.name,
        remote: one.remote,
        current: !!one.current,
        syncLabel: one.current ? waitingLabel(status.behind, status.ahead) : waitingLabel(one.behind, one.ahead),
        ago: one.at ? shortAgo(one.at, now) : ""
    });

    const newest = (a: GitListsInfo["branches"][number], b: GitListsInfo["branches"][number]) => (b.at ?? 0) - (a.at ?? 0);

    const local = lists.branches.filter(one => !one.remote);
    const remote = lists.branches.filter(one => one.remote);

    // A remote's branches start with its name: "origin/main". Longest
    // name first, so "origin-2" is not taken for "origin".
    const remoteNames = [...lists.remotes.map(one => one.name)].sort((a, b) => b.length - a.length);
    const groups = new Map<string, GitPanelBranch[]>();

    for (const one of [...remote].sort((a, b) => a.name.localeCompare(b.name))) {

        const owner = remoteNames.find(name => one.name.startsWith(`${name}/`)) ?? one.name.split("/")[0];

        groups.set(owner, [...groups.get(owner) ?? [], branch(one)]);
    }

    return {
        branches: [...local.filter(one => one.current), ...local.filter(one => !one.current).sort(newest)].map(branch),
        remotes: [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, branches]) => ({ name, branches })),
        tags: [...lists.tags].sort((a, b) => a.localeCompare(b)),
        stashes: lists.stashes.map(one => ({ index: one.index, text: one.text, ago: shortAgo(one.at, now) }))
    };
}

/**
 * One list's files split by who changed them: "Changed by the AI" first
 * (the files the agent changed in this chat, marked with the purple
 * sparkle), then "Changed by you" (every other file). A part with no
 * files is left out. Each part gets its own folder tree.
 */
export function partsByWho(rows: readonly GitPanelRow[]): GitPanelPart[] {

    const parts: Omit<GitPanelPart, "tree">[] = [
        { key: "ai", title: "Changed by the AI", icon: "sparkle", ai: true, filled: true, rows: rows.filter(row => row.byAgent) },
        { key: "you", title: "Changed by you", rows: rows.filter(row => !row.byAgent) }
    ];

    return parts
        .filter(part => part.rows.length)
        .map(part => ({ ...part, tree: pathTree(part.rows, row => row.file.path) }));
}

/** A repository as the panel draws it: its lists, their trees, and every label. */
export function panelRepo(repo: GitRepoStatus, isAgentFile: (path: string) => boolean): GitPanelRepo {

    const groups = groupsOf(repo.files, isAgentFile);

    // The agent changed a file here: every list is split by who changed
    // its files. It changed none: the lists stay as they are, with no
    // part headings.
    const byAgent = Object.values(groups).some(rows => rows.some(row => row.byAgent));

    return {
        root: repo.root,
        name: repo.name,
        branch: repo.branch,
        commit: repo.commit,
        upstream: repo.upstream,
        ahead: repo.ahead,
        behind: repo.behind,
        fileCount: repo.files.length,
        groups,
        trees: {
            conflicts: pathTree(groups.conflicts, row => row.file.path),
            staged: pathTree(groups.staged, row => row.file.path),
            changes: pathTree(groups.changes, row => row.file.path)
        },
        ...(byAgent
            ? { parts: { conflicts: partsByWho(groups.conflicts), staged: partsByWho(groups.staged), changes: partsByWho(groups.changes) } }
            : {}),
        branchLabel: branchLabel(repo),
        // The Repositories list says nothing for a branch that is up to date: only commits waiting, or Publish.
        syncLabel: repo.upstream && !repo.ahead && !repo.behind ? "" : syncLabel(repo),
        syncTitle: syncTitle(repo),
        operationText: repo.operation ? operationText(repo.operation) : undefined
    };
}
