/*
 * What the Eesha Code server and its page say to each other, on top of
 * the chat's own messages (src/shared/chatMessages.ts), which pass
 * through unchanged.
 *
 * Server to page: one WebSocket per browser tab (`GET /socket`; the
 * older event stream `GET /events` still works). Page to server: plain
 * POSTs, answered with JSON.
 *
 * No Node imports here - the page is built from this file too.
 */

import type { ChatSpecLink } from "../shared/chatMessages";
import type { ConflictPick } from "../view/diff/conflicts";
import type { PickedLines } from "../view/diff/partApply";

/** Messages only the Eesha Code page knows. Every type starts with `eesha.`, so none clashes with a chat message. */
export type ToPage =

    /** The stream is open. Sent first, and again after every reconnect. `evals`, `phase2`: those flags are on. */
    | { type: "eesha.hello"; view: string; theme: ThemeChoice; fontSize: number; evals: boolean; phase2: boolean; version: string; install: "npm" | "source"; chat?: ChatInfo; upgraded?: UpgradedView }

    /** The `phase2` flag was turned on or off on the settings page: its parts show or hide at once. */
    | { type: "eesha.phase2"; on: boolean }

    /** A variant of this evaluation started or ended a turn, or the evaluation was made: its page reads it again. */
    | { type: "eesha.evalChanged"; name: string }

    /** A schedule was added, changed, removed or run: a page showing the schedules reads them again. */
    | { type: "eesha.schedulesChanged" }

    /** The theme was changed on the settings page: every tab shows it at once. */
    | { type: "eesha.theme"; theme: ThemeChoice }

    /** The text size was changed on the settings page: every tab shows it at once. */
    | { type: "eesha.fontSize"; fontSize: number }

    /** Where pages open was changed on the settings page: every tab uses it from the next click. */
    | { type: "eesha.windows"; windows: WindowChoice }


    /** A short notice - a toast. */
    | { type: "eesha.note"; text: string }

    /** A question the chat needs answered before it goes on: a line of text, or yes/no. */
    | { type: "eesha.prompt"; id: number; prompt: PromptRequest }

    /**
     * A connector sign-in printed a line, gave GitHub's one-time code,
     * or ended (`done`). Sent to every tab - the settings page shows it.
     */
    | { type: "eesha.connectorSignIn"; id: ConnectorId; line?: string; code?: string; url?: string; done?: { ok: true; account?: string } | { problem: string } }

    /**
     * One changed file: before the turn against now - or, with `turn`,
     * against right after the turn. `before` absent: the turn added it.
     */
    | { type: "eesha.diff"; path: string; before?: string; after: string; binary?: boolean; turn?: true; from?: DiffFrom }

    /** Every file the last turn changed, for Review all. */
    | { type: "eesha.review"; files: ReviewFile[] }

    /** A file's text, for a link in the thread. */
    | { type: "eesha.file"; path: string; text?: string; problem?: string }

    /** The chat on this tab is another one now, or its folders or name changed. */
    | { type: "eesha.chat"; chat: ChatInfo }

    /** The chat id in the address does not name a chat this server knows. */
    | { type: "eesha.unknownChat"; chatId: string }

    /** A chat was named, renamed, deleted, or started or stopped working: the chat list is read again. */
    | { type: "eesha.listChanged" }

    /** This chat was opened in another browser tab, which now shows it. */
    | { type: "eesha.moved" }

    /** The chat on screen was deleted: this tab goes to its workspace's page, by the workspace's key. */
    | { type: "eesha.workspacePage"; workspace: string }

    /** This spec was opened in another browser tab, which now shows it. The chat here stays. */
    | { type: "eesha.specMoved"; workspace: string; spec: string; folder?: string }

    /** A chat with no tab open is waiting for an answer. */
    | { type: "eesha.attention"; text: string; chatId: string }

    /**
     * A turn ended by itself, or the agent asked something: the page
     * shows a Windows notice and marks its title. Sent as it happens,
     * never for a chat drawn again. To the tab showing the chat; to
     * every tab when no tab does.
     */
    | { type: "eesha.notify"; chatId: string; title: string; notice: Notice }

    /** A file changed in a repository the git panel shows: the panel reads it again. Only while the panel is open. */
    | { type: "eesha.gitChanged"; root: string }

    /**
     * A command started from a Run button printed `text`, or ended
     * (`done`). Only to the tab that started it.
     */
    | { type: "eesha.run"; id: string; text?: string; done?: RunDone }

    /**
     * One message from the spec this tab shows to its SDD editor - the
     * messages in src/shared/sddMessages.ts.
     * Only to the tab showing the spec.
     */
    | {
        type: "eesha.sdd";

        /** Which spec says it - the page drops what a spec it no longer shows said. `folder` only when not the main folder. */
        workspace: string;
        spec: string;
        folder?: string;
        message: unknown;
    }

    /** A spec was made, or one started or stopped working or waiting: the specs list is read again. */
    | { type: "eesha.specsChanged" }

    /**
     * A notice from a spec no tab shows - for example its agent waits for
     * an answer. Shown as a toast only on SDD pages of the workspace with
     * key `workspace`; chat pages and other workspaces ignore it.
     */
    | { type: "eesha.sddNote"; workspace: string; text: string };

/** How a command started from a Run button ended. `code` is null when it was stopped or could not start. */
export interface RunDone {

    code: number | null;

    ms: number;

    stopped?: true;

    problem?: string;
}

/** A shell the Run button can use. */
export interface ShellChoice {

    id: string;

    label: string;

    /** What language it speaks - a block's own language picks the shell by it. */
    kind: "powershell" | "cmd" | "posix";
}

/** A machine as the settings page shows it - see docs/phase-2/6-machines.md. */
export interface MachineView {

    /** The name the shell list shows. */
    name: string;

    /** The program on this computer that reaches the machine. */
    command: string;

    args: string[];

    /** What the shell on the machine speaks: `sh`, or `powershell` for a Windows machine. */
    shell: "sh" | "powershell";

    /** The folder on the machine the command runs in. Absent: the folder the login starts in there. */
    folder?: string;

    /** Where the program starts on this computer. Absent: the home folder. */
    hostFolder?: string;
}

/** What Test on a machine got back: what it printed, and how it ended - see `RunDone`. */
export interface MachineTest {

    text: string;

    done: RunDone;
}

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

/** The page's colours: dark, light, or the computer's own setting. */
export type ThemeChoice = "dark" | "light" | "system";

/** Where Eesha Code's pages open: an app window (no address bar or tabs), or a normal browser tab. */
export type WindowChoice = "app" | "tab";

/** What the settings page shows - `POST /api/settings`. */
export interface SettingsView {

    /** ~/.eesha/settings.json. */
    file: string;

    /** The file's text. Empty when there is no file yet. */
    text: string;

    /** Why the file could not be read as settings. The simple controls are off until it is fixed in the text box. */
    problem?: string;

    theme: ThemeChoice;

    /** The page's text size in px. */
    fontSize: number;

    /** `eesha.windows` - where Eesha Code's pages open. */
    windows: WindowChoice;

    /** The port in the file - used from the next start. */
    port: number;

    /** The port this server listens on now. */
    runningPort: number;

    /** `eesha.workingFolders` - where the person keeps their code, in the file's order. */
    workingFolders: string[];

    /**
     * Every runtime Eesha Code knows, in the picker's order: whether its
     * program was found, whether the picker shows it, and whether the
     * person added it (`own`) - only those can be removed.
     */
    runtimes: { id: string; program: string; found?: string; install: string; shown: boolean; own: boolean }[];


    /** settings.json names the runtimes the picker shows (`ai.providers`). Without it, the picker shows the ones found on this machine. */
    providersListed: boolean;

    /**
     * The runtime a new chat starts on: `ai."ai@1".provider` when it is
     * shown, else the first runtime shown. Always one of the shown ones.
     */
    defaultRuntime?: string;

    /** The feature flags that change something in Eesha Code, on or off, with what each does. */
    flags: { name: string; text: string; on: boolean }[];

    /**
     * `eesha.runtimes` - per runtime id, its own tools turned off.
     * A runtime not here keeps all its tools.
     */
    runtimeTools: Record<string, RuntimeToolsView>;

    /** The `hooks` list, in the file's order, checked. Empty when the file cannot be read. */
    hooks: HookView[];

    /** When a hook can run: the `on` values the server knows, in order. */
    hookMoments: string[];

    /** The kinds of tool call a tool hook can ask for (`what`). */
    hookKinds: string[];

    /**
     * The environment variables the Environment section lists, sorted:
     * the server's own and any `env.denied` names the server does not
     * have. `allowed`: agents, their MCP servers and every command Eesha
     * Code runs get it. The system names that always pass (PATH, TEMP,
     * the home folders) are left out. Empty when the file cannot be read.
     */
    env: { name: string; allowed: boolean }[];

    /** The `machines` section, in the file's order, checked. Empty when the file cannot be read. */
    machines: MachineView[];

