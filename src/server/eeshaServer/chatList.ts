import * as fs from "fs";
import * as http from "http";
import * as path from "path";

import { logger } from "../../core/logging/logger";
import { loadEngineSettings } from "../../core/settings/engineSettings";
import { aiChoiceMessage } from "../../chat/aiChoice";
import { PICK_PREFIX, TITLES_KEY } from "../../chat/ChatController";
import { forgetChat } from "../../chat/chatKeys";
import { listChats, searchChats } from "../../chat/chatHistory";
import { defaultRuntimeOf, startRuntime } from "../../chat/chatRules";
import { dropArtifacts } from "../artifacts";
import { serverAiEnv } from "../ServerChatHost";
import { CONNECTORS_SERVER_NAME } from "../connectors/mcpBridge";
import { INSTRUCTIONS_FOLDER } from "../instructions";
import { deleteInKiro, kiroSessionOf } from "../kiroList";
import { eeshaPath } from "../paths";
import { rowAsk } from "../chatRowAsk";
import { chatEventsPath } from "../../core/events/eventFile";
import { levelsOf } from "../../chat/permissionLevels";
import { AiOptions, ALIAS_LIMIT, API, ChatMark, ChatRow, folderKey, isChatMark, type KiroRow, SessionInfo, type WorkspaceWorktree, workspaceKey } from "../protocol";
import { removeMade } from "../sessionMade";
import { isChatId, readSession, removeSession, sessionIds, writeSession } from "../sessions";
import { defaultWorkspaceName, newWorkspaceId, readWorkspaces, saveWorkspace, workspaceAt, workspaceByKey } from "../workspaces";
import { finishWorktree } from "../worktrees";
import type { EeshaServer } from "../EeshaServer";
import { sendJson } from "./replies";
import { forget, tabOf, type ChatEntry } from "./tabChats";

/*
 * The chat list: its rows, marks and folder names, deleting rows, and Kiro's own rows.
 */

/** The longest text the chat search takes. */
export const SEARCH_LIMIT = 200;

/** In the store: the pinned and archived chats, chat id to "pinned" or "archived". */
export const MARKS_KEY = "eesha.marks";

/** In the store: the names given to folders, folder key (see `folderKey`) to alias. */
export const ALIASES_KEY = "eesha.aliases";

/** The most chats one delete from a folder's or a day's menu takes. */
export const DELETE_LIMIT = 5000;

/** The longest end of a delete question - `in 'api'`, sent by the page. */
export const WHERE_LIMIT = 200;

