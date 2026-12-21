import type { ChatSpecLink } from "../../shared/chatMessages";

/*
 * Chats and the chat list: a chat's info, its row, marks, Kiro rows, search hits and the new-session options.
 */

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
     * ms), and how many jobs run in it. The list's Waiting group shows it.
     */
    later?: { next?: number; jobs: number };

    /** Pinned: listed at the top. Archived: out of the list, under "Archived" at its foot. */
    mark?: ChatMark;

    /** The runtime of its last conversation, by id. Absent: none has started yet. */
    runtime?: string;

    /** A phase chat: the spec and phase SDD made it for. The list folds it under its spec. */
    spec?: ChatSpecLink;

    /** A phase chat somebody typed a message into. Only these show under Recent. */
    typed?: true;

    /**
     * A copy made by "Go back to here": the session it was copied from. A
     * copy of a copy names the first session. That session may be deleted.
     */
    copyOf?: string;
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

export interface AiOptions {

    runtimes: string[];

    /** The runtime a session with no pick of its own starts on. */
    defaultRuntime?: string;

    /** `efforts`: the effort levels the model takes, when it lists any. */
    models: Record<string, { id: string; name?: string; disabled?: boolean; efforts?: string[] }[]>;

    /** Each runtime's own modes, for a runtime that has them and whose list is known. */
    modes?: Record<string, { id: string; name?: string }[]>;

    /** Where a workspace's work item or issue can be picked from: each connector that is on, and where its list can start. */
    connectors?: { id: string; title: string; pick: { path: string[]; label: string }[] }[];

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