    storage: {

        /** ~/.eesha/trash - files an Undo removed. */
        trash: { files: number; bytes: number };

        /** Scratch folders no chat uses any more - their chat was deleted. */
        scratch: { folders: number; bytes: number };
    };
}

/** One runtime's tool settings - see `SettingsView.runtimeTools`. */
export interface RuntimeToolsView {

    toolsOff: string[];
}

/** One hook as the settings page shows it - see `SettingsView.hooks`. */
export interface HookView {

    /** When it runs: `beforeTool`, `turnEnd`, ... */
    on: string;

    /** The command. */
    run: string;

    /** The kinds of tool call that start it. Left out: every kind. */
    what?: string[];

    /** Seconds before it is stopped. */
    timeout: number;
}

/** One change from the settings page's simple controls - `POST /api/settings/change`. */
export interface SettingsChange {

    theme?: ThemeChoice;

    /** The page's text size in px, 12 to 24. */
    fontSize?: number;

    /** Where Eesha Code's pages open. */
    windows?: WindowChoice;

    port?: number;

    /** The working folders, replaced whole: full paths. An empty list removes `eesha.workingFolders`. */
    workingFolders?: string[];

    /** The runtimes the picker shows, in order. */
    providers?: string[];

    /** The runtime a new chat starts on - written as `ai."ai@1".provider`. One of the shown runtimes. */
    defaultRuntime?: string;

    /** One flag on or off. */
    flag?: { name: string; on: boolean };

    /** One runtime's tool settings, replaced whole. An empty list removes the runtime's entry. */
    runtimeTools?: { id: string } & RuntimeToolsView;

    /** One environment variable allowed, or denied: taken out of or written into `env.denied`. */
    env?: { name: string; allowed: boolean };
}

/** What a `eesha.notify` is about - the same shape as the chat's own `ChatNotice`. */
export type Notice =
    | { kind: "ended"; outcome: "done" | "failed" }
    | { kind: "asked"; text: string };

/** The chat a tab shows. */
export interface ChatInfo {

    chatId: string;

    /** The folders picked for the chat, in order - never the scratch folder. May be empty. */
    folders: string[];

    /** The agent works in the chat's scratch folder: it has no folder, or got its conversation with none. */
    scratch: boolean;

    /** A runtime has answered: where the agent works can no longer change. */
    started: boolean;

    title: string;

    /**
     * The key of the workspace it belongs to, while that workspace is
     * there. Sent here too because a session with no message yet is not
     * in the chat list.
     */
    workspace?: string;

    /**
     * A phase chat: the spec and phase SDD made it for. The page shows
     * the SDD line over it and opens the spec as a tab beside it.
     */
    spec?: ChatSpecLink;
}

/** One row of the chat list. */
export interface ChatRow {

    chatId: string;

    title: string;

    /** When it was last written to, in ms. */
    at: number;

    /** As in {@link ChatInfo}. */
    folders: string[];

    /** The key of the workspace it was started in, while that workspace is there - see `placeKey`. */
    workspace?: string;

    /** A turn is running in it now. */
    working: boolean;

    /** The agent asked this and is stopped until someone answers it. Only while a turn runs. */
    waiting?: string;

    /**
     * The same question as `waiting`, for the Other sessions popup: its
     * id, and for a permission card what it wants and which answers can
     * be sent from the popup (see `API.answerAsk`). Set only when
     * `waiting` is set.
     */
    ask?: ChatRowAsk;

    /**
     * A turn ended while no tab showed the chat, and nobody opened it
     * since: how it ended. Kept by the running server only - gone after
     * a restart.
     */
    unseen?: "done" | "failed";

    /**
     * Background work waits in it: when its next wakeup is due (epoch
     * ms), and how many jobs run in it. Only with the `backgroundTasks`
     * feature flag on. The list's Waiting group shows it.
     */
    later?: { next?: number; jobs: number };

    /** Pinned: listed at the top. Archived: out of the list, under "Archived" at its foot. */
    mark?: ChatMark;

    /** A phase chat: the spec and phase SDD made it for. The list folds it under its spec. */
    spec?: ChatSpecLink;

    /** A phase chat somebody typed a message into. Only these show under Recent. */
    typed?: true;
}

/** What a permission card wants to do: run a command, edit files, read files, use the web, or anything else. */
export type AskTool = "command" | "edit" | "read" | "web" | "other";

/** An answer the Other sessions popup can send to a permission card, without opening the session. */
export type ListAnswer = "allow-once" | "deny";

/** The question a waiting session is stopped on - see `ChatRow.ask`. */
export type ChatRowAsk =

    /** A permission card. */
    | {
        askId: string;
        kind: "permission";
        tool: AskTool;

        /** The command, file, address or tool name, as one short line. */
        text: string;

        /**
         * The card asks about a path outside the session's folders. `text`
         * is then that path, not the command.
         */
        outside?: true;

        /** The answers the popup may send for this card. Empty: only Open. */
        answers: ListAnswer[];
    }

    /** A plain question from the agent. Only the session's own page can answer it. */
    | { askId: string; kind: "question" };

/** The `problem` `API.answerAsk` gives when the card was answered already, or is gone. */
export const ALREADY_ANSWERED = "Already answered";

/**
 * A session Kiro has that Eesha Code did not start - in the Kiro terminal
 * or another program - in a folder the list already shows. Opening it
 * makes it an Eesha Code session.
 */
export interface KiroRow {

    /** Kiro's own id. */
    sessionId: string;

    /** The runtime that reads it - a Kiro v3 one from settings.json. */
    runtime: string;

    /** The folder it ran in. */
    cwd: string;

    title: string;

    /** When it last changed, in ms. */
    at: number;

    /** Kiro says a turn is running in it now. */
    working: boolean;
}

/** A chat whose messages hold the text searched for, and one line around where. */
export interface SearchHit {

    chatId: string;

    line: string;
}

/** What the person set on a chat from its row's menu. */
export type ChatMark = "pinned" | "archived";

/**
 * One key for every spelling of the same folder: no separator at the
 * end, and a Windows path in one case with one kind of slash. The chat
 * list groups by it, and a folder's alias is kept under it.
 */
export function folderKey(folder: string): string {

    const trimmed = folder.replace(/[\\/]+$/, "");

    return /^([A-Za-z]:|\\\\)/.test(trimmed) ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed;
}

/** The longest folder alias. */
export const ALIAS_LIMIT = 60;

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

const WORKTREE_STATES: readonly WorkspaceWorktree["state"][] = ["open", "pr", "merged", "kept", "discarded", "gone"];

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

    connector: ConnectorId;

    /** An ADO work item, or a GitHub issue. */
    kind: "workitem" | "issue";

    /** How it is named: the work item's number, or the issue as owner/repo#12. */
    id: string;

    /** Its title when it was picked. Not changed later. */
    title: string;

    /** Its `>` path, without the leading ">": ["ado", "workitems", "12345"]. */
    path: string[];

    /** Its page on the web. */
    url?: string;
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

/** `POST /api/ai` - the runtimes on offer, and each one's models when its list is known. */
/**
 * A workspace's schedule as the page shows it - see `server/background`.
 * On its days at its time, a new session starts in the workspace and is
 * sent its message.
 */
export interface ScheduleView {

    id: string;

    name: string;

    /** The message the new session is sent. */
    text: string;

    /** Picked for it. None: the workspace's own runtime and model. */
    runtime?: string;

    model?: string;

    /** 0 is Sunday, 6 is Saturday. */
    days: number[];

    /** "HH:MM" on this computer's clock. */
    time: string;

    on: boolean;

    /** Each run works in the work item's worktree folder. Unset: each gets its own session branch. */
    sharedFolder?: true;

    /** "weekdays at 09:00". */
    when: string;

    /** When it runs next, epoch ms. None: it is off. */
    next?: number;

    /** Its last run: when, the session it started, or why it did not start. */
    last?: { at: number; chatId?: string; problem?: string };
}

/** A schedule as the page sends it - see `API.saveSchedule`. No id: a new one. */
export interface ScheduleAsk {

    id?: string;

    name: string;

    text: string;

    runtime?: string;

    model?: string;

    days: number[];

    time: string;

    on: boolean;

    /** In a workspace with its own worktree: true runs it in the work item's folder, with no session branch. */
    sharedFolder?: boolean;
}

export interface AiOptions {

    runtimes: string[];

    /** The runtime a session with no pick of its own starts on. */
    defaultRuntime?: string;

    /** `efforts`: the effort levels the model takes, when it lists any. */
    models: Record<string, { id: string; name?: string; disabled?: boolean; efforts?: string[] }[]>;

    /** Each runtime's own modes, for a runtime that has them and whose list is known. */
    modes?: Record<string, { id: string; name?: string }[]>;

    /** The connectors set up - where a workspace's work item or issue can be picked from. */
    connectors?: ConnectorId[];

    /**
     * Each runtime's Permissions level in force - "manual", "agent",
     * "semi" or "auto"; one per runtime, shared by every session - and
     * whether it is an ACP agent, which decides the levels it offers.
     */
    levels: Record<string, { level: string; acp: boolean }>;
}

