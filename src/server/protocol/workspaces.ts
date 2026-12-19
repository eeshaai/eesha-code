import { folderKey, type ChatRow } from "./chats";

/*
 * Workspaces, their worktrees and links, and the keys and folders worked out from them.
 */

/**
 * A workspace: a named list of folders, kept by Eesha Code in its own
 * store (~/.eesha/state.json), not a file on disk. It shows in the session list even with no session in
 * it. Its runtime and model only touch a session when the session is
 * made - a session already there keeps what it has.
 */
export interface Workspace {

    /**
     * Its own key, when it is not its main folder's - see `workspaceKey`.
     * Only a second workspace on the same main folder has one: the first
     * keeps its main folder's key, so nothing kept under it moves.
     */
    id?: string;

    /** When it was made, in ms. Absent: older than any that has it. */
    created?: number;

    /** Archived by hand: out of the session list and the pickers, with its sessions. Nothing is deleted. */
    archived?: true;

    /** The name the lists show. */
    name: string;

    /**
     * Its folders, never empty. The first is the main folder: where a new
     * session in it starts, and what core is given as its "workspace".
     * The others are extra folders every new session in it may also use.
     */
    folders: string[];

    /** The runtime a new session in it starts on. Absent: the server's default runtime. */
    runtime?: string;

    /** The model it starts on. Absent: the runtime's own default. Only set with `runtime`. */
    model?: string;

    /** The effort level it starts on - one the model lists. Absent: the model's own default. Only set with `model`. */
    effort?: string;

    /** A new session in it may also use the system temp folder. */
    tempFolder?: true;

    /**
     * The one ADO work item or GitHub issue this workspace is for. The
     * `>` list offers it first, and the AI is told it.
     */
    link?: WorkspaceLink;

    /**
     * The workspace's own git worktree: its own folder and branch, in
     * the main folder's repository. While it is open, new sessions and
     * SDD work in it, and the main folder (your clone) is not touched.
     * Made only when the workspace is added - see server/worktrees.ts.
     */
    worktree?: WorkspaceWorktree;

    /** What each new worktree of this workspace gets: files copied in, and a command run first. */
    worktreeSetup?: WorktreeSetup;

    /**
     * Machines (settings.json `machines`) the Run list of its sessions
     * leaves out, by name. Absent: every machine is offered.
     */
    hiddenMachines?: string[];
}

/**
 * A workspace's git worktree - see `Workspace.worktree`. Level 1 of
 * docs/phase-2/5-worktrees.md: one per work item.
 */
export interface WorkspaceWorktree {

    /** The repository root of your clone - where the worktree was made from. */
    repo: string;

    /** The worktree's root folder, under ~/.eesha/wt. */
    path: string;

    /**
     * Where sessions start: the main folder's place in the worktree. The
     * same as `path` when the main folder is the repository root.
     */
    folder: string;

    /** Its branch. */
    branch: string;

    /** The branch came from the work item. False: Eesha Code made it. */
    linked: boolean;

    /** Where it started: the branch your clone had checked out (none when it was on no branch), and its commit then. */
    base: { branch?: string; commit: string };

    /** When it was made, in ms. */
    made: number;

    /**
     * - `open`: in use.
     * - `pr`: a pull request is open for it; still in use.
     * - `merged`: merged into the base; the folder is removed.
     * - `kept`: the folder is removed, the branch is kept.
     * - `discarded`: the folder and the branch are removed.
     * - `gone`: the folder and the branch went missing outside Eesha Code.
     */
    state: "open" | "pr" | "merged" | "kept" | "discarded" | "gone";

    /** The pull request's link, once one is open. */
    pr?: string;

    /** The commit it was merged as. */
    merged?: string;

    /** When it was merged, kept or thrown away, in ms. A thrown-away branch's last commit is kept 14 days from then. */
    ended?: number;
}

/**
 * What every new worktree of a workspace gets, right after it is made -
 * kept in Eesha Code's store, never read from the repository, because a
 * file in a repository would run code as soon as you open it. Next work
 * item copies it.
 */
export interface WorktreeSetup {

