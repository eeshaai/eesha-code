import { useState } from "react";

import type { ChatProgress } from "../../view/chat/ChatPane";
import type { LogEntry } from "../../view/templates/logEntry";
import type { AgentFile } from "../../view/chat/pendingChanges";
import type { ChatInfo, PromptRequest, SideChatsView, Workspace } from "../../server/protocol";
import { bridge } from "../bridge";
import type { GitAsk } from "../gitView";
import type { SddPlace } from "../workspacePick";
import type { Shown } from "./helpers";

/*
 * What the page knows of the session on screen, and which of its windows
 * are open. Only state here: what changes it is in the other files.
 */

/** The session on screen, as the server and the chat view say it. */
export function useSessionState() {

    /** The chat this page shows - the one the address names. None: the start page. */
    const [chatId, setChatId] = useState(bridge.chatId);

    const [chat, setChat] = useState<ChatInfo | undefined>();

    const [unknown, setUnknown] = useState(false);
    const [moved, setMoved] = useState(false);
    const [prompts, setPrompts] = useState<{ id: number; prompt: PromptRequest }[]>([]);
    const [shown, setShown] = useState<Shown | undefined>();
    const [editing, setEditing] = useState(false);
    const [running, setRunning] = useState(false);

    /** The jobs and wakeups, the running turn and the changed files, as the chat says them - for the head and the drawer's counts. */
    const [progress, setProgress] = useState<ChatProgress>({ background: 0 });

    /** The word in front of the tab's title after a notice - "Done", "Question" - until the page is used again. */
    const [mark, setMark] = useState<string | undefined>();

    /** The Session details window, opened from the ⋯ menu at the top of the agent pane, and where the chat view draws into it. */
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [detailsBody, setDetailsBody] = useState<HTMLElement | null>(null);

    /** Where the chat view draws every turn's changes (the AI changes view), the drawer's tabs Jobs and Logs, and its own footer items. */
    const [changesBody, setChangesBody] = useState<HTMLElement | null>(null);
    const [jobsBody, setJobsBody] = useState<HTMLElement | null>(null);
    const [logsBody, setLogsBody] = useState<HTMLElement | null>(null);
    const [footerBody, setFooterBody] = useState<HTMLElement | null>(null);

    /** The drawer's Run tab: where the chat draws a command picked with Watch in drawer. */
    const [runBody, setRunBody] = useState<HTMLElement | null>(null);

    /** The files this chat's turns changed, as full paths - the Files tree marks them. */
    const [agentFiles, setAgentFiles] = useState<AgentFile[]>([]);

    /** What was asked for each turn that changed files - over a turn's diff. */
    const [turnMessages, setTurnMessages] = useState<Record<string, string>>({});

    /** The session's side chats, and which of its messages can have one - see sideChats.ts. Nothing until the server says. */
    const [sides, setSides] = useState<SideChatsView | undefined>();

    /** The own log lines of the spec last in front: a command's output, why a phase did not start. The drawer's Logs tab shows them. */
    const [specLog, setSpecLog] = useState<LogEntry[]>([]);

    return {
        specLog, setSpecLog, sides, setSides, chatId, setChatId, chat, setChat, unknown, setUnknown, moved, setMoved, prompts, setPrompts, shown, setShown,
        editing, setEditing, running, setRunning, progress, setProgress, mark, setMark,
        detailsOpen, setDetailsOpen, detailsBody, setDetailsBody, changesBody, setChangesBody, jobsBody, setJobsBody,
        logsBody, setLogsBody, footerBody, setFooterBody, runBody, setRunBody,
        agentFiles, setAgentFiles, turnMessages, setTurnMessages
    };
}

/** The windows over the page that are open, and what each was opened for. */
export function useDialogs() {

    /**
     * The workspace window: `{}` adds a workspace, `{ editing }` changes
     * one, `{ next }` adds one like `next` for the next work item.
     */
    const [folderWindow, setFolderWindow] = useState<{ editing?: Workspace; next?: Workspace } | undefined>();

    /** The workspace whose Finish window is open. `chatId`: for that session's own branch, not the work item. */
    const [finishing, setFinishing] = useState<Workspace | undefined>();
    const [finishingSession, setFinishingSession] = useState<string | undefined>();

    /** The folder whose name is being asked for - with its workspace's key when it is one. */
    const [aliasFor, setAliasFor] = useState<{ folder: string; key?: string } | undefined>();

    /**
     * The New spec window is open - for a spec in `folder`, or in the main
     * folder when it has none. `place`: the workspace picked in the
     * Sessions section; without one, the page's own.
     */
    const [newSpecIn, setNewSpecIn] = useState<{ folder?: string; text?: string; place?: SddPlace } | undefined>();
    const [copyStyleOpen, setCopyStyleOpen] = useState(false);
    const [writeStyleOpen, setWriteStyleOpen] = useState(false);

    const [shortcuts, setShortcuts] = useState(false);

    /** The search window is open. */
    const [searching, setSearching] = useState(false);

    /** The find-a-file window is open. */
    const [findingFile, setFindingFile] = useState(false);

    /** A git step the footer's branch popup asked for: the Git view runs it (GitPane.tsx). */
    const [gitAsk, setGitAsk] = useState<GitAsk | undefined>();

    /** "Reveal in Files view" from the Git panel: the file the Files view shows. A new `at` asks again. */
    const [revealFile, setRevealFile] = useState<{ path: string; at: number } | undefined>();

    return {
        folderWindow, setFolderWindow, finishing, setFinishing, finishingSession, setFinishingSession, aliasFor, setAliasFor,
        newSpecIn, setNewSpecIn, copyStyleOpen, setCopyStyleOpen, writeStyleOpen, setWriteStyleOpen,
        shortcuts, setShortcuts, searching, setSearching, findingFile, setFindingFile, gitAsk, setGitAsk, revealFile, setRevealFile
    };
}