/** Whether a value the page sent is a mark. */
export function isChatMark(value: unknown): value is ChatMark {

    return value === "pinned" || value === "archived";
}

export type PromptRequest =
    | { kind: "text"; title: string; value: string; text: string }
    /**
     * `keep`: the label of a tick box under the question, ticked to
     * start - "Keep 'api' in the list". Answered with `action` and
     * KEEP_FOLDER after it when it stays ticked.
     */
    | { kind: "confirm"; text: string; action: string; keep?: string }
    /** One of several answers, each its own button: answered with the choice clicked. */
    | { kind: "choose"; text: string; detail?: string; choices: string[] }
    /**
     * The AI asks to change something through a connector.
     * Answered "allow"; anything else, or no answer, is a no.
     */
    | { kind: "write"; connector: string; tool: string; text: string };

// -------------------------------------------------------------------
// SDD - the specs in a workspace's main folder
// -------------------------------------------------------------------

/** One row of the SDD panel's list: a spec in the workspace's main folder. */
export interface SpecRowView {

    /** Its folder name - what it is known by. */
    name: string;

    /** The style that placed it. Absent: no style could place it. */
    style?: string;

    /** The phase waiting - "design" - or "implementing", or "done". Absent with no style. */
    phase?: string;

    /** How many of its phases are done, of how many. */
    done?: number;
    total?: number;

    /** A phase, or a wave of it, runs now. */
    working: boolean;

    /** The agent asked something in it and waits for an answer. */
    waiting: boolean;

    /** When its folder last changed, in ms - what a workspace page's "Recent specs" goes by. */
    modified?: number;

    /**
     * Made in another workspace on the same main folder - one per work
     * item. The list shows it after this workspace's own specs.
     */
    elsewhere?: true;

    /** Archived by hand - the Sessions list shows it under Done. Its folder stays as it is. */
    archived?: true;
}

/** `API.sddSpecs`'s answer. */
export interface SpecListView {

    specs: SpecRowView[];

    /** Lines that are not specs: a style that would not load, two spec folders with one name. */
    notes: string[];

    /** The order: A to Z, or most recently changed first. Kept per workspace - `API.sddSort`. */
    sort: SpecSort;
}

/** How the SDD panel orders a workspace's specs, in the Specs view. */
export type SpecSort = "alpha" | "recent";

/** One phase of a spec, in the spec list - `API.sddExplorer`. */
export interface SpecPhaseView {

    /** The stage id - what its sessions are filed under. */
    id: string;

    /** What it is called on screen. */
    label: string;

    /** Done, the one to run now, or later. */
    status: "done" | "next" | "upcoming";

    /** The Idea step: Eesha writes it from the New spec form, with no chat. */
    chatless?: true;
}

/**
 * The document of a phase chat's own phase, for the widget over the
 * chat - see {@link SpecWidgetView}.
 */
export interface SpecWidgetDoc {

    /** The stage id of the phase that writes it. */
    phase: string;

    /** Its file name - `design.md`. */
    file: string;

    /**
     * How many of its blocks differ from the copy put aside before the
     * phase's last turn - what "What changed" on the spec's page marks.
     * Absent: no copy was put aside, so there is nothing to compare.
     */
    changed?: number;

    /** How many review notes on it are open. */
    notes: number;

    /** The open notes as one message for the chat, as "Send notes to the chat" on the spec's page writes them. Absent with none. */
    notesText?: string;
}

/** The phase the widget's Start would begin - see {@link SpecWidgetView}. */
export interface SpecWidgetNext {

    id: string;

    label: string;

    /** Why it cannot start yet: open questions in a document before it. */
    blocked?: string;

    /** The implementation phase: it starts from the plan on the spec's page, wave by wave, not from the widget. */
    plan?: true;
}

/**
 * `API.sddWidget`'s answer: what the widget over a phase chat shows
 * about the chat's spec. Read from the spec folder on every ask.
 */
export interface SpecWidgetView {

    spec: string;

    /** In the order they run. Empty when no style could place the spec. */
    phases: SpecPhaseView[];

    /** A phase or a wave of the spec runs now. */
    working: boolean;

    /** Its agent asked something and nobody answered yet. */
    waiting: boolean;

    /** The document of the chat's phase. Absent: the phase has none, or it is not written yet. */
    doc?: SpecWidgetDoc;

    /** The first phase not done. Absent: every phase is done. */
    next?: SpecWidgetNext;
}

/** One spec in the spec list: its list row, how it runs, and its phases. */
export interface SpecTreeRow extends SpecRowView {

    /** Kiro or Spec Kit. Absent: an Eesha style. */
    native?: "kiro" | "speckit";

    /** The folder its spec folders sit in, from the workspace folder - `.eesha/specs`, `.kiro/specs`, `specs`. */
    root: string;

    /** In the order they run. Empty when no style could place the spec. */
    phases: SpecPhaseView[];
}

/** One folder of a workspace in the spec list. */
export interface SpecFolderView {

    folder: string;

    /** The workspace's main folder. */
    main: boolean;

    specs: SpecTreeRow[];

    /** Lines that are not specs - a style that would not load, two spec folders with one name. */
    notes: string[];

    /** Why the folder's specs could not be read. */
    problem?: string;
}

/** `API.sddExplorer`'s answer. */
export interface SpecExplorerView {

    folders: SpecFolderView[];

    sort: SpecSort;
}

/** One spec in the start page's "Recent specs": its list row and the workspace that made it. */
export interface RecentSpecView extends SpecRowView {

    /** The key of the workspace that made it. */
    workspace: string;

    /** The folder it is in, when that is not the workspace's main folder. */
    folder?: string;
}

/** `API.sddRecent`'s answer. */
export interface RecentSpecsView {

    /** Most recently changed first. */
    specs: RecentSpecView[];
}

/** One session of a spec's phase, in the spec's ⋯ menu - `API.sddSessions`. */
export interface SpecSessionView {

    /** The phase id, or an implementation chat - `implement@wave:2`. */
    ownerId: string;

    /** 1 for the owner's first session. */
    iteration: number;

    /** The session the spec's page still talks to. Earlier ones are read only. */
    current: boolean;

    at: number;

    model?: string;

    /** How it ended - `success` or `failed`. Absent while it runs. */
    status?: string;

    /** What the person typed when they started it - a revise note. */
    note?: string;

    /** The phase chat it ran in - a normal session. Absent for a run from before phase chats were sessions. */
    chatId?: string;
}

/** What the New spec window offers - `API.sddOffers`. */
export interface NewSpecOffers {

    /** The "kind (style)" rows. */
    types: { label: string; styleId: string; specTypeId: string }[];

    /** Styles in `sdd.styles` that could not be loaded, with why. */
    broken: { id: string; error: string }[];

    /** Where a spec can start from - "manual", "ado", "gh", "file" - with what the window calls each. */
    sources: { id: string; label: string }[];

    /** `sdd.source` settles it: the window does not ask. */
    source?: string;

    /** The folder each style's specs are made in, by style id. */
    roots: Record<string, string>;

    /** The spec folder names already taken. */
    taken: string[];

    /**
     * Kiro and Spec Kit - the "How it runs" choice beside the Eesha
     * styles above. Each one runs that tool's own spec process.
     */
    native: NativeOffer[];
}

/** One tool New spec can start a spec with - see {@link NewSpecOffers.native}. */
export interface NativeOffer {

    /** `kiro` or `speckit` - also its style's id. */
    id: string;

    label: string;

    /** What Create does with it, in one line. */
    detail: string;

    /** Where its specs go - the folder Create makes the spec in, or Spec Kit's own. */
    root: string;

    /** Why it cannot be picked in this workspace, when it cannot. */
    problem?: string;
}

/**
 * What Create answers: the spec's name, why not - or, for Spec Kit, a
 * chat to open with its first command in the box, since Spec Kit names
 * the spec folder and the branch itself.
 */
export type NewSpecAnswer =
    | { name: string }
    | { problem: string }
    | { chat: { folder: string; workspace: string; text: string } };

/** One New spec - `API.sddCreate`. */
export interface NewSpecAsk {

    /** The workspace, by its key - see `workspaceKey`. */
    workspace: string;

    styleId: string;

    specTypeId: string;

    source: string;

    /** The spec's folder name. */
    name: string;

    /**
     * `manual`: the one line saying what it is about. `ado` / `gh`: the
     * id or link. Kiro and Spec Kit: the description their first
     * command is sent with.
     */
    text?: string;

    /** `file`: full paths of the files with the ask, copied into the spec folder. */
    files?: string[];

    /** The workspace folder the spec goes in. Absent: the main folder. */
    folder?: string;
}

/** Where a copied style can go. The workspace is offered first. */
export type CopyStylePlace = "workspace" | "profile";

/** What the Copy a style window offers - `API.sddCopyOffers`. */
export interface CopyStyleOffers {

    /** The built-in styles, each with the files a copy takes and the name it would get. */
    styles: { id: string; files: string[]; suggested: string }[];