    /** Files and folders git ignores that the work needs, like `.env` - relative to the main folder, copied when they are there. */
    copy: string[];

    /** One command run in the worktree, like `npm ci`. A message sent before it ends waits for it. */
    run?: string;
}

/** The setup command of a worktree, as it runs - see `WorktreeSetup.run`. */
export interface WorktreeSetupView {

    command: string;

    state: "running" | "done" | "failed";

    /** Its last lines of output. */
    last: string;
}

/** A folder under ~/.eesha/wt, for Settings › Storage. */
export interface WorktreeFolderView {

    path: string;

    /** The workspace (or session) it belongs to. None: nothing of Eesha Code uses it any more. */
    owner?: string;

    branch?: string;

    /** Its size on disk, in bytes. `more`: it has more files than were counted. */
    bytes: number;

    more?: true;
}

/** Whether a worktree is still in use: its folder is there and new sessions start in it. */
export function worktreeOpen(worktree: WorkspaceWorktree | undefined): worktree is WorkspaceWorktree {

    return worktree !== undefined && (worktree.state === "open" || worktree.state === "pr");
}

export const WORKTREE_STATES: readonly WorkspaceWorktree["state"][] = ["open", "pr", "merged", "kept", "discarded", "gone"];

/** A saved worktree record - a workspace's or a session branch's - of the right shape. */
export function isWorktree(value: unknown): value is WorkspaceWorktree {

    if (!value || typeof value !== "object")
        return false;

    const one = value as Record<string, unknown>;
    const base = one.base && typeof one.base === "object" ? one.base as Record<string, unknown> : undefined;
    const text = (field: unknown): boolean => typeof field === "string" && field !== "";

    return text(one.repo) && text(one.path) && text(one.folder) && text(one.branch)
        && typeof one.linked === "boolean"
        && base !== undefined && text(base.commit) && (base.branch === undefined || text(base.branch))
        && typeof one.made === "number"
        && WORKTREE_STATES.includes(one.state as WorkspaceWorktree["state"])
        && (one.pr === undefined || typeof one.pr === "string")
        && (one.merged === undefined || typeof one.merged === "string")
        && (one.ended === undefined || typeof one.ended === "number");
}

/**
 * A session branch's name: the work item's number, a short name from
 * the first message, and the last 6 letters of the session id - like
 * `12345-try-cache-k3x9q2`.
 */
export function sessionBranchName(link: Pick<WorkspaceLink, "kind" | "id"> | undefined, text: string, chatId: string): string {

    const words = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const cut = words(text).slice(0, 24);
    const short = (cut.length === 24 && cut.includes("-") ? cut.slice(0, cut.lastIndexOf("-")) : cut).replace(/-+$/, "");
    const number = link ? words(link.kind === "workitem" ? link.id : link.id.split("#").pop() ?? "") : "";

    return [number, short || "session", chatId.slice(-6).toLowerCase()].filter(Boolean).join("-");
}

/**
 * The branch name a new worktree is offered, the way GitHub's and Azure
 * DevOps' "Create a branch" name one: the work item's number, then its
 * title as a short name - `12345-fix-login-token`. With no work item:
 * the workspace's name the same way. Empty when there is nothing to make
 * a name from.
 */
export function branchNameFor(link: Pick<WorkspaceLink, "kind" | "id" | "title"> | undefined, name: string): string {

    const words = (text: string): string => text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

    const short = (text: string, most: number): string => {

        const cut = words(text).slice(0, most);

        // Cut at a word's end when there is one.
        return (cut.length === most && cut.includes("-") ? cut.slice(0, cut.lastIndexOf("-")) : cut).replace(/-+$/, "");
    };

    if (!link)
        return short(name, 50);

    const number = link.kind === "workitem" ? link.id : link.id.split("#").pop() ?? "";

    return [words(number), short(link.title, 40)].filter(Boolean).join("-");
}

/** `API.worktreeOffer`'s answer. */
export type WorktreeOffer =

    /** It can: the repository, the branch your clone has checked out (none: on no branch), its commit, and how many files are not committed there. */
    | { repo: string; branch?: string; commit: string; uncommitted: number }

    /** It cannot, and why: not in git, no commit yet, or already a worktree. */
    | { none: string };

