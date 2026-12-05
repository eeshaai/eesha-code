import type { ConflictPick } from "../../view/diff/conflicts";
import type { PickedLines } from "../../view/diff/partApply";

/*
 * The git panel's shapes, diffs, and the Review all window.
 */

// -------------------------------------------------------------------
// The git panel
// -------------------------------------------------------------------

/** A git repository a chat's folders give. */
export interface GitRepo {

    /** Its top folder, full path. */
    root: string;

    name: string;
}

/**
 * One changed file, as `git status` says it. `index` and `work` are git's
 * own letters for the staged copy and the copy on disk: `.` unchanged,
 * `M`, `A`, `D`, `R`, `C`, `T`; `?` for both on a file git does not track.
 */
export interface GitFile {

    /** Relative to the repository, with forward slashes. */
    path: string;

    /** A renamed file's old path. */
    from?: string;

    index: string;

    work: string;

    /** Both sides changed it in a merge, rebase or cherry-pick - it waits to be resolved. */
    conflict?: true;
}

/** A merge, rebase, cherry-pick or revert that stopped part way. */
export type GitOperation = "merge" | "rebase" | "cherry-pick" | "revert";

/** One repository's state. */
export interface GitStatus extends GitRepo {

    /** The branch checked out. Absent: a detached commit. */
    branch?: string;

    /** The commit checked out. Absent: no commit yet. */
    commit?: string;

    /** The last commit's first line. */
    head?: string;

    upstream?: string;

    ahead: number;

    behind: number;

    stashes: number;

    files: GitFile[];

    /**
     * What .gitignore leaves out, relative to the repository: a folder
     * ends in "/" and stands for everything under it. Only the paths a
     * rule names - nothing inside an ignored folder is listed.
     */
    ignored?: string[];

    operation?: GitOperation;
}

export interface GitBranch {

    /** As git shows it: `main`, `origin/main`. */
    name: string;

    remote: boolean;

    commit: string;

    upstream?: string;

    current?: true;

    /** When its last commit was made, in ms - for the newest branches first. */
    at?: number;

    /** Commits on this local branch that its upstream does not have. Only a local branch with an upstream; absent when 0. */
    ahead?: number;

    /** Commits on its upstream that this local branch does not have. Absent when 0. */
    behind?: number;
}

export interface GitLists {

    branches: GitBranch[];

    tags: string[];

    /** `index` is the N in `stash@{N}`. `at` in ms. */
    stashes: { index: number; text: string; at: number }[];

    remotes: { name: string; url: string }[];
}

export interface GitCommit {

    hash: string;

    short: string;

    author: string;

    /** In ms. */
    at: number;

    subject: string;

    /** Its parents' full ids, first parent first. Empty: the first commit. */
    parents: string[];

    /**
     * The refs pointing at it, full names, as `git log --decorate=full`
     * writes them: "HEAD -> refs/heads/main, refs/remotes/origin/main,
     * tag: refs/tags/v1.4.0".
     */
    refs?: string;

    /** "in": only on the upstream, not pulled yet. "out": only on the branch, not pushed yet. */
    sync?: "in" | "out";
}

/** Which branches Graph shows. */
export type GitGraphRefs =

    /** This branch, its upstream, and the base branch (and the base's remote copy). */
    | { kind: "auto" }

    /** Every branch, remote branch and tag. */
    | { kind: "all" }

    /** Only these, by short name as git writes them: "main", "origin/main", "v1.4.0". */
    | { kind: "pick"; refs: string[] };

/** What `API.gitCommits` answers. */
export interface GitCommitPage {

    commits: GitCommit[];

    /** More commits wait after these. "Load more commits" asks again with `skip`. */
    more: boolean;

    /**
     * The base branch, short local name: "main". Auto shows it; every kind
     * names it, so its lane can take the base colour. None: no base found.
     */
    base?: string;
}

/** One file a commit changed. `status`: A, M, D, R, C or T. */
export interface GitCommitFile {

    path: string;

    from?: string;

    status: string;

    /** Lines added. Absent for a binary file. */
    added?: number;

    /** Lines removed. Absent for a binary file. */
    removed?: number;
}

/** What `API.gitCommitFiles` answers: the commit's files, and its whole message (subject and body). */
export interface GitCommitDetails {

    files: GitCommitFile[];

    message: string;
}

/** Which two sides of a file to show. See `fileDiff` in git.ts. */
/**
 * Where a turn's diff came from: the repository, the two snapshots, and the
 * file in it. The page puts it in the address, and after a reload asks the
 * chat for the same diff again.
 */
export interface DiffFrom {

    root: string;
    before: string;
    after: string;
    file: string;
}