    /** The folders a copy can go to, the workspace first. */
    places: { id: CopyStylePlace; label: string; folder: string; detail: string }[];
}

/** One copy - `API.sddCopyStyle`. */
export interface CopyStyleAsk {

    /** The workspace, by its key - see `workspaceKey`. */
    workspace: string;

    /** The built-in style to copy. */
    styleId: string;

    place: CopyStylePlace;

    /** The new style's name: its folder and its `id:`. */
    name: string;
}

/** Write a style with AI - `API.sddWriteStyle`. The built-in Custom style is the one copied. */
export interface WriteStyleAsk {

    /** The workspace, by its key - see `workspaceKey`. */
    workspace: string;

    place: CopyStylePlace;

    /** The new style's name: its folder and its `id:`. */
    name: string;

    /** What the style should do, in the person's own words. */
    text: string;
}

/** A chat that writes a style: which style, kept by the page for that chat. */
export interface StyleChat {

    /** The style's id - its folder's name. */
    id: string;

    /** The style's folder, as a full path. */
    folder: string;

    /** The workspace the style was made from. The style is checked through it. */
    workspace: string;
}

/**
 * The copy is made: the chat to open - its folder, its workspace when it
 * has one, the message for its box and the files to attach - and the
 * style that chat writes. Nothing is sent.
 */
export type WriteStyleAnswer =
    | { chat: { folder: string; workspace?: string; text: string; files: string[] }; style: StyleChat }
    | { problem: string };

/**
 * A style loaded the way New spec loads it - `API.sddCheckStyle`. It
 * loads: each kind of spec with its phases, in order, and whether New
 * spec offers it. It does not: why.
 */
export type StyleCheck =
    | { loads: true; name: string; types: { label: string; phases: string[] }[]; offered: boolean }
    | { loads: false; problem: string };

/** After a confirm's action: its Keep tick box was left ticked. */
export const KEEP_FOLDER = "\nkeep folder";

/** A folder the browser lists. */
export interface FolderEntry {

    name: string;

    path: string;

    /** A file, not a folder - listed only when files were asked for. */
    file?: true;
}

/** `POST /api/folders` - one folder's subfolders, or the top level. */
export interface FolderListing {

    /** The folder listed. Empty for the top level - the drives on Windows. */
    path: string;

    /** One level up. Absent at the top level; an empty string is the top level. */
    parent?: string;

    entries: FolderEntry[];

    /** Why the folder could not be read. */
    problem?: string;

    /** Only at the top level: folders used before, newest first. */
    recent?: string[];

    /**
     * Only at the top level: the git repos in the working folders - each
     * working folder that is one, and the folders directly inside it that
     * are - last git activity first. Ones in `recent` are left out.
     */
    repos?: string[];

    /** Only at the top level: the working folders that exist now, in the settings' order. */
    working?: string[];
}

/** One row of the files pane: a file or a folder. */
export interface FileItem {

    name: string;

    /** The full path - what the pane asks for next, and what goes in the compose box. */
    path: string;

    folder: boolean;
}

