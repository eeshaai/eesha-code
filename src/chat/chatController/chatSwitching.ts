import * as fs from "fs";

import { chatEventsPath } from "../../core/events/eventFile";
import { lastSession } from "../../core/events/runEvents";
import { removeToolTexts } from "../../core/events/toolTexts";
import { logger } from "../../core/logging/logger";
import type { ChatSummary } from "../../shared/chatMessages";
import { listChats } from "../chatHistory";
import { OWNER, PICK_PREFIX, TITLES_KEY, type ChatController } from "../ChatController";
import { postAiChoice } from "./aiPick";

/*
 * Moving between chats: the history list, switching, renaming and deleting chats.
 */

/**
 * The history list: the chats. The chat on screen is listed even before its first message,
 * so the list always shows where you are.
 */
export function postHistory(controller: ChatController): void {

    const titles = controller.titles();

    const chats: ChatSummary[] = listChats(controller.host.historyKey()).map(chat => ({
        ...chat,
        ...(typeof titles[chat.id] === "string" ? { title: titles[chat.id] } : {}),
        ...(chat.id === controller.chatId ? { current: true } : {})
    }));

    if (!chats.some(chat => chat.current))
        chats.unshift({ id: controller.chatId, title: titles[controller.chatId] ?? "New session", at: Date.now(), current: true });

    controller.post({ type: "history", chats });
}

/**
 * Puts another chat on screen: its thread, and its own runtime pick.
 * The one left keeps its file; this program's hold on its session is
 * let go, and the runtime keeps the conversation to reopen later.
 *
 * Refused while a turn runs - the chat on screen is the one working.
 * A chat already on screen in another tab is put in front there
 * instead: one chat is never drawn twice.
 */
export async function switchTo(controller: ChatController, chatId: string): Promise<boolean> {

    if (chatId === controller.chatId)
        return true;

    const holder = controller.host.holder(chatId, controller);

    if (holder) {

        controller.host.show(holder);

        return false;
    }

    if (controller.busy) {

        controller.note("Still working - stop the agent first, then switch sessions.");

        return false;
    }

    // The last turn's changed files are still being listed into this
    // chat's file - see `ChatController.settled`.
    await controller.settled();

    // A turn may have started meanwhile.
    if (controller.busy) {

        controller.note("Still working - stop the agent first, then switch sessions.");

        return false;
    }

    const last = lastSession(controller.events.read(), OWNER);

    if (last && controller.host.sessions().get(last.sessionId))
        try {

            await controller.host.sessions().end(last.sessionId);

        } catch (error) {

            logger.warning(`Chat: could not stop session ${last.sessionId}. ${(error as Error).message}`);
        }

    controller.chatId = chatId;
    controller.events = controller.writerFor(chatId);

    await controller.host.changed(controller);

    controller.post({ type: "clearLog" });
    controller.post({ type: "chat", chatId });
    controller.replay();

    await postAiChoice(controller);

    return true;
}

export async function renameChat(controller: ChatController, chatId: string): Promise<void> {

    const titles = controller.titles();
    const known = listChats(controller.host.historyKey()).find(chat => chat.id === chatId);

    const name = await controller.host.askText({
        title: "Rename session",
        value: titles[chatId] ?? known?.title ?? "",
        prompt: "Leave empty to go back to the first message as its name."
    });

    // Escape: nothing changes.
    if (name === undefined)
        return;

    const next = { ...titles };

    if (name.trim())
        next[chatId] = name.trim();
    else
        delete next[chatId];

    await controller.host.store.update(TITLES_KEY, next);

    controller.host.renamed(chatId);
    postHistory(controller);
}

/**
 * Deletes a chat's file for good, after asking. The runtime's own
 * transcript is not touched. Deleting the chat on screen sends the
 * tab to its workspace's page, or starts a new chat (see
 * `replaceDeleted`).
 */
