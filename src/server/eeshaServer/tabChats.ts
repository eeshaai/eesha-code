import { logger } from "../../core/logging/logger";
import { ChatController } from "../../chat/ChatController";
import type { ToChatView } from "../../shared/chatMessages";
import { ServerChatHost } from "../ServerChatHost";
import { EvalChatHost } from "../EvalChatHost";
import { evalOfChat } from "../evals";
import { FileWatch } from "../fileWatch";
import { RepoWatch } from "../git";
import { ChatInfo, ToPage, type Workspace, workspaceKey } from "../protocol";
import { readSession } from "../sessions";
import { sessionFolders, sessionWorkspace, workspaceByKey } from "../workspaces";
import type { EeshaServer } from "../EeshaServer";
import { evalStore } from "./evalRoutes";
import { sideBusy, sideEntry } from "./sideRoutes";

/*
 * Linking chats to tabs: which chat a tab shows, attaching, sending, and letting go.
 */

/** One browser tab's event stream. */
export interface Tab {

    /** Made by the page, new on every load. */
    id: string;

    /** Where this tab's messages go: its WebSocket, or its event stream (/events). A column's is its page's. */
    stream: TabStream;

    /**
     * The page whose stream carries this tab's messages - set for an
     * Evaluator column's frame, which opens no stream of its own (see
     * API.join). Its messages go out on that page's stream, marked with
     * this tab's id.
     */
    via?: Tab;

    chat?: ChatEntry;

    /** What the chat is drawn on while this tab shows it. */
    surface?: { post(message: ToChatView): void };

    /** Questions asked and not answered yet, by id. */
    prompts: Map<number, (value: string | undefined) => void>;

    /** Keeps the stream open. None on a column's tab: its page's stream has one. */
    ping?: ReturnType<typeof setInterval>;

    /** The git panel is open: its repositories are watched. */
    gitWatch?: RepoWatch;

    /** The files open in the tab's editor area, watched so they are read again when they change. */
    fileWatch?: FileWatch;

    /** The git panel's AI button is writing a message - this stops it. */
    gitJob?: { stop(): void };

    /** Failed command blocks being checked (Check with <model>), by the id the page gave - each stops its own. */
    checkJobs?: Map<string, { stop(): void }>;
}

/** One chat kept by the server - with a tab showing it, or waiting for one. */
export interface ChatEntry {

    controller: ChatController;

    host: ServerChatHost;

    tab?: Tab;

    /** Lets the chat go once nobody has looked at it for a while. */
    idle?: ReturnType<typeof setTimeout>;

    /** Whether a turn ran when the side chats were last sent - see `sideBusy`. */
    sideRunning?: boolean;

    /** The id of the open question the chat list was last told about - see `questionChanged`. */
    listedQuestion?: string;
}

/**
 * The open connection a page gets its messages on. Two kinds: a WebSocket
 * (/socket), which the page uses, and the older event stream (/events),
 * kept working as it was. Chrome counts an event stream in its 6
 * connections to one server; a WebSocket it does not.
 */
export interface TabStream {

    /** One message, as JSON. */
    send(json: string): void;

    /** Keeps the connection open, and finds one that died. */
    ping(): void;

    end(): void;
}

/**
 * How long a page's commands keep running after its stream ends. A
 * stream that comes back in time (the network blinked) keeps them; a
 * page that was closed or reloaded has them stopped.
 */
export const RUN_GRACE_MS = 30_000;

export function tabOf(server: EeshaServer, view: unknown): Tab | undefined {

    return typeof view === "string" ? server.tabs.get(view) : undefined;
}

/**
 * Where this tab's Git and Files views work: its session's folders, or,
 * with no session, the folders of the workspace the page shows - the
 * request's `pageWorkspace`, by its key: a workspace page's own, or the
 * one the start page's header shows. Its open worktree is in place of
 * its main folder, as a new session there gets. `entry`: the session,
 * when there is one. Nothing: neither, or a workspace that is not saved
 * or is archived.
 */