/** The request paths the page posts to. */
export const API = {

    /** `{ view, message }` - a chat message, passed to the chat as it is. */
    chat: "/api/chat",

    /**
     * `{ stream, view, chat? }` → `{ ok: true }` or `{ problem }`. A tab
     * with no stream of its own - an Evaluator column's frame - opens on
     * the stream of the page `stream` names, which shows it. Everything
     * for it comes on that stream as `{ type: "eesha.forView", view,
     * message }`, the hello first. The browser keeps only 6 connections
     * to one server open, so one stream per column would leave a page of
     * 3 columns, opened twice, waiting for ever.
     */
    join: "/api/join",

    /** `{ view }` → `{ ok: true }`. The column's frame went: its tab ends, and its page's stream stays open. */
    leave: "/api/leave",

    /**
     * `{ address }` → `{ ok: true }` or `{ problem }`. Opens an address of
     * this page (its path and query) in a new app window: what Ctrl+click,
     * Shift+click and the middle button do on a link to this page. Only
     * this server's own page addresses (shared/windowAddress.ts).
     */
    openWindow: "/api/window",

    /** `{ path? }` → FolderListing. */
    folders: "/api/folders",

    /**
     * `{ folders }` → `{ chatId }` or `{ problem }`. A new session in these
     * folders - none: it works in its scratch folder. `{ folder }` instead:
     * a new session in that folder - in its workspace's folders, on its
     * runtime and model, when it is a workspace's main folder (see
     * Workspace). Optional, picked on the start page: `runtime` and
     * `model` beat the workspace's; `level` (`{ runtime, level }`) is
     * saved as that runtime's Permissions level. `ownBranch: true` in a
     * workspace with an open worktree: the session gets a branch of its
     * own, named from `text` (its first message). `first: { text, files }`:
     * a message the window that opens the session sends - see `firstText`.
     */
    newSession: "/api/session",

    /**
     * `{ view, folders }` → `{ ok: true }` or `{ problem }`. This tab's
     * session works in these folders from now on: its workspace's folders,
     * and any one-off extra folders of its own.
     */
    setWorkspace: "/api/session/workspace",

    /**
     * `{}` → `{ chats: ChatRow[], aliases, workspaces: Workspace[], kiro: KiroRow[] }`.
     * Every chat with a message, newest first. `aliases`: the names given
     * to folders that are no workspace's main folder, folder key (see
     * `folderKey`) to the name the list shows. `workspaces`: every
     * workspace, with its name and folders. `kiro`: Kiro's own
     * sessions in those folders - read in the background, so the first
     * list may have none, and `eesha.listChanged` follows when they come.
     */
    chats: "/api/chats",

    /**
     * `{ view }` → SessionInfo, or `{ problem }` when the tab shows no
     * session. What the Session panel shows that only the server knows.
     */
    sessionInfo: "/api/session/info",

    /** `{ sessionId }` → `{ chatId }` or `{ problem }`. Makes one of the `kiro` rows an Eesha Code session, its thread read back from Kiro. */
    openKiro: "/api/kiro/open",

    /**
     * `{ view, sessionId }` → `{ ok: true }` or `{ problem }`. Deletes one
     * of the `kiro` rows in Kiro, for good, after a question in this tab.
     * Refused while Kiro says it is working.
     */
    deleteKiro: "/api/kiro/delete",

    /** `{ view, sessionId }` → `{ ok: true }` or `{ problem }`. Asks for a new name in this tab, then renames one of the `kiro` rows in Kiro. */
    renameKiro: "/api/kiro/rename",

    /**
     * Workspace → `{ ok: true, key }` or `{ problem }`; the answer's `key` is the
     * saved workspace's, so the page can open a new one. With `key`: changes the
     * workspace with that key. Without: adds one - a second one on a main
     * folder that has a workspace already gets a key of its own. `name`
     * empty: the main folder's name. `link` is the work item's or issue's
     * `>` path, as a list of levels; absent: no link.
     */
    saveWorkspace: "/api/workspaces/save",

    /** `{ key, archived }` → `{ ok: true }` or `{ problem }`. Archives a workspace, or brings it back. */
    archiveWorkspace: "/api/workspaces/archive",

    /**
     * `{ path }` → `{ link: WorkspaceLink }` or `{ problem }`. What a
     * picked `>` path is as a workspace's link: only an ADO work item or
     * a GitHub issue is one.
     */
    workspaceItem: "/api/workspaces/item",

    /** `{ key }` → `{ ok: true }`. Takes the workspace with this key off the list. Its sessions stay. */
    removeWorkspace: "/api/workspaces/remove",

    /**
     * `{ folder }` → WorktreeOffer. Whether a new workspace on this main
     * folder can have its own worktree, and what it would start from.
     */
    worktreeOffer: "/api/workspaces/worktree-offer",

    /**
     * `{ key, chatId? }` → WorktreeView or `{ problem }`. A workspace's
     * worktree as it is now - or, when the session `chatId` has a branch
     * of its own, that branch (`session: true`). The commit, update,
     * setup, make-again and finish routes take `chatId` the same way.
     */
    worktreeState: "/api/workspaces/worktree",

    /**
     * `{ key, ending: "merge" | "keep" | "discard", squash?, message? }` →
     * `{ ok: true, text }` or `{ problem }`. Finish work item: merges the
     * branch into its base (`squash`: as one commit with `message`), or
     * keeps the branch, or throws it away; then removes the worktree's
     * folder and archives the workspace. With `chatId` of a session on
     * its own branch: `merge` (back into the work item's branch) or
     * `discard` only, and nothing is archived.
     */
    finishWorktree: "/api/workspaces/worktree-finish",

    /**
     * `{ key }` → `{ ok: true, text }` or `{ problem }`. Update from the
     * base: merges the base branch into the worktree's branch, inside
     * the worktree. A conflict stays there, and the answer says so.
     */
    updateWorktree: "/api/workspaces/worktree-update",

    /** `{ key, message }` → `{ ok: true }` or `{ problem }`. Commits every file not committed in the worktree. */
    commitWorktree: "/api/workspaces/worktree-commit",

    /**
     * `{ key, title, body }` → `{ ok: true, text, url }` or `{ problem }`.
     * Push and open a pull request: pushes the worktree's branch, then
     * opens a pull request into its base through the connector of its
     * remote, linked to the work item. The worktree stays.
     */
    pullRequestWorktree: "/api/workspaces/worktree-pr",

    /**
     * `{ view, key }` → `{ title, body }` or `{ problem }`. A pull
     * request's title and text, from a hidden session on the runtime and
     * model of the chat this tab shows, which reads the branch's commits.
     */
    worktreePrText: "/api/workspaces/worktree-pr-text",

    /**
     * `{ link }` → `{ branches: string[] }` or `{ problem }`. The branches
     * the work item at this `>` path links to - made with its "Create a branch".
     */
    worktreeBranches: "/api/workspaces/worktree-branches",

    /** `{ key }` → `{ ok: true }` or `{ problem }`. Runs the workspace's setup command in its worktree again. */
    runWorktreeSetup: "/api/workspaces/worktree-setup",

    /** `{ key }` → `{ ok: true, text }` or `{ problem }`. Makes the worktree's folder again from its branch, when the folder is gone. */
    remakeWorktree: "/api/workspaces/worktree-remake",

    /** `{}` → `{ folders: WorktreeFolderView[] }`. Every folder under ~/.eesha/wt, for Settings › Storage. */
    worktreeFolders: "/api/worktrees",

    /** `{ path }` → `{ ok: true }` or `{ problem }`. Removes a folder under ~/.eesha/wt that nothing uses any more. */
    removeWorktreeFolder: "/api/worktrees/remove",

    /** `{}` → AiOptions. For the workspace window. */
    aiOptions: "/api/ai",

    /**
     * `{ workspace }` → `{ on, schedules: ScheduleView[] }`. A workspace's
     * schedules, oldest first. `on`: the `backgroundTasks` feature flag -
     * off, the page shows no Schedules card.
     */
    schedules: "/api/schedules",

    /** `{ workspace, schedule: ScheduleAsk }` → `{ ok: true }` or `{ problem }`. Adds a schedule, or changes the one with its id. */
    saveSchedule: "/api/schedules/save",

    /** `{ id }` → `{ ok: true }` or `{ problem }`. */
    removeSchedule: "/api/schedules/remove",

    /** `{ id }` → `{ chatId }` or `{ problem }`. Runs it now: a new session in its workspace, sent its message. */
    runSchedule: "/api/schedules/run",

    /** `{ chatId, mark }` → `{ ok: true }` or `{ problem }`. Pins or archives a chat; `mark: null` puts it back in its folder. */
    markChat: "/api/chats/mark",

    /**
     * `{ chatId, askId, answer: ListAnswer }` → `{ ok: true }` or `{ problem }`.
     * Answers a permission card of a waiting session from the Other
     * sessions popup, without opening the session. It goes the same way as
     * a click on the card in the session's own page: the thread gets the
     * answer line, and a page showing the session sees the card answered.
     * Deny sends no reason. `problem` is `ALREADY_ANSWERED` when the card
     * was answered already or is gone.
     */
    answerAsk: "/api/chats/answer",

    /**
     * `{ view, chatIds, where }` → `{ ok: true }` or `{ problem }`. Deletes
     * these chats after one question in this tab - "Delete all 5 chats
     * <where>?", saying how many of them are pinned or archived. Nothing
     * is deleted when any of them is working or open in another tab.
     * `{ view, chatIds: [one], row: true }`: a row's own Delete - the
     * question names the session. When the delete leaves a folder with
     * no session, the question offers to keep it in the list.
     */
    deleteChats: "/api/chats/delete",

    /**
     * `{ folder, name }` → `{ ok: true }` or `{ problem }`. The name the
     * session list shows for the workspace whose main folder this is - or,
     * for a folder that is no workspace's, its alias. Empty: the folder's
     * own name again.
     */
    workspaceName: "/api/workspaces/name",

    /** `{ view }` → `{ title, text }` or `{ problem }`. This tab's chat as Markdown, for Export. */
    exportChat: "/api/chat/export",

    /** `{ query }` → `{ hits: SearchHit[] }`. The chats whose messages - the person's and the agent's answers - hold this text. */
    searchChats: "/api/chats/search",

    /** `{ view, id, value }` - the answer to a `eesha.prompt`. `value` absent: backed out. */
    reply: "/api/reply",
    /**
     * `{ view, pageWorkspace?, path? }` → `{ entries: FileItem[] }` or `{ problem }`. For the
     * files pane. No path: the chat's folders - the scratch folder first
     * when the agent works there. A path: what is in that folder, folders
     * first; `.git` and `node_modules` are left out. Only inside the chat's folders.
     *
     * A tab with no session sends `pageWorkspace`: the key of the
     * workspace the page shows (a workspace page's, or the one the start
     * page's header shows). The files, file and git routes then work in
     * that workspace's folders instead of a chat's.
     */
    files: "/api/files",
    /** `{ view, path }` → `{ text }` or `{ problem }`. One file's text for the files pane. Only inside the chat's folders. */
    file: "/api/file",

    /**
     * `{ path? }` → `{ entries: FileItem[] }` or `{ problem }`. For File
     * explorer, which needs no session. No path: the drives (`/` off
     * Windows). A full path: what is in that folder, as `files` lists it.
     */
    explorerFiles: "/api/explorer/files",

    /** `{ path }` → `{ text }` or `{ problem }`. One file's text for File explorer: any full path. */
    explorerFile: "/api/explorer/file",

    /**
     * `{ path }` → `{ key }` or `{ problem }`. File explorer's Open as
     * workspace on a folder: the workspace named like the folder whose main
     * folder it is - made, or brought back, if needed (server/chatAbout.ts).
     */
    explorerWorkspace: "/api/explorer/workspace",

    /**
     * `{}` → `{ state, gone }`. What File explorer brings back when it
     * opens: its tabs and open folders, without the ones that are not
     * there any more (`gone`: how many files). See server/explorerState.ts.
     */
    explorerState: "/api/explorer/state",

    /** `{ state }` → `{ ok: true }` or `{ problem }`. File explorer's tabs and open folders, kept for next time. */
    saveExplorerState: "/api/explorer/state/save",

    /** `{ chatId }` → `{ state, gone }`. A session's file tabs from last time, as `explorerState` gives File explorer's. */
    sessionTabs: "/api/session/tabs",

    /** `{ chatId, state }` → `{ ok: true }` or `{ problem }`. A session's file tabs, kept for next time. */
    saveSessionTabs: "/api/session/tabs/save",

    /**
     * `{ path }` → `ChatAboutPlace` or `{ problem }`. File explorer's Chat
     * about this popup: which workspace a session about this full path
     * goes to, and whether it is there, archived or still to be made.
     * Nothing changes. See server/chatAbout.ts.
     */
    chatAboutPlace: "/api/chat-about/place",

    /**
     * `{ path }` → `{ folder, workspace }` or `{ problem }`. Chat about
     * this's Start chat: that workspace made, or brought back, if needed.
     * The page then sends `newSession` with the two.
     */
    chatAbout: "/api/chat-about",

    /**
     * `{ chatId }` → `{ first?: { text, files } }`. The first message a
     * new session was started with (`newSession`'s `first`), given once:
     * the new window that shows it sends it. A window of its own cannot
     * read the starting window's sessionStorage.
     */
    firstText: "/api/first-text",

    /**
     * `{ view, chatId, callId, part, arg? }` → `{ text }` or `{ problem }`.
     * The whole text of one tool call, for its tab in the editor: `part`
     * is `input` or `output`, and `arg` picks one argument of the input.
     * Only a chat of this tab's history. See `core/events/toolTexts.ts`.
     */
    toolText: "/api/tool-text",

    /**
     * `{ view }` → `{ repos: GitStatus[], problems: { root, problem }[] }`.
     * Every repository the chat's folders give, with its state. One whose
     * state git could not read is in `problems` instead.
     */
    gitStatus: "/api/git/status",

    /** `{ view, root }` → GitLists or `{ problem }`. Branches, tags, stashes and remotes. */
    gitLists: "/api/git/lists",

    /**
     * `{ view, root, refs?: GitGraphRefs, skip?, limit?, line? }` → GitCommitPage or `{ problem }`.
     * Graph's commits, newest first, 50 at a time. `refs` picks the
     * branches (Auto when absent); `skip` is how many are shown already,
     * for "Load more commits". `limit`: fewer than 50 at a time. `line`:
     * only the branch's own line - the commit checked out and its first
     * parents - for "Undo commits till"; `refs` is not used then.
     */
    gitCommits: "/api/git/commits",

    /** `{ view, root, hash }` → GitCommitDetails or `{ problem }`. What one commit changed, and its whole message. */
    gitCommitFiles: "/api/git/commit-files",

    /** `{ view, root, ask: GitDiffAsk }` → GitDiff or `{ problem }`. */
    gitDiff: "/api/git/diff",

    /** `{ view, root, path }` → GitBlame or `{ problem }`. Who last changed each line of the file on disk. */
    gitBlame: "/api/git/blame",

    /** `{ view, root, action: GitAction }` → `{ ok: true, text? }` or `{ problem }`. Refused while the agent works. */
    gitAction: "/api/git/action",

    /** `{ view, on }` → `{ ok: true }`. While on, the tab gets `eesha.gitChanged` when a file in one of the chat's repositories changes. */
    gitWatch: "/api/git/watch",

    /**
     * `{ view, root }` → `{ message }` or `{ problem }`. A commit message
     * from a hidden session on the chat's runtime and model, which looks
     * at the repository itself and is deleted after. `{ view, stop: true }`
     * stops the one running for this tab.
     */
    gitMessage: "/api/git/message",

    /**
     * `{ view }` → `{ shells: ShellChoice[], admin: boolean, machines: string[] }`.
     * The shells on this machine, the default first. `admin`: Run as
     * admin works here (Windows only). `machines`: the names of the
     * machines this tab's workspace offers (phase2 flag only; see
     * docs/phase-2/6-machines.md).
     */
    shells: "/api/shells",

    /**
     * `{ view, code, shell, folder }` or `{ view, code, machine }` →
     * `{ id }` or `{ problem }`. Runs a command block once, in one of
     * this tab's session folders - or on a machine, by its name. What it
     * prints comes as `eesha.run` events with that id.
     */
    run: "/api/run",

    /** `{ view, id }` → `{ ok: true }`. Stops a run this tab started. */
    runStop: "/api/run/stop",

    /**
     * `{ view, code, shell, folder }` → `{ ok: true }` or `{ problem }`.
     * Opens the shell in its own window as administrator (Windows only),
     * in one of this tab's session folders, with the command shown and
     * waiting for Enter. Answers once the person has answered the Windows
     * prompt. Nothing the command prints comes back.
     */
    runAdmin: "/api/run/admin",

    /** `{}` → SettingsView. */
    settings: "/api/settings",

    /** SettingsChange → SettingsView or `{ problem }`. Written into settings.json at once. */
    settingsChange: "/api/settings/change",

    /** `{ text }` → SettingsView or `{ problem }`. The whole settings.json, checked before it is written. */
    settingsSave: "/api/settings/save",

    /**
     * `{ id, command, args }` → SettingsView or `{ problem }`. Starts the
     * program once to check it speaks ACP, then adds it to
     * `ai.acpAgents`. Can take up to 20 seconds.
     */
    runtimeAdd: "/api/settings/runtime/add",

    /** `{ id }` → SettingsView or `{ problem }`. Removes a runtime the person added. */
    runtimeRemove: "/api/settings/runtime/remove",

    /**
     * `{ on, run, what?, timeout? }` → SettingsView or `{ problem }`.
     * Checks the hook and adds it at the end of `hooks`.
     */
    hookAdd: "/api/settings/hook/add",

    /**
     * `{ index, run }` → SettingsView or `{ problem }`. Removes the hook at
     * that place in `hooks`. `run` must be its command, so a file changed
     * meanwhile never loses the wrong hook.
     */
    hookRemove: "/api/settings/hook/remove",

    /**
     * `{ name, command, args, shell?, folder?, hostFolder? }` → SettingsView or `{ problem }`.
     * Adds a machine to `machines`. `args` is the arguments as typed on
     * one line (see `splitArgs`).
     */
    machineAdd: "/api/settings/machine/add",

    /**
     * `{ was, name, command, args, shell?, folder?, hostFolder? }` → SettingsView or `{ problem }`.
     * Replaces the machine called `was`, in the same place in `machines`.
     * `args` is the line as typed, or the list as it was when the line
     * was not changed. A new name is also put in place of the old one in
     * each workspace that hides it.
     */
    machineEdit: "/api/settings/machine/edit",

    /** `{ name }` → SettingsView or `{ problem }`. Removes a machine from `machines`. */
    machineRemove: "/api/settings/machine/remove",

    /**
     * `{ name }` → MachineTest or `{ problem }`. Runs a short command on the
     * machine that says its name, user and folder. Gives up after a minute.
     */
    machineTest: "/api/settings/machine/test",

    /** `{}` → `{ machines: string[] }`: every machine's name, for the workspace window. None with the phase2 flag off. */
    machines: "/api/machines",

    /** `{}` → `{ port }`: a port nothing listens on now, for the Port box. Nothing is written. */
    freePort: "/api/settings/free-port",

    /** `{}` → SettingsView. Empties ~/.eesha/trash. */
    emptyTrash: "/api/storage/trash",

    /** `{}` → SettingsView. Removes the scratch folders no chat uses. */
    removeScratch: "/api/storage/scratch",

    /** `{}` → UpdateCheckView. Asks npm for the newest Eesha Code - from the version in the footer. */
    updateCheck: "/api/update/check",

    /**
     * `{ version? }` → `{ ok: true }` or `{ problem }`. Installed from npm:
     * installs `version` and starts again. From source: `npm run build`,
     * then starts again. Refused while a session is working.
     */
    updateStart: "/api/update/start",

    /** `{}` → `{ cards: ConnectorCard[] }`. The Connectors section of the settings page. */
    connectors: "/api/connectors",

    /**
     * `{ id }` → `{ ok: true }` or `{ problem }`. Starts the CLI's sign-in;
     * what it prints comes as `eesha.connectorSignIn` events. `{ id, stop: true }` stops it.
     */
    connectorSignIn: "/api/connectors/sign-in",

    /** `{ id, config: ConnectorChoices }` → `{ cards }` or `{ problem }`. Saves what is in reach and each source's access. */
    connectorSave: "/api/connectors/save",

    /** `{ id }` → `{ cards }` or `{ problem }`. Disconnect: forgets the choices. The CLI stays signed in. */
    connectorRemove: "/api/connectors/remove",

    /** `{}` → MemoryView. Every memory, grouped, with the choices - the Memory section and the Connectors row. */
    memory: "/api/memory",

    /** `{ choices: Partial<MemoryChoices> }` → MemoryView or `{ problem }`. Written into settings.json. */
    memoryChoices: "/api/memory/choices",

    /** `{ memory: MemoryEdit }` → MemoryView or `{ problem }`. Adds a memory, or changes the one with that id. */
    memorySave: "/api/memory/save",

    /** `{ id }` → MemoryView or `{ problem }`. Deletes one memory. The page asks first. */
    memoryRemove: "/api/memory/remove",

    /** `{ from, to }` → MemoryView or `{ problem }`. Gives a folder's memories to another folder - it was moved or renamed. */
    memoryRepoint: "/api/memory/repoint",

    /**
     * `{ workspace }` → SpecListView or `{ problem }`. The specs in that
     * workspace's main folder.
     * `workspace` is the workspace's key - see `workspaceKey`.
     */
    sddSpecs: "/api/sdd/specs",

    // Every SDD route below also takes `folder`: a folder of the
    // workspace other than its main one, whose specs are meant.

    /**
     * `{ view, workspace, spec }` → `{ ok: true }` or `{ problem }`. This
     * tab shows that spec in its SDD editor from now on; the spec's
     * messages come as `eesha.sdd` events. A tab that showed it before is
     * told it moved.
     */
    sddOpen: "/api/sdd/open",

    /** `{ view, message }` - a message from the SDD editor, passed to the spec this tab shows. */
    sdd: "/api/sdd",

    /** `{ workspace }` → NewSpecOffers or `{ problem }`. */
    sddOffers: "/api/sdd/offers",

    /** NewSpecAsk → `{ name }` or `{ problem }`. Writes the spec's folder and idea.md. No AI runs. */
    sddCreate: "/api/sdd/create",

    /**
     * `{ path, query, refresh? }` → `{ rows: PathMatch[] }`. New spec's
     * connector picker: the rows one level below `path`,
     * the same rows the compose box's `>` list shows.
     */
    sddPick: "/api/sdd/pick",

    /**
     * `{ path }` → `{ line?, link?, problem? }`. What a picked item is -
     * the line the compose box would send - and its link, which New spec
     * records in idea.md.
     */
    sddPickLink: "/api/sdd/pick-link",

    /** `{ workspace }` → CopyStyleOffers or `{ problem }`. What the Copy a style window offers. */
    sddCopyOffers: "/api/sdd/copy-offers",

    /** CopyStyleAsk → `{ text }` or `{ problem }`. Copies a built-in style as a new style. */
    sddCopyStyle: "/api/sdd/copy-style",

    /**
     * WriteStyleAsk → WriteStyleAnswer. Copies the built-in Custom style
     * under the name typed, then answers the chat that changes it.
     */
    sddWriteStyle: "/api/sdd/write-style",

    /** `{ workspace, style }` → StyleCheck. Loads the style the way New spec does. */
    sddCheckStyle: "/api/sdd/check-style",

    /** `{ workspace, style }` → `{ ok }` or `{ problem }`. Adds a style that loads to sdd.styles in settings.json. */
    sddOfferStyle: "/api/sdd/offer-style",

    /** `{ workspace, sort }` → `{ ok }`. Keeps the workspace's spec order; every tab reads its list again. */
    sddSort: "/api/sdd/sort",

    /**
     * `{ workspace }` → `{ removed }`. Throws away the old copies of spec
     * documents that "What changed" compares against, for the workspace's
     * main folder. The page asks first.
     */
    sddClearHistory: "/api/sdd/clear-history",

    /**
     * `{ workspace }` → SpecExplorerView. Every folder of the workspace,
     * each with its specs and their phases - the Specs group of the
     * workspace panel reads it.
     */
    sddExplorer: "/api/sdd/explorer",
    sddArchive: "/api/sdd/archive",

    /**
     * `{ count }` → RecentSpecsView. The specs most recently changed, from
     * every workspace that is not archived - the start page's "Recent
     * specs". A folder that cannot be read is left out.
     */
    sddRecent: "/api/sdd/recent",

    /**
     * `{ workspace, folder?, spec }` → `{ sessions: SpecSessionView[] }`.
     * Every session the spec's phases have had, oldest first.
     */
    sddSessions: "/api/sdd/sessions",

    /**
     * `{ workspace, folder?, spec, phase? }` → SpecWidgetView or
     * `{ problem }`. What the widget over a phase chat shows: the spec's
     * phases and, for the chat's own `phase`, its document's changes and
     * open notes.
     */
    sddWidget: "/api/sdd/widget",

    /**
     * `{ workspace, folder?, spec, stageId }` → `{ chatId }` or
     * `{ problem }`. Starts a phase of the spec, as Start on the spec's
     * page does, and answers the new phase chat as soon as it is made.
     * The phase runs on after the answer.
     */
    sddStart: "/api/sdd/start",

    /**
     * `{ workspace, spec, action, phase?, text? }` → SpecCommandAnswer or
     * `{ problem }`. Runs one `>spec>NAME>action` typed in a message box
     * - see `shared/specPaths.ts` - and answers what the page does next.
     * The spec is found by name in any folder of the workspace. `text`:
     * for `next`, typed in the spec's box - the phase's first pass gets it.
     */
    sddCommand: "/api/sdd/command",

    /** `{}` → `{ evals: EvalRow[] }` or `{ problem }`. Every evaluation, newest first. */
    evalList: "/api/eval/list",

    /** `{ name }` → `{ eval: EvalView }`, `{}` when there is none by that name, or `{ problem }`. */
    evalGet: "/api/eval/get",

    /**
     * `{ name, folder, variants: EvalVariantAsk[], text, task? }` →
     * `{ eval: EvalView, sendProblem? }` or `{ problem }`. Makes the
     * evaluation and one copy of the folder per variant, then sends each
     * variant its one message: `text` (the message to all), with the
     * variant's own text under it. `task`: the saved task the text came
     * from - a `find` or `fix` task gets its closing lines added (how to
     * list the findings). `text` and `task` are kept with the evaluation.
     * `sendProblem`: the evaluation was made, but the message did not go -
     * Send to all on its page sends the kept one.
     */
    evalCreate: "/api/eval/create",

    /**
     * `{ name, onlyNew? }` → `{ ok: true }` or `{ problem }`. Sends the
     * kept message to all, each variant's own text under it. Each variant
     * gets one message, ever. Without `onlyNew` (Send to all): only while
     * no variant got its message - when the send at create did not go.
     * With it (Send to new variants): only to the variants that have not.
     */
    evalSend: "/api/eval/send",

    /**
     * `{}` → `{ tasks: EvalTask[], folder, problems }`. The saved tasks:
     * the person's own files first, then the built-in ones. `folder` is
     * where own task files go; `problems` says which files could not be read.
     */
    evalTasks: "/api/eval/tasks",

    /**
     * `{ name, variant: EvalVariantAsk }` → `{ eval: EvalView }` or
     * `{ problem }`. Adds one variant to an evaluation, with its own copy
     * of the folder from where the evaluation started. Nothing is sent to it.
     */
    evalVariantAdd: "/api/eval/variant/add",

    /** `{ name, variant }` → `{ ok: true }` or `{ problem }`. Stops the variant's turn, when one runs. */
    evalStop: "/api/eval/stop",

    /**
     * `{ name, variant }` → `{ eval: EvalView, sendProblem? }` or
     * `{ problem }`. Runs one variant again from the start: its old copy,
     * chat and numbers are thrown away, it gets a new copy from where the
     * evaluation started, and the kept message is sent to it alone.
     * Refused while it works, and before it had its message.
     * `sendProblem`: the new copy was made, but the message did not go -
     * Send to new variants sends it. It cannot be brought back.
     */
    evalVariantRetry: "/api/eval/variant/retry",

    /**
     * `{ name }` → `{ report: EvalReport }` or `{ problem }`. Every
     * variant's numbers, the files its copy differs in, and its size on disk.
     */
    evalReport: "/api/eval/report",

    /**
     * `{ name, variant?, note? }` → `{ eval: EvalView }` or `{ problem }`.
     * Saves the person's own pick and note. No `variant`: no pick.
     */
    evalPick: "/api/eval/pick",

    /**
     * `{ name }` → `{ ok: true }` or `{ problem }`. Deletes the evaluation:
     * every variant's copy, chat and saved values. Refused while a
     * variant is working. It cannot be brought back.
     */
    /**
     * `{ name, variant }` → `{ eval: EvalView }` or `{ problem }`.
     * Removes one variant: its session ends, then its copy, chat and saved
     * values go. Refused while it works, and for the last variant (delete
     * the evaluation instead). It cannot be brought back.
     */
    evalVariantRemove: "/api/eval/variant/remove",

    evalDelete: "/api/eval/delete"
} as const;

