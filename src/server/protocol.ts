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

import type { EditorAreaChoice, ThemeChoice, WindowChoice } from "./protocol/settings";
import type { ChatInfo } from "./protocol/chats";
import type { UpgradedView } from "./protocol/updates";
import type { DiffFrom, ReviewFile } from "./protocol/git";
import type { SideChatsView } from "./protocol/sides";

export { type GitRepo, type GitFile, type GitOperation, type GitStatus, type GitBranch, type GitLists, type GitCommit, type GitGraphRefs, type GitCommitPage, type GitCommitFile, type GitCommitDetails, type DiffFrom, type ToolTextAsk, type GitDiffAsk, type GitDiff, type GitAction, type GitBlame, type GitBlameCommit, type ReviewFile } from "./protocol/git";
export { type EditorAreaChoice, type ThemeChoice, type WindowChoice, type SettingsView, type RuntimeToolsView, type HookView, type SettingsChange } from "./protocol/settings";
export { type ChatInfo, type ChatRow, type AskTool, type ListAnswer, type ChatRowAsk, ALREADY_ANSWERED, type KiroRow, type SearchHit, type ChatMark, folderKey, ALIAS_LIMIT, isChatMark, type AiOptions, type SessionInfo } from "./protocol/chats";
export { type Workspace, type WorkspaceWorktree, type WorktreeSetup, type WorktreeSetupView, type WorktreeFolderView, worktreeOpen, isWorktree, sessionBranchName, branchNameFor, type WorktreeOffer, type WorktreeView, type WorkspaceLink, linkWord, linkTag, workspaceKey, newestAt, placeKey, mainFolderOf, workFoldersOf } from "./protocol/workspaces";
export { type ScheduleView, type ScheduleAsk } from "./protocol/schedules";
export { type SpecRowView, type SpecListView, type SpecSort, type SpecPhaseView, type SpecPluginPage, type SpecWidgetDoc, type SpecWidgetNext, type SpecWidgetView, type SpecTreeRow, type SpecFolderView, type SpecExplorerView, type SpecOfFileView, type RecentSpecView, type RecentSpecsView, type SpecSessionView, type NewSpecOffers, type NativeOffer, type NewSpecAnswer, type NewSpecAsk, type CopyStylePlace, type CopyStyleOffers, type CopyStyleAsk, type WriteStyleAsk, type StyleChat, type WriteStyleAnswer, type StyleCheck } from "./protocol/sdd";
export { type FolderEntry, type FolderListing, type FileItem } from "./protocol/files";
export { API } from "./protocol/api";
export { type EvalTask, type EvalFinding, type EvalVariantAsk, type EvalRow, type EvalVariantView, type EvalPick, type EvalView, type EvalToolReport, type EvalTurnReport, type EvalFileChange, type EvalVariantReport, type EvalReport, EVAL_VARIANTS_MAX, EVAL_TEXT_MAX, EVAL_NAME } from "./protocol/evals";
export { type ConnectorAccess, type ConnectorChoices, type OfferedGroup, type ReachTexts, type ConnectorCard } from "./protocol/connectors";
export { type MemoryLevel, type MemoryAuthor, type MemoryRow, type MemoryChoices, type MemoryPick, type MemoryRuntime, type MemoryGroup, type MemoryView, type MemoryEdit } from "./protocol/memory";
export { type SideChatRow, type SideChatsView } from "./protocol/sides";
export { type UpdateCheckView, type UpgradedView, isNewerVersion } from "./protocol/updates";