/** Which whole text of a chat's tool call the editor opens - see `API.toolText`. */
export type ToolTextAsk =

    /** What the call returned. */
    | { part: "output" }

    /** One argument the call was given - the text a Write wrote, say. */
    | { part: "input"; arg: string }

    /** An edit: its old text against its new text, two arguments of its input. */
    | { part: "diff"; before: string; after: string };

export interface GitDiffAsk {

    side: "staged" | "changes" | "conflict" | "commit";

    path: string;

    from?: string;

    /** Only for `commit`. */
    commit?: string;
}

/** A file's two sides. `before` absent: the file is new. */
export interface GitDiff {

    before?: string;

    after: string;

    binary?: true;

    tooLarge?: true;
}

/** One button of the git panel. Every one changes the repository, so none runs while the agent works. */
export type GitAction =
    | { kind: "stage" | "unstage" | "discard" | "takeOurs" | "takeTheirs" | "resolve"; paths: string[] }
    | { kind: "stageAll" | "unstageAll" | "discardAll" | "undoCommit" | "fetch" | "push" | "sync" | "pushTags" | "continue" | "abort" }

    /** `then`: after the commit, "push" pushes as Push does, "sync" pulls then pushes as Sync does. */
    | { kind: "commit"; message: string; amend?: boolean; all?: boolean; then?: "push" | "sync" }

    /** Adds each path as its own line to the repository's top .gitignore, never twice. */
    | { kind: "ignore"; paths: string[] }

    | { kind: "pull"; rebase?: boolean }
    | { kind: "switch"; branch: string; remote?: boolean }

    /** `from`: a branch or a commit id to start from. Absent: the commit checked out. */
    | { kind: "createBranch"; name: string; from?: string }

    | { kind: "renameBranch"; from: string; to: string }
    | { kind: "deleteBranch"; name: string; force?: boolean }
    | { kind: "merge" | "rebase"; branch: string }
    | { kind: "stash"; message?: string }
    | { kind: "stashApply" | "stashPop" | "stashDrop"; index: number }

    /** `at`: a commit id - the tag goes on that commit instead of on the one checked out. */
    | { kind: "createTag"; name: string; message?: string; at?: string }

    | { kind: "deleteTag"; name: string }
    | { kind: "addRemote"; name: string; url: string }
    | { kind: "removeRemote"; name: string }
    | { kind: "revert" | "cherryPick" | "checkoutCommit"; hash: string }

    /**
     * Undo commits till this one, this one too: the branch goes back to
     * the commit before it. What those commits changed stays, staged - as
     * "Undo last commit" does. Only a commit on the branch checked out.
     */
    | { kind: "undoTo"; hash: string }

    /**
     * One block or some lines of a file's diff. `stagePart` and `revertPart`
     * work on the Changes diff (staged copy against disk); `unstagePart` on the
     * Staged diff (last commit against staged copy). `stamp` is diffStamp of
     * the two texts the page drew: the server refuses when the file changed
     * since. `ignoreSpace` as the page drew it.
     */
    | { kind: "stagePart" | "unstagePart" | "revertPart"; path: string; picked: PickedLines; ignoreSpace?: boolean; stamp: string }

    /**
     * Conflicts of one file settled: `picks[i]` for conflict i, null keeps its
     * marks. `stage`: every conflict must be picked; the file is then staged
     * (Complete merge). `stamp`: diffStamp(undefined, the file's text the page drew).
     */
    | { kind: "resolveConflicts"; path: string; picks: (ConflictPick | null)[]; stage?: boolean; stamp: string };

/** Who last changed each line of a file on disk. */
export interface GitBlame {

    /** One per line of the file: the commit's full id, or "" for a line not committed yet. */
    lines: string[];

    /** The commits named in `lines`. */
    commits: Record<string, GitBlameCommit>;
}

export interface GitBlameCommit {

    hash: string;

    short: string;

    author: string;

    /** When it was committed (author time), in ms. */
    at: number;

    subject: string;
}

/** One file in the Review all window. */
export interface ReviewFile {

    /** What the window calls it - with its folder's name first when the chat has several folders. */
    path: string;

    /** Its path in its repository, as the chat's Undo takes it. */
    file: string;

    status: "added" | "modified" | "deleted";

    /** The turn's changes in its repository - sent back with Undo. */
    changed: { root: string; before: string; after: string; files: { path: string; status: "added" | "modified" | "deleted" }[] };

    /** Before the turn. Absent: the turn added the file. */
    before?: string;

    /** Now. Empty when the file is gone. */
    after: string;

    /** Not a text file - no diff to show. */
    binary?: boolean;
}