/** One saved task of the Evaluator: a message kept under a name - see evalTasks.ts. */
export interface EvalTask {

    /** Its file's name without `.md`, or a built-in task's name. */
    name: string;

    title: string;

    /**
     * `find`: look and report, change nothing. `fix`: find and fix. Both
     * get closing lines added when sent, which ask for the findings in
     * one form. Absent: the text is sent as it is.
     */
    kind?: "find" | "fix";

    /** The message, without the closing lines. */
    text: string;

    /** One of the person's own files. */
    own: boolean;
}

/** One problem a variant listed in its answer to a `find` or `fix` task. */
export interface EvalFinding {

    /** The path from the variant's folder, with forward slashes, as the agent wrote it. */
    file: string;

    /** 0: the agent named no single line. */
    line: number;

    severity?: "high" | "medium" | "low";

    problem: string;
}

/** One variant as the page asks for it - on the form, when adding one, when changing one. */
export interface EvalVariantAsk {

    /** No name on a new one: the evaluation's name and a number. */
    name?: string;

    runtime: string;

    model?: string;

    /** The agent's own mode, for a runtime that has modes. */
    mode?: string;

    /** How hard the model thinks, for a model that takes it. */
    effort?: string;

    /** Text sent to this variant only, under the message to all. */
    extra?: string;
}