/** `API.worktreeState`'s answer: a workspace's worktree, with what is on its branch so far. */
export interface WorktreeView {

    worktree: WorkspaceWorktree;

    /** Commits on the branch since it started. */
    commits: number;

    /** Files not committed in the worktree, as `git status --short` shows them: `M src/a.ts`. */
    files: string[];

    /** Commits the base branch has that the worktree's branch does not: "master moved 3 commits". */
    behind: number;

    /** The first lines of the branch's own commits, oldest first - what "As one commit" starts its message from. */
    subjects: string[];

    /** An update from the base stopped at a conflict, and the worktree is still in that merge. */
    conflict?: true;

    /** Its setup command, while it runs or after it ended in this run of the server. */
    setup?: WorktreeSetupView;

    /** The worktree's folder is not on disk. */
    missing?: true;

    /** It is a session's own branch (level 2), not the work item's worktree. */
    session?: true;

    /** On the work item's: its sessions' open branches - Throw it away takes them too. */
    sessionBranches?: { chatId: string; title: string; branch: string }[];
}

/** A workspace's work item or issue - see `Workspace.link`. */
export interface WorkspaceLink {

    /** The connector's id. */
    connector: string;

    /** What it is: "workitem" or "issue". */
    kind: string;

    /** How it is named: the work item's number, or the issue as owner/repo#12. */
    id: string;

    /** Its title when it was picked. Not changed later. */
    title: string;

    /** Its `>` path, without the leading ">": ["ado", "workitems", "12345"]. */
    path: string[];

    /** Its page on the web. */
    url?: string;
}

/** What a linked item is called: "work item" for the kind saved as "workitem". Any other kind is its own word. */
export function linkWord(link: Pick<WorkspaceLink, "kind">): string {

    return link.kind === "workitem" ? "work item" : link.kind;
}

/** A linked item in a few letters: "ADO 12345" for a number alone, else its own id, like "octocat/hello#4". */
export function linkTag(link: Pick<WorkspaceLink, "connector" | "id">): string {

    return /^\d+$/.test(link.id) ? `${link.connector.toUpperCase()} ${link.id}` : link.id;
}

/**
 * One key for a workspace: its `id` when it has one, else its main
 * folder's (see `folderKey`). Several workspaces can share a main folder
 * - one per work item - and only the first of them has the folder's key.
 */
export function workspaceKey(workspace: Pick<Workspace, "folders" | "id">): string {

    return workspace.id ?? folderKey(workspace.folders[0] ?? "");
}

/**
 * The workspace a new session started from this folder goes in: of the
 * workspaces not archived whose main folder this is, the newest.
 * Nothing when there is none.
 */
export function newestAt<T extends Pick<Workspace, "folders" | "id" | "created" | "archived">>(workspaces: readonly T[], folder: string): T | undefined {

    const key = folderKey(folder);

    return workspaces
        .filter(one => !one.archived && folderKey(one.folders[0] ?? "") === key)
        .sort((left, right) => (right.created ?? 0) - (left.created ?? 0))[0];
}

/**
 * The key of the group a session is listed in: the workspace it was
 * started in, while that workspace is there. Empty for every other
 * session - "No workspace", whatever folders it works in. A session that
 * never recorded a workspace is in "No workspace" too, even when it sits
 * in a workspace's main folder.
 */
export function placeKey(chat: Pick<ChatRow, "workspace">): string {

    return chat.workspace ?? "";
}

/**
 * Where a workspace's work happens: the main folder's place in its open
 * worktree, else the main folder. New sessions start here, and SDD keeps
 * the workspace's specs here.
 */
export function mainFolderOf(workspace: Pick<Workspace, "folders" | "worktree">): string {

    return worktreeOpen(workspace.worktree) ? workspace.worktree.folder : workspace.folders[0] ?? "";
}

/** A workspace's folders as its sessions and SDD use them: `mainFolderOf` first, then the extra folders. */
export function workFoldersOf(workspace: Pick<Workspace, "folders" | "worktree">): string[] {

    return [mainFolderOf(workspace), ...workspace.folders.slice(1)];
}