/** The chat list requests. EeshaServer's request switch sends them here. */
export async function chatListRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.chats: {

            const chats = chatRows(server);
            const workspaces = readWorkspaces(server.store);

            // Only folders the list already shows.
            const folders = new Set([
                ...chats.flatMap(row => row.folders[0] ? [folderKey(row.folders[0])] : []),
                ...workspaces.map(workspaceKey)
            ]);

            return sendJson(response, 200, { chats, aliases: aliases(server), workspaces, kiro: server.kiro.listed(folders) });
        }

        case API.openKiro: {

            const row = typeof body.sessionId === "string" ? server.kiro.row(body.sessionId) : undefined;

            if (!row)
                return sendJson(response, 404, { problem: "That Kiro session is not in the list any more. Reload the page." });

            try {

                const chatId = await server.kiro.open(row, (id, folders) => writeSession(id, { folders, scratch: false }));

                // On Kiro's runtime, under Kiro's name.
                await server.store.update(PICK_PREFIX + chatId, { provider: row.runtime });

                const titles = server.store.get<unknown>(TITLES_KEY);

                await server.store.update(TITLES_KEY, { ...(titles && typeof titles === "object" ? titles : {}), [chatId]: row.title });

                server.toAll({ type: "eesha.listChanged" });

                return sendJson(response, 200, { chatId });

            } catch (error) {

                return sendJson(response, 502, { problem: `Could not open the Kiro session: ${(error as Error).message}` });
            }
        }

        case API.deleteKiro:
        case API.renameKiro: {

            const entry = tabOf(server, body.view)?.chat;

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            const row = typeof body.sessionId === "string" ? server.kiro.row(body.sessionId) : undefined;

            if (!row)
                return sendJson(response, 404, { problem: "That Kiro session is not in the list any more. Reload the page." });

            const deleting = route === API.deleteKiro;

            if (deleting && row.working)
                return sendJson(response, 409, { problem: "Kiro says this session is working now. Stop it in Kiro first, then delete it." });

            // The question waits for the person; a note says when Kiro refused.
            void (deleting ? deleteKiroRow(server, entry, row) : renameKiroRow(server, entry, row));

            return sendJson(response, 200, { ok: true });
        }

        case API.aiOptions:
            return sendJson(response, 200, await aiOptions(server));

        case API.sessionInfo: {

            const entry = tabOf(server, body.view)?.chat;

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            // The same files, in the same order, that instructions.ts
            // reads when a session starts.
            const instructionFiles: SessionInfo["instructionFiles"] = [];

            for (const [name, kiroOnly] of [["system.md", false], ["kiro.md", true]] as const)
                for (const folder of entry.host.userFolders()) {

                    const file = path.join(folder, INSTRUCTIONS_FOLDER, name);

                    if (fs.existsSync(file))
                        instructionFiles.push({ path: file, ...(kiroOnly ? { kiroOnly } : {}) });
                }

            const info: SessionInfo = {
                instructionFiles,
                // What the last session got; before any, what one would get.
                sentServers: entry.host.sentServers ?? (server.connectors.serves(entry.host.session()) ? [CONNECTORS_SERVER_NAME] : [])
            };

            return sendJson(response, 200, info);
        }

        case API.workspaceName: {

            const folder = body.folder;
            const key = typeof body.key === "string" && body.key ? body.key : undefined;
            const name = typeof body.name === "string" ? body.name.trim() : undefined;

            if (typeof folder !== "string" || !path.isAbsolute(folder) || name === undefined)
                return sendJson(response, 400, { problem: "Send a full folder path and its name - empty to show the folder's own name." });

            if (name.length > ALIAS_LIMIT || /[\r\n]/.test(name))
                return sendJson(response, 400, { problem: `A name is one line of up to ${ALIAS_LIMIT} characters.` });

            // A workspace keeps its own name; any other folder an alias.
            const workspace = key ? workspaceByKey(server.store, key) : workspaceAt(server.store, folder);

            if (workspace)
                await saveWorkspace(server.store, { ...workspace, name: name || defaultWorkspaceName(workspace.folders[0]!, {}) });
            else
                await setAlias(server, folder, name);

            server.toAll({ type: "eesha.listChanged" });

            return sendJson(response, 200, { ok: true });
        }

        case API.deleteChats: {

            const entry = tabOf(server, body.view)?.chat;

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            const chatIds = body.chatIds;
            const where = body.where;

            // A row's own Delete: one session, named in the question.
            const one = body.row === true;

            if (!Array.isArray(chatIds) || !chatIds.length || chatIds.length > DELETE_LIMIT || !chatIds.every(isChatId)
                || (one && chatIds.length !== 1)
                || (!one && (typeof where !== "string" || !where.trim() || where.length > WHERE_LIMIT || /[\r\n]/.test(where))))
                return sendJson(response, 400, { problem: "Send the session ids to delete and where they are listed." });

            // Only chats the list shows - the question counts them.
            const listed = new Map(chatRows(server).map(row => [row.chatId, row]));
            const rows = [...new Set(chatIds)].flatMap(chatId => listed.get(chatId) ?? []);

            if (!rows.length)
                return sendJson(response, 404, { problem: "Those sessions are not here any more." });

            const question = one
                ? rowDeleteQuestion(rows[0]!)
                : deleteQuestion(
                    rows.length,
                    rows.filter(row => row.mark === "pinned").length,
                    rows.filter(row => row.mark === "archived").length,
                    (where as string).trim());

            // The question waits for the person; the chat says itself what came of it.
            void deleteRows(server, entry, rows, question);

            return sendJson(response, 200, { ok: true });
        }

        case API.exportChat: {

            const entry = tabOf(server, body.view)?.chat;

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            const exported = entry.controller.exportText();

            if (!exported)
                return sendJson(response, 400, { problem: "Nothing was said in this session yet, so there is nothing to export." });

            return sendJson(response, 200, exported);
        }

        case API.searchChats: {

            const query = body.query;

            if (typeof query !== "string" || query.length > SEARCH_LIMIT)
                return sendJson(response, 400, { problem: `Send the text to search for, up to ${SEARCH_LIMIT} characters.` });

            // Only chats the list shows: a file with no saved folders cannot be opened here.
            const hits = searchChats(undefined, query)
                .filter(hit => readSession(hit.id))
                .map(hit => ({ chatId: hit.id, line: hit.line }));

            return sendJson(response, 200, { hits });
        }

        case API.markChat: {

            const chatId = body.chatId;
            const mark = body.mark;

            if (!isChatId(chatId) || !(mark === null || isChatMark(mark)))
                return sendJson(response, 400, { problem: "Send a session id and a mark: \"pinned\", \"archived\" or null." });

            if (!readSession(chatId))
                return sendJson(response, 404, { problem: "This session is not here any more." });

            await setMark(server, chatId, mark);

            server.toAll({ type: "eesha.listChanged" });

            return sendJson(response, 200, { ok: true });
        }
    }
}

