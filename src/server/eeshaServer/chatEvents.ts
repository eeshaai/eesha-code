import { runLater } from "../../core/hooks/hooks";
import { ChatController } from "../../chat/ChatController";
import type { ChatNotice } from "../../chat/chatHost";
import { renameInKiro } from "../kiroList";
import { ToPage } from "../protocol";
import { workspaceByKey } from "../workspaces";
import { shellEnv } from "../shellEnv";
import { desktopNotice } from "../background/desktopNotice";
import type { EeshaServer } from "../EeshaServer";
import { entryOf, forget, infoOf, send, waitForTab, type ChatEntry } from "./tabChats";
import { chatRows, dropSaved, setMark } from "./chatList";
import { dropSides } from "./sideRoutes";

/*
 * What the server does when a chat tells it something: a notice, a new name, a delete, a move to a workspace page.
 */

export function renamed(server: EeshaServer, chatId?: string): void {

    for (const entry of server.chats)
        if (entry.tab)
            send(server, entry.tab, { type: "eesha.chat", chat: infoOf(server, entry) });

    server.toAll({ type: "eesha.listChanged" });

    // Renamed by the person: Kiro's copy takes the name too. The name the list shows, given or its own.
    if (chatId) {

        const title = chatRows(server).find(row => row.chatId === chatId)?.title;

        if (title)
            void renameInKiro(chatId, title);
    }
}

/** Starts the `turnEnd` or `asked` hooks for one notice. How each ends goes only to the log. */
export function noticeHooks(server: EeshaServer, entry: ChatEntry, notice: ChatNotice): void {

    const on = notice.kind === "ended" ? "turnEnd" : "asked";

    if (!server.hookList.some(hook => hook.on === on))
        return;

    const folder = entry.host.workspace();

    if (!folder)
        return;

    const workspace = entry.host.workspaceName();

    void runLater(server.hookList, on, {
        chatId: entry.controller.chatId,
        title: entry.controller.title(),
        ...(workspace ? { workspace } : {}),
        folder,
        runtime: entry.controller.held()?.provider ?? "unknown",
        env: shellEnv
    }, notice.kind === "ended" ? { outcome: notice.outcome } : { text: notice.text });
}

export function notify(server: EeshaServer, chat: ChatController, notice: ChatNotice): void {

    const message: ToPage = { type: "eesha.notify", chatId: chat.chatId, title: chat.title(), notice };

    const entry = entryOf(server, chat);

    // The person's turnEnd and asked hooks: started now, nobody waits for them.
    if (entry)
        noticeHooks(server, entry, notice);
    const tab = entry?.tab;

    if (tab)
        send(server, tab, message);
    else
        server.toAll(message);

    // No tab open at all - the browser is closed - so nobody sees the
    // page's notice. Background work can start a turn with nobody
    // there: the computer says it instead.
    if (!server.tabs.size && (notice.kind === "ended" || notice.kind === "asked"))
        desktopNotice(
            notice.kind === "asked" ? `Eesha Code: ${chat.title()} needs you` : `Eesha Code: ${chat.title()} ${notice.outcome === "failed" ? "failed" : "finished"}`,
            notice.kind === "asked" ? notice.text : "Open Eesha Code to see what it did.");

    // A chat with no tab ended its turn: the list marks it until a
    // tab opens it. Nobody may have heard the notice - no tab at all
    // was open, say.
    if (notice.kind === "ended" && !tab)
        server.unseen.set(chat.chatId, notice.outcome);

    if (entry)
        entry.listedQuestion = entry.controller.waitingAsk?.askId;

    // The list marks a chat that waits for an answer, or ended unseen.
    // With no tab on the chat, its "busy" never reaches the server, so
    // this is also what clears its "working" dot.
    server.toAll({ type: "eesha.listChanged" });
}

/**
 * A chat's file was deleted. Its folder list goes at once, so Back to
 * its address says the chat is not here.
 *
 * The chat deleted is never on screen: the chat refuses to delete
 * one shown in another tab, and the tab that deleted its own chat
 * shows a new one by now. One kept with no tab is let go.
 */
export function chatDeleted(server: EeshaServer, chatId: string): void {

    for (const entry of [...server.chats])
        if (entry.controller.chatId === chatId && !entry.tab && !entry.controller.working)
            forget(server, entry);

    dropSaved(chatId);

    // Its side chats go with it.
    void dropSides(server, chatId);

    server.unseen.delete(chatId);

    // Its wakeups go, and its jobs stop.
    server.background.chatGone(chatId);

    // Its shell ends.
    server.sessionShells.chatGone(chatId);

    // Its "This session" answers go with it.
    server.answers.removeChat(chatId);

    if (chatId in server.marks())
        void setMark(server, chatId, null);
}

export function toWorkspacePage(server: EeshaServer, chat: ChatController, workspace: string): void {

    const entry = entryOf(server, chat);
    const tab = entry?.tab;

    // An Evaluator column has no page of its own to move.
    if (!entry || !tab || tab.via || !workspaceByKey(server.store, workspace))
        return;

    send(server, tab, { type: "eesha.workspacePage", workspace });

    // The page makes a new stream for the workspace page. Until the
    // old one closes, nothing more of this chat is drawn on it.
    entry.controller.detach(tab.surface);
    entry.tab = undefined;
    tab.chat = undefined;
    tab.surface = undefined;

    waitForTab(server, entry);
}
