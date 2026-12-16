import * as fs from "fs";
import * as http from "http";

import { pickOf } from "../../chat/chatController/aiPick";
import { findPrompt, sentText } from "../../chat/chatController/goBack";
import { ChatController, OWNER, PICK_PREFIX, TOOLSET_PREFIX } from "../../chat/ChatController";
import { newChatId } from "../../chat/chatRules";
import { copyClaudeConversation, cutsClaude, deleteClaudeConversation } from "../../core/agent/providers/claudeRewind";
import { copyKiroConversation, isKiroV3 } from "../../core/agent/providers/kiroSessions";
import { parseEvents } from "../../core/events/runEvents";
import { toolTextsFolder } from "../../core/events/toolTexts";
import { logger } from "../../core/logging/logger";
import { loadEngineSettings } from "../../core/settings/engineSettings";
import type { PromptRef, ToChatHost } from "../../shared/chatMessages";
import type { EeshaServer } from "../EeshaServer";
import { FileStore } from "../fileStore";
import { deleteInKiro } from "../kiroList";
import { API, type SideChatRow } from "../protocol";
import { isChatId, readSession } from "../sessions";
import { SideChatHost } from "../SideChatHost";
import { firstHeld, isPrompt, passingCopies, readSides, type SavedSideChat, SIDE_TEXT_LIMIT, sideEventsPath, sideOfChat, sideStateFile, writeSides } from "../sideChats";
import { dropEntry } from "./evalVariants";
import { sendJson } from "./replies";
import { liveEntry, send, tabOf, waitForTab, type ChatEntry } from "./tabChats";

/*
 * Side chats (docs/phase-2/7-side-chat.md): making one from a message, telling the session's page which there are, and deleting them.
 */

/**
 * The agent mode a side chat runs in. Kiro: its own read-only one, the one
 * that can search with no command. Claude: the usual one, because its Plan
 * mode tells it to write a plan; it gets only tools that read instead.
 * Our check refuses writes too, whatever the mode.
 */
function sideMode(provider: string): string {

    return cutsClaude(provider) ? "default" : "plan";
}

/** What a side chat's page may send. Everything else - go back, handover, compact, a new chat - is refused. */
const SIDE_TAKES: ReadonlySet<string> = new Set([
    "ready", "send", "answer", "cancel", "stopCommand", "setAiChoice", "refreshModels", "searchFiles", "searchPaths", "open", "openContextFile", "signInMcp"
]);

/** The two requests about side chats. EeshaServer's request switch sends them here. */
export async function sideRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    const entry = tabOf(server, body.view)?.chat;

    if (!entry || entry.host instanceof SideChatHost)
        return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

    const mainId = entry.controller.chatId;

    if (route === API.sideDelete) {

        const side = readSides(mainId).find(one => one.chatId === body.chatId);

        if (!side)
            return sendJson(response, 404, { problem: "That side chat is not here any more." });

        await dropSide(server, mainId, side);

        return sendJson(response, 200, { ok: true });
    }

    const prompt = body.prompt as Partial<PromptRef> | undefined;
    const part = body.part;

    if (!prompt || typeof prompt !== "object" || !Number.isInteger(prompt.index) || typeof prompt.text !== "string"
        || (part !== undefined && (typeof part !== "number" || !Number.isInteger(part) || part < 0))
        || typeof body.text !== "string" || typeof body.at !== "number")
        return sendJson(response, 400, { problem: "Send the message the side chat starts from." });

    const asked = {
        prompt: { index: prompt.index!, text: prompt.text },
        ...(part !== undefined ? { part } : {}),
        text: body.text.replace(/\s+/g, " ").trim().slice(0, SIDE_TEXT_LIMIT),
        at: body.at
    };

    // Two clicks while the copy is made: one side chat.
    const key = `${mainId} ${asked.prompt.index} ${part ?? ""}`;
    const making = server.sidesMaking.get(key) ?? openSide(server, entry, asked).finally(() => server.sidesMaking.delete(key));

    server.sidesMaking.set(key, making);

    const made = await making;

    return sendJson(response, "problem" in made ? 409 : 200, made);
}