/** The chat list: every chat with a message and saved folders, newest first. */
export function chatRows(server: EeshaServer): ChatRow[] {

    const stored = server.store.get<unknown>(TITLES_KEY);
    const titles = stored && typeof stored === "object" ? stored as Record<string, unknown> : {};
    const marks = server.marks();
    const keys = new Set(readWorkspaces(server.store).map(workspaceKey));

    return listChats(undefined).flatMap(chat => {

        const saved = readSession(chat.id);

        if (!saved)
            return [];

        const named = titles[chat.id];
        const mark = marks[chat.id];

        const running = [...server.chats].find(entry => entry.controller.chatId === chat.id && entry.controller.working);
        const held = [...server.chats].find(entry => entry.controller.chatId === chat.id);

        // A question of our own question tool (Kiro) still waits after its turn ended - see `toolAsks.ts`.
        const question = running ? running.controller.waitingAsk : held?.controller.toolAsks.size ? held.controller.waitingAsk : undefined;
        const unseen = server.unseen.get(chat.id);
        const later = server.background.later(chat.id);

        return [{
            chatId: chat.id,
            title: typeof named === "string" ? named : chat.title,
            at: chat.at,
            folders: saved.folders,
            ...(saved.workspace && keys.has(saved.workspace) ? { workspace: saved.workspace } : {}),
            working: running !== undefined,
            ...(question !== undefined ? { waiting: question.text, ask: rowAsk(question) } : {}),
            ...(unseen ? { unseen } : {}),
            ...(later ? { later } : {}),
            ...(isChatMark(mark) ? { mark } : {}),
            ...(chat.provider ? { runtime: chat.provider } : {}),
            ...(saved.spec ? { spec: saved.spec } : {}),
            ...(saved.typed ? { typed: true as const } : {}),
            // Only a copy made by Go back works in another session's scratch folder.
            ...(saved.scratchOf ? { copyOf: saved.scratchOf } : {})
        }];
    });
}

/**
 * Every session an address can name: the listed ones, and the new ones
 * nobody wrote in yet. A new one is not listed, but it has its address
 * from the start - `/<workspace>/<id part>` with no name, as the page
 * writes it - so a reload of that address finds it.
 */