export function viewScope(server: EeshaServer, tab: Tab | undefined, body: Record<string, unknown>): { folders: string[]; entry?: ChatEntry; workspace?: string } | undefined {

    if (!tab)
        return undefined;

    if (tab.chat)
        return { folders: tab.chat.host.userFolders(), entry: tab.chat };

    const key = typeof body.pageWorkspace === "string" && body.pageWorkspace.length <= 4096 ? body.pageWorkspace : undefined;
    const workspace = key ? workspaceByKey(server.store, key) : undefined;

    if (!workspace || workspace.archived || !workspace.folders[0])
        return undefined;

    return { folders: sessionFolders(workspace.folders[0], workspace), workspace: workspaceKey(workspace) };
}

/** An agent is working where the scope's repositories are: its session's, or with no session any session of its workspace. */
export function workingIn(server: EeshaServer, scope: { entry?: ChatEntry; workspace?: string }): boolean {

    if (scope.entry)
        return scope.entry.controller.working;

    return [...server.chats].some(one => one.controller.working && one.host.workspaceKey() === scope.workspace);
}

/** The workspace of the session this tab shows, if it is in one. */
export function tabWorkspace(server: EeshaServer, view: unknown): Workspace | undefined {

    const host = tabOf(server, view)?.chat?.host;

    return host ? sessionWorkspace(server.store, host.workspaceKey(), host.userFolders()[0]) : undefined;
}

/** The chat kept for this id, or a new one for a chat that has folders saved. */
export function entryFor(server: EeshaServer, chatId: string): ChatEntry | undefined {

    for (const entry of server.chats)
        if (entry.controller.chatId === chatId)
            return entry;

    const saved = readSession(chatId);

    if (!saved)
        return sideEntry(server, chatId) ?? evalEntry(server, chatId);

    const host = new ServerChatHost(server, saved);
    const controller = new ChatController(host, chatId);

    host.bind(controller);

    const entry: ChatEntry = { controller, host };

    server.chats.add(entry);

    return entry;
}

// ---------------------------------------------------------------
// The Evaluator (see evals.ts)
// ---------------------------------------------------------------

/** A new chat for a variant of an evaluation, when the id is one's. It is kept and let go like any chat. */
export function evalEntry(server: EeshaServer, chatId: string): ChatEntry | undefined {

    const found = evalOfChat(chatId);

    if (!found)
        return undefined;

    const host = new EvalChatHost(server, found.saved, found.variant, evalStore(server, found.saved.name));
    const controller = new ChatController(host, chatId);

    host.bind(controller);

    const entry: ChatEntry = { controller, host };

    server.chats.add(entry);

    return entry;
}

// ---------------------------------------------------------------
// Background work (see background/Background.ts)
// ---------------------------------------------------------------

/** A chat this server holds now - never one opened for the asking. */
export function liveEntry(server: EeshaServer, chatId: string): ChatEntry | undefined {

    return [...server.chats].find(entry => entry.controller.chatId === chatId);
}

export function entryOf(server: EeshaServer, chat: ChatController): ChatEntry | undefined {

    for (const entry of server.chats)
        if (entry.controller === chat)
            return entry;

    return undefined;
}

/** Draws the chat in this tab. A tab that showed it before is told it moved. */
export function attach(server: EeshaServer, entry: ChatEntry, tab: Tab): void {

    const previous = entry.tab;

    if (previous && previous !== tab) {

        previous.chat = undefined;
        previous.surface = undefined;
        dropPrompts(server, previous);
        send(server, previous, { type: "eesha.moved" });
    }

    clearTimeout(entry.idle);
    entry.idle = undefined;

    const surface = {
        post: (message: ToChatView) => {

            send(server, tab, message);

            // A turn started or ended: the chat list shows which work.
            if (message.type === "busy") {

                server.toAll({ type: "eesha.listChanged" });

                sideBusy(server, entry, message.running);
            }

            // A question was answered: the list stops marking the chat.
            if (message.type === "log" && message.meta?.kind === "answer")
                questionChanged(server, entry);

            // A turn ended: the runtime may have named the chat (or
            // it has its first answer now), so the header and the
            // folder rules get the chat's details again.
            if (message.type === "busy" && !message.running)
                send(server, tab, { type: "eesha.chat", chat: infoOf(server, entry) });
        }
    };

    entry.tab = tab;
    tab.chat = entry;
    tab.surface = surface;

    entry.controller.attach(surface);

    // Which of its messages have a side chat, or can have one.
    server.sideChanged(entry.controller.chatId);

    // Seen now: the list stops marking it.
    if (server.unseen.delete(entry.controller.chatId))
        server.toAll({ type: "eesha.listChanged" });
}