/** The message's side chat, made when it has none. */
async function openSide(
    server: EeshaServer,
    main: ChatEntry,
    asked: { prompt: PromptRef; part?: number; text: string; at: number }
): Promise<{ chatId: string } | { problem: string }> {

    const { controller } = main;
    const mainId = controller.chatId;
    const { index } = asked.prompt;

    const there = readSides(mainId).find(one => one.index === index && one.part === asked.part);

    if (there)
        return { chatId: there.chatId };

    const cwd = controller.workspace;
    const held = controller.held();
    const found = findPrompt(controller, asked.prompt);

    if (!cwd || !held?.provider || !found)
        return { problem: "That message is not in this session any more. Reload the page and try again." };

    if (!await canCopy(held.provider))
        return { problem: "A side chat works only in a session on Kiro or Claude for now." };

    if (index < firstHeld(found.events))
        return { problem: "That message went to an earlier conversation, before a handover. Pick a later message." };

    const turnFrom = controller.turnFrom;

    if (turnFrom !== undefined && index >= turnFrom)
        return { problem: "The agent is still working on that message. Open the side chat once it is done, or from an earlier message." };

    const prompts = found.events.slice(found.position).filter(isPrompt).map(sentText);
    const running = turnFrom !== undefined ? Math.max(0, controller.promptCount() - turnFrom) : 0;

    const copy = cutsClaude(held.provider)
        ? await copyClaudeConversation(held.sessionId, cwd, prompts, running, `Side chat: ${controller.title()}`)
        : await copyKiroConversation(held.provider, held.sessionId, cwd, prompts, running, controller.settingsFolder);

    if ("problem" in copy)
        return copy;

    passingCopies.add(copy.sessionId);

    // Gone back or deleted while the copy was made: it is of no use.
    if (!readSession(mainId) || controller.chatId !== mainId || !findPrompt(controller, asked.prompt)) {

        await deleteCopy(held.provider, copy.sessionId);

        return { problem: "That message is not in this session any more." };
    }

    const side: SavedSideChat = {
        chatId: newChatId(Date.now()),
        index,
        ...(asked.part !== undefined ? { part: asked.part } : {}),
        text: asked.text,
        at: asked.at,
        provider: held.provider
    };

    const store = sideStore(server, mainId);
    const effort = pickOf(controller, mainId)?.effort;

    await store.update(PICK_PREFIX + side.chatId, {
        provider: held.provider, mode: sideMode(held.provider),
        ...(held.model ? { model: held.model } : {}),
        ...(effort ? { effort } : {})
    });

    // The tools the session has, so a side chat has no other ones.
    const tools = controller.host.store.get<unknown>(TOOLSET_PREFIX + mainId);

    if (tools !== undefined)
        await store.update(TOOLSET_PREFIX + side.chatId, tools);

    writeSides(mainId, [...readSides(mainId), side]);

    const entry = sideEntry(server, side.chatId);

    if (!entry)
        return { problem: "The side chat could not be saved." };

    // Its first message carries the copy on.
    entry.controller.events.session(OWNER, copy.sessionId, held.provider, held.model);

    waitForTab(server, entry);
    postSides(server, mainId);

    return { chatId: side.chatId };
}

/** Whether a runtime's conversation can be copied for a side chat: Kiro v3's and Claude's. */
async function canCopy(provider: string | undefined): Promise<boolean> {

    if (cutsClaude(provider))
        return true;

    try {

        return isKiroV3(await loadEngineSettings(undefined), provider);

    } catch {

        return false;
    }
}

function sideStore(server: EeshaServer, mainId: string): FileStore {

    let store = server.sideStores.get(mainId);

    if (!store) {

        store = new FileStore(sideStateFile(mainId));
        server.sideStores.set(mainId, store);
    }

    return store;
}

/** A side chat, kept and let go like any chat. Nothing: the id is not a side chat's, or its session is gone. */
export function sideEntry(server: EeshaServer, chatId: string): ChatEntry | undefined {

    const found = isChatId(chatId) ? sideOfChat(chatId) : undefined;
    const saved = found ? readSession(found.mainId) : undefined;

    if (!found || !saved)
        return undefined;

    const host = new SideChatHost(server, found.mainId, found.side, saved, sideStore(server, found.mainId));
    const controller = new ChatController(host, chatId);

    host.bind(controller);

    const entry: ChatEntry = { controller, host };

    server.chats.add(entry);

    return entry;
}

/**
 * What a side chat's page sent, as it may reach the chat. Nothing: refused.
 * A model pick keeps the runtime and the read-only mode, whatever was sent.
 */
export function sideMessage(provider: string, message: ToChatHost): ToChatHost | undefined {

    if (!SIDE_TAKES.has(message.type))
        return undefined;

    if (message.type !== "setAiChoice")
        return message;

    const model = message.pick?.model;
    const effort = message.pick?.effort;

    return {
        type: "setAiChoice",
        pick: {
            provider, mode: sideMode(provider),
            ...(typeof model === "string" && model ? { model } : {}),
            ...(typeof effort === "string" && effort ? { effort } : {})
        }
    };
}

/** A chat started or ended a turn: the page that marks its side chats, or marks it as one, is told. */
export function sideBusy(server: EeshaServer, entry: ChatEntry, running: boolean): void {

    // Sent several times while a turn starts.
    if (entry.sideRunning === running)
        return;

    entry.sideRunning = running;

    postSides(server, entry.host instanceof SideChatHost ? entry.host.mainId : entry.controller.chatId);
}