export function addressedChats(server: EeshaServer): Pick<ChatRow, "chatId" | "title" | "workspace" | "spec">[] {

    const rows = chatRows(server);
    const listed = new Set(rows.map(row => row.chatId));
    const keys = new Set(readWorkspaces(server.store).map(workspaceKey));

    const empty = sessionIds().filter(chatId => !listed.has(chatId)).flatMap(chatId => {

        const saved = readSession(chatId);

        return saved ? [{
            chatId,
            title: "",
            ...(saved.workspace && keys.has(saved.workspace) ? { workspace: saved.workspace } : {}),
            ...(saved.spec ? { spec: saved.spec } : {})
        }] : [];
    });

    return [...rows, ...empty];
}

/**
 * The runtimes on offer and each one's models, for the folder defaults
 * window - the same lists the compose box's pickers show.
 */
export async function aiOptions(server: EeshaServer): Promise<AiOptions> {

    const choice = await aiChoiceMessage(serverAiEnv(text => server.toAll({ type: "eesha.note", text })));

    let defaultRuntime: string | undefined;

    try {

        defaultRuntime = startRuntime(choice.providers, defaultRuntimeOf(await loadEngineSettings(undefined)));

    } catch {

        // A broken settings.json is reported on the settings page.
    }

    const models = Object.fromEntries(Object.entries(choice.models ?? {}).map(([runtime, list]) =>
        [runtime, list.map(model => ({
            id: model.id,
            ...(model.name ? { name: model.name } : {}),
            ...(model.disabled ? { disabled: true } : {}),
            ...(model.efforts?.length ? { efforts: [...model.efforts] } : {})
        }))]));

    const levels = levelsOf(server.store, choice.providers);

    const modes = Object.fromEntries(Object.entries(choice.modes ?? {}).map(([runtime, list]) =>
        [runtime, list.modes.map(mode => ({ id: mode.id, ...(mode.name ? { name: mode.name } : {}) }))]));

    return { runtimes: choice.providers, ...(defaultRuntime ? { defaultRuntime } : {}), models, ...(Object.keys(modes).length ? { modes } : {}), levels, connectors: server.connectors.linkPicks() };
}

/** The names given to folders: folder key to alias. */
export function aliases(server: EeshaServer): Record<string, string> {

    const stored = server.store.get<unknown>(ALIASES_KEY);

    if (!stored || typeof stored !== "object" || Array.isArray(stored))
        return {};

    return Object.fromEntries(Object.entries(stored).filter((one): one is [string, string] => typeof one[1] === "string" && one[1] !== ""));
}

/** Gives a folder an alias. Empty: the folder is shown by its own name again. */
export async function setAlias(server: EeshaServer, folder: string, alias: string): Promise<void> {

    const next = { ...aliases(server) };
    const key = folderKey(folder);

    if (alias)
        next[key] = alias;
    else
        delete next[key];

    await server.store.update(ALIASES_KEY, Object.keys(next).length ? next : undefined);
}

/** Pins or archives a chat. `null`: neither. A chat is never both - archiving a pinned chat unpins it. */
export async function setMark(server: EeshaServer, chatId: string, mark: ChatMark | null): Promise<void> {

    const next = { ...server.marks() };

    if (mark)
        next[chatId] = mark;
    else
        delete next[chatId];

    await server.store.update(MARKS_KEY, Object.keys(next).length ? next : undefined);
}

/**
 * Deletes after the question. When that leaves a folder with no
 * session in it, the question has a tick box to keep the folder in
 * the list.
 */