/** One evaluation in the list of them. */
export interface EvalRow {

    name: string;

    folder: string;

    createdAt: number;

    variants: number;
}

/** One variant as the Evaluator page shows it. */
export interface EvalVariantView {

    name: string;

    /** Its session - the page shows it in a frame at `/?chat=<chatId>&column=1`. */
    chatId: string;

    runtime: string;

    /** Absent: the runtime's own default model. */
    model?: string;

    mode?: string;

    effort?: string;

    /** Text sent to this variant only, under the message to all. */
    extra?: string;

    /** The runtime's version when its message was sent, when the runtime said. */
    version?: string;

    addedAt: number;

    /** A message was sent to it: its setup can no longer be changed. */
    started: boolean;

    /** A turn is running. */
    working: boolean;
}

/** The person's own pick: which variant, and why. The Evaluator never picks one itself. */
export interface EvalPick {

    /** Absent: a note with no variant picked. */
    variant?: string;

    note: string;

    at: number;
}

/** One evaluation as its page shows it. */
export interface EvalView {

    name: string;

    /** The folder every variant started from a copy of. */
    folder: string;

    createdAt: number;

    /** In git: the commit every copy started from, shortened. */
    commit?: string;

    variants: EvalVariantView[];

    /**
     * The message to all, as typed when the evaluation was made, its saved
     * task, and the task's closing lines as they were then ("" for a task
     * with no kind) - every variant gets exactly this, one added later too.
     */
    sent?: { text: string; task?: string; closing?: string; at: number };

    pick?: EvalPick;
}

/** One kind of tool call in a turn: how many, how long in all, how many failed. */
export interface EvalToolReport {

    tool: string;

    calls: number;

    ms: number;

    failed: number;
}

/** One turn of a variant: one message sent, and what the agent did until it stopped. */
export interface EvalTurnReport {

    /** When it started. */
    at: number;

    /** How long it took. For a turn still running: so far. */
    ms: number;

    /** The part of `ms` spent inside tool calls. */
    toolMs: number;

    toolCalls: number;