export async function deleteChat(controller: ChatController, chatId: string): Promise<void> {

    if (chatId === controller.chatId && controller.busy)
        return controller.note("Still working - stop the agent first, then delete the session.");

    // Its file is still being written there.
    if (controller.host.holder(chatId, controller))
        return controller.note("That session is open in another tab. Close it there first, then delete it.");

    const known = listChats(controller.host.historyKey()).find(chat => chat.id === chatId);

    const title = controller.titles()[chatId] ?? known?.title ?? "this session";

    if (!await controller.host.confirm(`Delete '${title}'? Its thread cannot be brought back.`, "Delete"))
        return;

    const onScreen = chatId === controller.chatId;

    // The last turn's changed files are still being listed into the
    // file about to go - see `ChatController.settled`.
    if (onScreen)
        await controller.settled();

    // Its runtime session ends while its file still says which one it is.
    if (onScreen)
        await controller.letGo();

    let problem: string | undefined;

    try {

        fs.rmSync(chatEventsPath(controller.host.historyKey(), chatId), { force: true });

        // And the whole texts of its tool calls, kept beside it.
        removeToolTexts(chatEventsPath(controller.host.historyKey(), chatId));

    } catch (error) {

        problem = (error as Error).message;
    }

    if (onScreen)
        await replaceDeleted(controller, problem === undefined);

    if (problem !== undefined)
        return controller.fail(`Could not delete the session: ${problem}`);

    controller.host.deleted(chatId);

    const titles = { ...controller.titles() };

    delete titles[chatId];

    await controller.host.store.update(TITLES_KEY, titles);
    await controller.host.store.update(PICK_PREFIX + chatId, undefined);

    postHistory(controller);
}

/**
 * Deletes several chats for good after one question - all the chats
 * of a folder, or of one day in it, in the chat list.
 * `question` is what the person is asked. Nothing is deleted when any
 * of them is working or open in another tab. Chats
 * already gone are left out. Public so the server can delete many at
 * once; the chat's own view only deletes one at a time.
 */
export async function deleteChats(controller: ChatController, chatIds: readonly string[], question: string): Promise<void> {

    const known = listChats(controller.host.historyKey());
    const wanted = [...new Set(chatIds)].filter(chatId => known.some(chat => chat.id === chatId));

    if (!wanted.length)
        return controller.note("Those sessions are gone - they may have been deleted in another tab.");

    if (refuseBusy(controller, wanted, known))
        return;

    if (!await controller.host.confirm(question, "Delete"))
        return;

    // Checked again: one may have been opened or started while the question was up.
    if (refuseBusy(controller, wanted, known))
        return;

    const onScreen = wanted.includes(controller.chatId);

    // As for one chat.
    if (onScreen)
        await controller.settled();

    // Its runtime session ends while its file still says which one it is.
    if (onScreen)
        await controller.letGo();

    const deleted: string[] = [];
    const failed: string[] = [];

    for (const chatId of wanted) {

        try {

            fs.rmSync(chatEventsPath(controller.host.historyKey(), chatId), { force: true });
            removeToolTexts(chatEventsPath(controller.host.historyKey(), chatId));

        } catch (error) {

            failed.push((error as Error).message);

            continue;
        }

        deleted.push(chatId);
        controller.host.deleted(chatId);
    }

    // As for one chat.
    if (onScreen)
        await replaceDeleted(controller, failed.length === 0);

    const titles = { ...controller.titles() };

    for (const chatId of deleted)
        delete titles[chatId];

    await controller.host.store.update(TITLES_KEY, titles);

    for (const chatId of deleted)
        await controller.host.store.update(PICK_PREFIX + chatId, undefined);

    if (failed.length)
        controller.fail(`Could not delete ${failed.length} of the ${wanted.length} sessions: ${failed[0]}`);

    postHistory(controller);
}

/**
 * The chat on screen was deleted. `clean`: everything asked was
 * deleted - a chat in a workspace then sends its tab to the
 * workspace's page (see `ChatHost.leaveDeleted`). Otherwise a new
 * chat takes its place on screen, and says what could not be deleted.
 *
 * Either way this moves on to a new chat, so nothing is written into
 * the deleted file again. With the tab gone it is drawn nowhere, and
 * goes as every chat with nothing said goes.
 */
export async function replaceDeleted(controller: ChatController, clean: boolean): Promise<void> {

    if (clean)
        controller.host.leaveDeleted?.();

    await controller.newChat();
}

/**
 * Before deleting several chats: when any of them is working or open
 * in another tab, says which and answers true -
 * nothing may be deleted then.
 */
export function refuseBusy(controller: ChatController, chatIds: readonly string[], known: readonly { id: string; title: string }[]): boolean {

    const busy = chatIds.filter(chatId => (chatId === controller.chatId && controller.busy) || controller.host.holder(chatId, controller));

    if (!busy.length)
        return false;

    const titles = controller.titles();

    const names = busy
        .slice(0, 5)
        .map(chatId => `'${titles[chatId] ?? known.find(chat => chat.id === chatId)?.title ?? chatId}'`)
        .join(", ") + (busy.length > 5 ? ` and ${busy.length - 5} more` : "");

    controller.note(busy.length === 1
        ? `Nothing was deleted. ${names} is working or open in another tab - stop it or close it there first.`
        : `Nothing was deleted. ${busy.length} of the sessions are working or open in another tab: ${names}. Stop them or close them there first.`);

    return true;
}