/** Tells the session's page its side chats and which messages can have one. No page: nothing is sent. */
export function postSides(server: EeshaServer, mainId: string): void {

    void sendSides(server, mainId).catch(error =>
        logger.warning(`Eesha Code: could not read the side chats of ${mainId}. ${(error as Error).message}`));
}

async function sendSides(server: EeshaServer, mainId: string): Promise<void> {

    const before = liveEntry(server, mainId);

    if (!before?.tab || !(readSession(mainId)))
        return;

    const on = await canCopy(before.controller.held()?.provider);

    // Read after the wait, so the newest send says what is true now.
    const entry = liveEntry(server, mainId);

    if (!entry?.tab)
        return;

    const until = entry.controller.turnFrom;

    send(server, entry.tab, {
        type: "eesha.sideChats",
        sides: {
            chatId: mainId, on,
            from: firstHeld(entry.controller.events.read()),
            ...(until !== undefined ? { until } : {}),
            chats: readSides(mainId).map(side => rowOf(server, mainId, side))
        }
    });
}

function rowOf(server: EeshaServer, mainId: string, side: SavedSideChat): SideChatRow {

    const { provider: _provider, ...row } = side;

    return {
        ...row,
        ...(liveEntry(server, side.chatId)?.controller.working ? { working: true as const } : {}),
        ...(eventsOf(mainId, side.chatId).some(isPrompt) ? { said: true as const } : {})
    };
}

function eventsOf(mainId: string, chatId: string): ReturnType<typeof parseEvents> {

    try {

        return parseEvents(fs.readFileSync(sideEventsPath(mainId, chatId), "utf8"));

    } catch {

        return [];
    }
}

/** Stops and deletes one side chat: its history, its saved picks and the runtime's copy. */
async function dropSide(server: EeshaServer, mainId: string, side: SavedSideChat): Promise<void> {

    const copy = eventsOf(mainId, side.chatId).filter(event => event.kind === "session" && event.sessionId).at(-1);

    if (copy?.sessionId)
        passingCopies.add(copy.sessionId);

    // Ended first: a running turn's end writes to its history.
    const entry = liveEntry(server, side.chatId);

    if (entry) {

        const working = entry.controller.working;

        await dropEntry(server, entry);

        if (working)
            await Promise.race([entry.controller.idle(), new Promise(resolve => setTimeout(resolve, STOP_WAIT_MS))]);
    }

    const events = sideEventsPath(mainId, side.chatId);

    fs.rmSync(events, { force: true });
    fs.rmSync(toolTextsFolder(events), { recursive: true, force: true });

    const left = readSides(mainId).filter(one => one.chatId !== side.chatId);

    if (left.length) {

        await sideStore(server, mainId).update(PICK_PREFIX + side.chatId, undefined);
        await sideStore(server, mainId).update(TOOLSET_PREFIX + side.chatId, undefined);

    } else
        server.sideStores.delete(mainId);

    writeSides(mainId, left);

    postSides(server, mainId);

    if (copy?.sessionId)
        await deleteCopy(copy.provider ?? side.provider, copy.sessionId);
}

/** Deletes a side chat's conversation in the runtime's own store. A failure is logged. */
async function deleteCopy(provider: string, sessionId: string): Promise<void> {

    if (!cutsClaude(provider)) {

        await deleteInKiro({ runtime: provider, sessionId });

        return;
    }

    try {

        await deleteClaudeConversation(sessionId);

    } catch (error) {

        logger.warning(`Eesha Code: could not delete Claude conversation ${sessionId}. ${(error as Error).message}`);
    }
}

/** How long a stopped turn gets to end before its side chat's files are removed. */
const STOP_WAIT_MS = 5000;

/** Deletes side chats one after the other: each writes the same file. */
async function dropThese(server: EeshaServer, mainId: string, sides: readonly SavedSideChat[]): Promise<void> {

    for (const side of sides)
        try {

            // eslint-disable-next-line no-await-in-loop
            await dropSide(server, mainId, side);

        } catch (error) {

            logger.warning(`Eesha Code: could not delete side chat ${side.chatId}. ${(error as Error).message}`);
        }
}

/** The session was deleted: its side chats go too. */
export function dropSides(server: EeshaServer, mainId: string): Promise<void> {

    return dropThese(server, mainId, readSides(mainId));
}

/** The session went back: the side chats of the messages it lost go. */
export function sideWentBack(server: EeshaServer, mainId: string): void {

    const left = liveEntry(server, mainId)?.controller.promptCount();

    if (left !== undefined)
        void dropThese(server, mainId, readSides(mainId).filter(side => side.index >= left));
}

/** For the go back question: how many side chats go. */
export function sideGoBackNote(mainId: string, index: number): string | undefined {

    const gone = readSides(mainId).filter(side => side.index >= index).length;

    return gone ? `${gone === 1 ? "1 side chat" : `${gone} side chats`} opened from the removed messages ${gone === 1 ? "is" : "are"} deleted too.` : undefined;
}