export async function deleteRows(server: EeshaServer, entry: ChatEntry, rows: readonly ChatRow[], question: string): Promise<void> {

    const offer = emptiedFolder(chatRows(server), rows, folder => workspaceAt(server.store, folder) !== undefined);

    entry.host.keepOffer = offer
        ? { folder: offer, label: `Keep '${defaultWorkspaceName(offer, aliases(server))}' in the list as a workspace, with no sessions` }
        : undefined;

    // The Kiro sessions they are on, read while their files are there.
    const kiro = new Map<string, { runtime: string; sessionId: string }>();

    for (const row of rows) {

        const found = await kiroSessionOf(row.chatId);

        if (found)
            kiro.set(row.chatId, found);
    }

    // Their open session branches, read while their files are there:
    // thrown away with them, and the question says so.
    const branches = new Map<string, WorkspaceWorktree>();

    for (const row of rows) {

        const branch = readSession(row.chatId)?.branch;

        if (branch?.state === "open")
            branches.set(row.chatId, branch);
    }

    const named = [...branches.values()].map(one => one.branch);
    const asked = named.length
        ? `${question} ${named.length === 1 ? `Its own branch ${named[0]} is` : `Their own branches ${named.join(", ")} are`} thrown away too, with ${named.length === 1 ? "its folder" : "their folders"}; the last commit is kept for 14 days.`
        : question;

    try {

        await entry.controller.deleteChats(rows.map(row => row.chatId), asked);

    } finally {

        // Asked or not - a busy session asks nothing - the offer goes.
        entry.host.keepOffer = undefined;
    }

    for (const [chatId, branch] of branches)
        if (!fs.existsSync(chatEventsPath(undefined, chatId))) {

            server.worktreeSetups.stop(chatId);

            try {

                await finishWorktree(branch, "discard");

            } catch (error) {

                server.toAll({ type: "eesha.note", text: `The session was deleted, but its branch ${branch.branch} was not removed: ${(error as Error).message} Remove its folder in Settings › Storage.` });
            }
        }

    if (branches.size)
        server.toAll({ type: "eesha.listChanged" });

    // Deleted in Kiro too - only those whose file
    // is gone: the person may have said no, or one was busy.
    const failed: string[] = [];

    for (const [chatId, session] of kiro)
        if (!fs.existsSync(chatEventsPath(undefined, chatId))) {

            const problem = await deleteInKiro(session);

            if (problem)
                failed.push(problem);
        }

    if (failed.length)
        server.toAll({ type: "eesha.note", text: `Deleted here, but Kiro kept ${failed.length === 1 ? "its copy" : `${failed.length} of its copies`}: ${failed[0]}` });
}

/** A Kiro row's own Delete: asks in this tab, then deletes it in Kiro. Nothing of Eesha Code's is touched. */
export async function deleteKiroRow(server: EeshaServer, entry: ChatEntry, row: KiroRow): Promise<void> {

    const answer = await server.ask(entry.controller, {
        kind: "confirm",
        text: `Delete the Kiro session '${row.title}'? It is deleted in Kiro itself and cannot be brought back.`,
        action: "Delete"
    });

    if (answer !== "Delete")
        return;

    try {

        await server.kiro.delete(row);

        server.toAll({ type: "eesha.listChanged" });

    } catch (error) {

        logger.warning(`Eesha Code: could not delete Kiro session ${row.sessionId}. ${(error as Error).message}`);

        server.toAll({ type: "eesha.note", text: `Kiro did not delete '${row.title}': ${(error as Error).message}` });
    }
}

/** A Kiro row's own Rename: asks for the name in this tab, then renames it in Kiro. */
export async function renameKiroRow(server: EeshaServer, entry: ChatEntry, row: KiroRow): Promise<void> {

    const answer = await server.ask(entry.controller, {
        kind: "text",
        title: "Rename Kiro session",
        value: row.title,
        text: "The new name is saved in Kiro itself."
    });

    const title = answer?.trim().replace(/\s+/g, " ");

    // Escape, empty or the same name: nothing changes.
    if (!title || title === row.title)
        return;

    try {

        await server.kiro.rename(row, title);

        server.toAll({ type: "eesha.listChanged" });

    } catch (error) {

        logger.warning(`Eesha Code: could not rename Kiro session ${row.sessionId}. ${(error as Error).message}`);

        server.toAll({ type: "eesha.note", text: `Kiro did not rename '${row.title}': ${(error as Error).message}` });
    }
}