/**
 * The chat list is read again when the chat's open question changed.
 * Lines drawn again on a reload never change it, so a long thread
 * drawn again does not make every tab read the list once per answer.
 * Told apart by id: the same words asked again are a new question,
 * and the row's `ask` must carry its new id.
 */
export function questionChanged(server: EeshaServer, entry: ChatEntry): void {

    const now = entry.controller.waitingAsk?.askId;

    if (now === entry.listedQuestion)
        return;

    entry.listedQuestion = now;

    server.toAll({ type: "eesha.listChanged" });
}

/** The tab's stream ended: its chat waits for another tab, for a while. */
export function endTab(server: EeshaServer, tab: Tab): void {

    clearInterval(tab.ping);

    tab.gitWatch?.close();
    tab.gitWatch = undefined;
    tab.fileWatch?.close();
    tab.fileWatch = undefined;
    tab.gitJob?.stop();

    for (const job of tab.checkJobs?.values() ?? [])
        job.stop();

    if (server.tabs.get(tab.id) === tab)
        server.tabs.delete(tab.id);

    // Its commands stop unless the same page is back by then.
    if (server.runs.has(tab.id))
        setTimeout(() => {

            if (!server.tabs.has(tab.id))
                server.runs.stopView(tab.id);

        }, RUN_GRACE_MS).unref();

    dropPrompts(server, tab);

    // A spec it showed keeps a running phase going, with no tab.
    server.sdd.tabGone(tab.id);

    const entry = tab.chat;

    if (entry && entry.tab === tab) {

        entry.controller.detach(tab.surface);
        entry.tab = undefined;
        waitForTab(server, entry);
    }

    tab.chat = undefined;
    tab.surface = undefined;

    // The columns this page's stream carried end with it. Each comes back by itself when the page's stream is
    // open again (see bridge.ts).
    for (const other of [...server.tabs.values()])
        if (other.via === tab)
            endTab(server, other);

    // A column's stream is its page's - that one stays open.
    if (tab.via)
        return;

    try {

        tab.stream.end();

    } catch {

        // Already gone.
    }
}

/**
 * Keeps a chat with no tab for `idleMs`, then lets it go - its
 * session ends, its file stays, and opening it again reopens the
 * conversation. A turn still running is waited for.
 */
export function waitForTab(server: EeshaServer, entry: ChatEntry): void {

    clearTimeout(entry.idle);

    entry.idle = setTimeout(() => {

        if (entry.tab)
            return;

        if (entry.controller.working)
            return waitForTab(server, entry);

        forget(server, entry);

    }, server.options.idleMs ?? 10 * 60_000);
}

export function forget(server: EeshaServer, entry: ChatEntry): void {

    clearTimeout(entry.idle);

    server.chats.delete(entry);

    void entry.controller.close().catch(error =>
        logger.warning(`Eesha Code: could not close session ${entry.controller.chatId}. ${(error as Error).message}`));
}

/** Backs out of every question the tab was asked - it can no longer answer. */
export function dropPrompts(server: EeshaServer, tab: Tab): void {

    for (const answer of tab.prompts.values())
        answer(undefined);

    tab.prompts.clear();
}

export function send(server: EeshaServer, tab: Tab, message: ToPage | ToChatView): void {

    // A column's message goes on its page's stream, marked with the column's id.
    const data = tab.via ? { type: "eesha.forView", view: tab.id, message } : message;

    try {

        tab.stream.send(JSON.stringify(data));

    } catch {

        // The tab went between the check and the write.
    }
}

export function infoOf(server: EeshaServer, entry: ChatEntry): ChatInfo {

    return {
        chatId: entry.controller.chatId,
        folders: entry.host.userFolders(),
        scratch: entry.host.inScratch(),
        started: entry.controller.started,
        title: entry.controller.title(),
        ...infoWorkspace(server, entry.host.workspaceKey()),
        ...(entry.host.spec() ? { spec: entry.host.spec() } : {})
    };
}

/** The session's workspace key, only while that workspace is in the list. */
export function infoWorkspace(server: EeshaServer, key: string | undefined): { workspace?: string } {

    return key && workspaceByKey(server.store, key) ? { workspace: key } : {};
}