/** Messages only the Eesha Code page knows. Every type starts with `eesha.`, so none clashes with a chat message. */
export type ToPage =

    /** The stream is open. Sent first, and again after every reconnect. `evals`: that flag is on. */
    | { type: "eesha.hello"; view: string; theme: ThemeChoice; fontSize: number; version: string; install: "npm" | "source"; chat?: ChatInfo; upgraded?: UpgradedView }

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

    /** The settings page, or the button in a tab row, moved the editor area. */
    | { type: "eesha.editorArea"; editorArea: EditorAreaChoice }


    /** A short notice - a toast. */
    | { type: "eesha.note"; text: string }

    /** A question the chat needs answered before it goes on: a line of text, or yes/no. */
    | { type: "eesha.prompt"; id: number; prompt: PromptRequest }

    /** A notice with one button. Nothing waits for it. The button, or closing it, is answered like a question (`API.reply`). */
    | { type: "eesha.offer"; id: number; text: string; action: string }

    /**
     * A connector sign-in printed a line, gave GitHub's one-time code,
     * or ended (`done`). Sent to every tab - the settings page shows it.
     */
    | { type: "eesha.connectorSignIn"; id: string; line?: string; code?: string; url?: string; done?: { ok: true; account?: string } | { problem: string } }

    /**
     * One changed file: before the turn against now - or, with `turn`,
     * against right after the turn. `before` absent: the turn added it.
     */
    | { type: "eesha.diff"; path: string; before?: string; after: string; binary?: boolean; turn?: true; from?: DiffFrom }

    /** Every file the last turn changed, for Review all. */
    | { type: "eesha.review"; files: ReviewFile[] }

    /**
     * A file's text, for a link in the thread. `asks`: a file outside the
     * workspace, a large one, or one only its own app shows - its tab asks
     * the person.
     */
    | { type: "eesha.file"; path: string; text?: string; problem?: string; asks?: true }

    /**
     * A design in this session's artifacts folder is new or changed: it
     * opens as a tab, or its tab draws it again. `show`: its link in the
     * thread was clicked, so its tab comes to the front.
     */
    | { type: "eesha.design"; path: string; show?: true }

    /** The designs in this folder have a new version: the end of the AI's turn kept them. */
    | { type: "eesha.designKept"; folder: string }

    /** The chat on this tab is another one now, or its folders or name changed. */
    | { type: "eesha.chat"; chat: ChatInfo }

    /** The side chats of the session this tab shows, and which of its messages can have one. Sent again at each change. */
    | { type: "eesha.sideChats"; sides: SideChatsView }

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

    /** A file open in the tab's editor area changed on disk: its tab reads it again. Only for the files the tab asked to watch (API.fileWatch). */
    | { type: "eesha.fileChanged"; path: string }

    /**
     * A command started from a Run button printed `text`, or ended
     * (`done`). Only to the tab that started it.
     */
    | { type: "eesha.run"; id: string; text?: string; done?: RunDone }

    /**
     * The session's shell (the drawer's Shell tab) printed `text`, or
     * ended. `at`: how many characters it had printed before this. Only to
     * the tab showing the session.
     */
    | { type: "eesha.shell"; id: string; at: number; text?: string; ended?: { code: number } }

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

/** The session's shell, as a page that opens its Shell tab gets it. */
export interface SessionShellView {

    /** New on every start. */
    id: string;

    /** Which shell: "PowerShell". */
    label: string;

    /** The folder it was started in. */
    folder: string;

    /** The size of its terminal now. */
    cols: number;
    rows: number;

    /** What it printed last. */
    text: string;

    /** How many characters it has printed since it started, `text` included. */
    at: number;

    /** It ended. */
    ended?: { code: number };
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

/** What a `eesha.notify` is about - the same shape as the chat's own `ChatNotice`. */
export type Notice =
    | { kind: "ended"; outcome: "done" | "failed" }
    | { kind: "asked"; text: string };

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
     * The AI asks to change something through a connector. `title`: the
     * connector's name, as the question says it.
     * Answered "allow"; anything else, or no answer, is a no.
     */
    | { kind: "write"; connector: string; title: string; tool: string; text: string };

/** After a confirm's action: its Keep tick box was left ticked. */
export const KEEP_FOLDER = "\nkeep folder";