export async function keepFolder(server: EeshaServer, folder: string): Promise<void> {

    if (workspaceAt(server.store, folder))
        return;

    const now = Date.now();
    const id = newWorkspaceId(server.store, folder, now);

    await saveWorkspace(server.store, { ...(id ? { id } : {}), created: now, name: defaultWorkspaceName(folder, aliases(server)), folders: [folder] });

    server.toAll({ type: "eesha.listChanged" });
}

/**
 * Removes the saved folders of chats nobody wrote a message in and no
 * tab shows - each new chat makes one, and most are left empty. `keep`
 * is never removed: the chat just made, or the one being opened. An
 * empty scratch folder goes too; one with anything in it stays.
 */
export function sweepEmpty(server: EeshaServer, keep: string): void {

    const used = new Set(listChats(undefined).map(chat => chat.id));

    for (const chatId of sessionIds()) {

        if (chatId === keep || used.has(chatId))
            continue;

        const entry = [...server.chats].find(one => one.controller.chatId === chatId);

        if (entry && (entry.tab || entry.controller.working))
            continue;

        if (entry)
            forget(server, entry);

        dropSaved(chatId);

        // A session made from a folder with defaults has a pick saved.
        void forgetChat(server.store, chatId);
    }
}

/**
 * What a delete from a folder's or a day's menu asks: how many chats,
 * where (`in 'api'`), and how many of them are pinned or archived - so
 * pinned chats are never deleted without the person being told.
 */
export function deleteQuestion(count: number, pinned: number, archived: number, where: string): string {

    if (count === 1)
        return `Delete the one session ${where}?${pinned ? " It is pinned." : archived ? " It is archived." : ""} It cannot be brought back.`;

    const marked = [
        ...(pinned ? [`${pinned} ${pinned === 1 ? "is" : "are"} pinned`] : []),
        ...(archived ? [`${archived} ${archived === 1 ? "is" : "are"} archived`] : [])
    ].join(" and ");

    return `Delete all ${count} sessions ${where}?${marked ? ` Of these, ${marked}.` : ""} They cannot be brought back.`;
}

/** A row's own Delete: the session by name, and whether it is pinned or archived. */
export function rowDeleteQuestion(row: Pick<ChatRow, "title" | "mark">): string {

    const marked = row.mark === "pinned" ? " It is pinned." : row.mark === "archived" ? " It is archived." : "";

    return `Delete '${row.title}'?${marked} Its thread cannot be brought back.`;
}

/**
 * The folder a delete leaves with no session in it: the first folder of
 * the sessions deleted, when they all share it and no other session
 * starts in it. Nothing for "No folder", for a folder added by hand (it
 * stays anyway), or for sessions in more than one folder.
 */
export function emptiedFolder(all: readonly ChatRow[], deleting: readonly ChatRow[], saved: (folder: string) => boolean): string | undefined {

    if (deleting.some(row => !row.folders[0]))
        return undefined;

    const folders = new Map(deleting.map(row => [folderKey(row.folders[0]!), row.folders[0]!] as const));

    if (folders.size !== 1)
        return undefined;

    const [[key, folder]] = [...folders];
    const gone = new Set(deleting.map(row => row.chatId));

    if (saved(folder) || all.some(row => !gone.has(row.chatId) && row.folders[0] !== undefined && folderKey(row.folders[0]) === key))
        return undefined;

    return folder;
}

/** Removes a chat's folder list, its scratch folder when that is empty, and moves its designs to the trash - see dropArtifacts. */
export function dropSaved(chatId: string): void {

    const artifactsOwner = readSession(chatId)?.scratchOf ?? chatId;

    removeSession(chatId);
    removeMade(chatId);

    if (isChatId(artifactsOwner))
        void dropArtifacts(artifactsOwner);

    try {

        fs.rmdirSync(eeshaPath("scratch", chatId));

    } catch {

        // Not there, or not empty - left alone.
    }
}