    /** Tool calls the runtime said failed. */
    failed: number;

    /** Tool calls refused: outside the copy, or a write to memory or a connector. */
    refused: number;

    /** Calls to the model. Absent: the runtime does not say. */
    modelCalls?: number;

    /** Everything the model read, cache included. Absent: the runtime does not say. */
    inputTokens?: number;

    /** The part of `inputTokens` read from the cache. */
    cachedTokens?: number;

    outputTokens?: number;

    /** The model ids the runtime said it used, as it named them. Absent: it did not say. */
    models?: string[];

    /** What it charged, one row per unit. Empty: the runtime does not say. */
    cost: { amount: number; unit: string }[];

    /** By kind of call, the longest first. */
    tools: EvalToolReport[];

    /** Every tool call that ended, in the order they ended. `kind` is the row of `tools` it is counted under. */
    calls: { title: string; kind: string; ms: number; failed?: boolean }[];

    /**
     * The findings the agent listed in this turn's answer. Absent: its
     * answer has no list - it was not asked for one, or did not write
     * it. Empty: it wrote the list and found nothing.
     */
    findings?: EvalFinding[];

    /** The runtime wrote an error in this turn. */
    error?: boolean;

    /** Not ended yet. */
    running?: boolean;

    /** It did not end by itself: the person pressed Stop, or the turn failed. Absent: it finished. */
    ended?: "stopped" | "failed";
}

/** One file a variant's copy differs in from where it started. */
export interface EvalFileChange {

    path: string;

    status: "added" | "modified" | "deleted";
}

/** One variant in the report. */
export interface EvalVariantReport {

    name: string;

    turns: EvalTurnReport[];

    /** Absent: the folder is not in git, so nothing says what changed. */
    files?: EvalFileChange[];

    /** Why `files` could not be read. */
    filesProblem?: string;

    /** The size of its copy on disk. */
    bytes: number;
}

/** The Evaluator's report: numbers only. It never says which variant did better. */
export interface EvalReport {

    name: string;

    variants: EvalVariantReport[];

    /** Everything the evaluation keeps on disk: the copies, the chats, the saved values. */
    bytes: number;

    /**
     * A variant works, so the changed files and sizes were not counted
     * now - counting would slow it. They are the last count, or none.
     */
    paused?: boolean;
}

/** The most variants one evaluation holds. Three columns fit the page's smallest width; with more, the columns scroll sideways. */
export const EVAL_VARIANTS_MAX = 6;

/** The longest a variant's extra text or the pick's note is. */
export const EVAL_TEXT_MAX = 4000;

/**
 * An evaluation's or a variant's name: letters, digits, `-` and `_`, up
 * to 60, starting with a letter or digit. Safe as a folder name, a git
 * ref part and an address part.
 */
export const EVAL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;

// -------------------------------------------------------------------
// Connectors - the shapes connectors/config.ts reads
// from settings.json, shared with the page.
// -------------------------------------------------------------------

export type ConnectorId = "ado" | "github";

/** Off, Read, or Read and write. */
export type ConnectorAccess = "off" | "read" | "write";

export interface AdoProject {

    org: string;

    project: string;
}

export interface AdoChoices {

    reach: AdoProject[];

    sources: Record<"workitems" | "queries" | "repos" | "pulls" | "builds" | "releases" | "wiki" | "testplans", ConnectorAccess>;
}

export interface GithubChoices {

    /** "owner" (every repo of that user or org) or "owner/repo". */
    reach: string[];

    sources: Record<"repos" | "files" | "pulls" | "issues" | "actions" | "releases" | "discussions" | "projects", ConnectorAccess>;
}

// -------------------------------------------------------------------
// Memory - short facts kept between sessions, in ~/.eesha/memory.db.
// See memory/Memory.ts.
// -------------------------------------------------------------------

/** Who gets a memory: every session, one workspace's sessions, or any session with one folder. */
export type MemoryLevel = "global" | "workspace" | "folder";

/** Who wrote a memory: an agent through the tools, or the person on the Memory page. */
export type MemoryAuthor = "ai" | "person";

export interface MemoryRow {

    id: number;

    level: MemoryLevel;

    /** Empty for global, the workspace's key, or the folder's key (see `folderKey`). */
    owner: string;

    /** A folder memory's folder as it was written, for showing. Empty otherwise. */
    place: string;

    title: string;

    text: string;

    author: MemoryAuthor;

    /** In ms. */
    created: number;

    updated: number;
}

/**
 * What the person chose for memory - `eesha.memory` in settings.json.
 * Machine wide, like every connector's choices.
 */
export interface MemoryChoices {

    /** Off: no session gets the memory. Read: sessions read it. Write: they also save, change and delete. */
    access: ConnectorAccess;

    /** The AI's save, change or delete asks the person first, every time. Off: it only shows a notice. */
    askOnSave: boolean;

    /**
     * Claude's own memory is turned off in Eesha Code's Claude sessions.
     * While memory is on, a Claude session starts only once this is true.
     */
    claudeMemoryOff: boolean;
}

/** One group on the Memory page: a level's memories under one owner. */
export interface MemoryGroup {

    level: MemoryLevel;

    owner: string;

    /** "Global", the workspace's name, or the folder's path. */
    label: string;

    /** A workspace that is archived or gone, or a folder that is not on disk now. */
    missing?: "archived" | "gone";

    memories: MemoryRow[];
}

/** The answer to every `API.memory*` route that changes or reads the page. */
export interface MemoryView {

    choices: MemoryChoices;

    groups: MemoryGroup[];

    /** Where a memory can be put: every workspace that is not archived, by key and name. */
    workspaces: { key: string; name: string }[];

    /** Every folder the workspaces and the recent list know, full paths. */
    folders: string[];
}

/** A memory as the Memory page sends it to be saved. `id`: change that one. */
export interface MemoryEdit {

    id?: number;

    level: MemoryLevel;

    /** The workspace's key, or the folder's full path. Not sent for global. */
    owner?: string;

    title: string;

    text: string;
}

/** The answer to `API.sessionInfo`. */
export interface SessionInfo {

    /**
     * The instruction files the session's folders have, full paths:
     * `.eesha/system.md` (every runtime) and `.eesha/kiro.md`
     * (`kiroOnly`: a Kiro runtime only) - see instructions.ts.
     */
    instructionFiles: { path: string; kiroOnly?: boolean }[];

    /** The MCP servers Eesha Code adds to the session itself: its connectors server while a connector is connected or memory is on. */
    sentServers: string[];
}

/** A GitHub owner or an ADO organization in the Connect window, with its repos or projects. */
export interface OfferedGroup {

    name: string;

    items: string[];
}

/** One card in the settings page's Connectors section. */
export interface ConnectorCard {

    id: ConnectorId;

    title: string;

    /** The CLI is on this machine. */
    cli: boolean;

    /** How to install the CLI, when it is not. */
    install?: string;

    /** Who the CLI is signed in as. */
    account?: string;

    /** The saved choices - absent when not connected. */
    config?: AdoChoices | GithubChoices;

    /** What the git remotes of the saved and recent folders point to: "org/project" or "owner/repo". */
    found: string[];

    /**
     * More offered in the Connect window under `found`, as groups with their
     * items. GitHub: the signed-in user and each of their organizations, with
     * its repos as "owner/repo" - the group itself is tickable, and an owner
     * covers all its repos. ADO: each organization the az sign-in belongs to,
     * with its projects as "org/project" - ticking the group ticks them all.
     */
    offered: OfferedGroup[];

    /** A sign-in is running now. */
    signingIn: boolean;
}

/** What the footer's version button shows: the version running, and the newest on npm. */
export interface UpdateCheckView {

    current: string;

    /** "npm": installed with npm install -g. "source": run from the repository. */
    kind: "npm" | "source";

    /** The newest on npm. Absent when npm could not be asked - see `problem`. */
    latest?: string;

    problem?: string;
}

/**
 * Sent with the hello for a few minutes after an upgrade started from the
 * page, so the page can say how it went. `at` tells one upgrade from the next.
 */
export interface UpgradedView {

    from: string;

    /** The version asked for; absent for a build from source. */
    to?: string;

    kind: "npm" | "source";

    problem?: string;

    at: number;
}

/**
 * Whether `latest` is newer than `current`: 1.2.3 against 1.2.4, the
 * three numbers first. A release is newer than its own pre-release
 * (1.2.3 beats 1.2.3-beta.1); two pre-releases of one version compare
 * as text.
 */
export function isNewerVersion(latest: string, current: string): boolean {

    const [mainA, preA] = latest.split("-", 2);
    const [mainB, preB] = current.split("-", 2);

    const a = mainA.split(".").map(Number);
    const b = mainB.split(".").map(Number);

    for (let at = 0; at < 3; at++)
        if ((a[at] ?? 0) !== (b[at] ?? 0))
            return (a[at] ?? 0) > (b[at] ?? 0);

    if (preA === preB)
        return false;

    if (!preA)
        return true;

    if (!preB)
        return false;

    return preA > preB;
}
