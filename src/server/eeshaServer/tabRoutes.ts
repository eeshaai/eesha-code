import * as fs from "fs";
import * as http from "http";
import * as path from "path";

import { providerIds } from "../../chat/aiChoice";
import { PICK_PREFIX } from "../../chat/ChatController";
import { newChatId } from "../../chat/chatRules";
import type { ToChatHost } from "../../shared/chatMessages";
import { serverAiEnv } from "../ServerChatHost";
import { EvalChatHost } from "../EvalChatHost";
import { SideChatHost } from "../SideChatHost";
import { gitReposIn, listFolders, workingFoldersHere } from "../folders";
import { isListAnswer, listAnswerText } from "../chatRowAsk";
import { chatEventsPath } from "../../core/events/eventFile";
import { readToolText } from "../../core/events/toolTexts";
import { writeLevel } from "../../chat/permissionLevels";
import { ALREADY_ANSWERED, API, folderKey, workspaceKey } from "../protocol";
import { windowLink } from "../../shared/windowAddress";
import { openAppWindow } from "../../core/process/appWindow";
import { checkFolders, isChatId, recentFolders, rememberFolders, writeSession } from "../sessions";
import { checkStartPick, sessionFolders, workspaceAt, workspaceByKey } from "../workspaces";
import { readServerSettings, sameFolder } from "../settings";
import type { EeshaServer } from "../EeshaServer";
import { endTab, questionChanged, send, tabOf } from "./tabChats";
import { sendJson, stringList } from "./replies";
import { VIEW_ID, openTab } from "./socket";
import { makeOwnBranch } from "./worktreeState";
import { sweepEmpty } from "./chatList";
import { samePath } from "./fileRoutes";
import { sideMessage } from "./sideRoutes";

/*
 * Requests a tab sends about its own session: messages, joining, folders, a new session, answers.
 */

/**
 * What a variant's column may not send: each starts a turn, changes the
 * one the variant had, or changes its setup. A variant gets one message
 * and its setup on the create page - a second one would spoil the comparison.
 */
export const EVAL_COLUMN_REFUSED: ReadonlySet<string> = new Set(["send", "newChat", "compact", "handover", "goBack", "setAiChoice"]);

export const EVAL_ONE_MESSAGE = "A variant gets one message and its setup when the evaluation is made. Its column only shows the run. To try something else, use Copy as new variant.";

/** The tab requests. EeshaServer's request switch sends them here. */
export async function tabRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.chat: {

            const entry = tabOf(server, body.view)?.chat;

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            const message = body.message as ToChatHost | undefined;

            if (!message || typeof message !== "object" || typeof message.type !== "string")
                return sendJson(response, 400, { problem: "Not a session message." });

            // An evaluation's variant gets its one message and its setup from the create page - never from its column.
            if (entry.host instanceof EvalChatHost && EVAL_COLUMN_REFUSED.has(message.type)) {

                const tab = tabOf(server, body.view);

                if (tab)
                    send(server, tab, { type: "eesha.note", text: EVAL_ONE_MESSAGE });

                return sendJson(response, 409, { problem: EVAL_ONE_MESSAGE });
            }

            if (entry.host instanceof SideChatHost) {

                const taken = sideMessage(entry.host.side.provider, message);

                if (!taken)
                    return sendJson(response, 409, { problem: "A side chat cannot do that." });

                entry.controller.receive(taken);

                return sendJson(response, 200, { ok: true });
            }

            entry.controller.receive(message);

            return sendJson(response, 200, { ok: true });
        }

        case API.join: {

            const stream = tabOf(server, body.stream);
            const view = typeof body.view === "string" ? body.view : "";
            const chatId = typeof body.chat === "string" ? body.chat : undefined;

            // A column rides on a page's own stream - never on another column's.
            if (!stream || stream.via)
                return sendJson(response, 409, { problem: "The page's stream is not open - reload the page." });

            // The same column again is fine; a page's own id is not a column's.
            if (!VIEW_ID.test(view) || (server.tabs.has(view) && !server.tabs.get(view)!.via))
                return sendJson(response, 400, { problem: "Bad view id." });

            if (chatId !== undefined && !isChatId(chatId))
                return sendJson(response, 400, { problem: "Bad session id." });

            openTab(server, { id: view, stream: stream.stream, via: stream, prompts: new Map() }, chatId);

            return sendJson(response, 200, { ok: true });
        }

        case API.leave: {

            const tab = tabOf(server, body.view);

            if (tab?.via)
                endTab(server, tab);

            return sendJson(response, 200, { ok: true });
        }

        case API.openWindow: {

            const link = windowLink(body.address, server.port, server.options.key);

            if (!link)
                return sendJson(response, 400, { problem: "Send an address of this page." });

            // Pages open in browser tabs (eesha.windows): the page opens a tab itself.
            if (server.windows === "tab")
                return sendJson(response, 200, { problem: "Pages open in browser tabs." });

            return sendJson(response, 200, openAppWindow(link) ? { ok: true } : { problem: "Could not open a window." });
        }

        case API.folders: {

            const folder = typeof body.path === "string" && body.path ? body.path : undefined;

            if (folder && !path.isAbsolute(folder))
                return sendJson(response, 400, { problem: "Not a full folder path." });

            const listing = await listFolders(folder, body.files === true);

            if (folder)
                return sendJson(response, 200, listing);

            // The top level: the drives, the folders used before, the
            // working folders, and the git repos in them.
            const recent = recentFolders(server.store);
            const working = workingFoldersHere(readServerSettings().workingFolders);
            const repos = (await gitReposIn(working)).filter(repo => !recent.some(one => sameFolder(one, repo)));

            return sendJson(response, 200, { ...listing, recent, repos, working });
        }

        case API.newSession: {

            // From a workspace's heading: its main folder, and the
            // rest of the workspace when it is one.
            const from = typeof body.folder === "string" && body.folder ? body.folder : undefined;
            const named = typeof body.workspace === "string" && body.workspace ? workspaceByKey(server.store, body.workspace) : undefined;
            const saved = from ? (named && folderKey(named.folders[0]!) === folderKey(from) ? named : workspaceAt(server.store, from)) : undefined;

            const checked = checkFolders(from ? sessionFolders(from, saved) : body.folders);

            if ("problem" in checked)
                return sendJson(response, 400, saved ? { problem: `${checked.problem}. Fix it with Edit workspace on the workspace's menu.` } : checked);

            // The start page's pickers. Only asked for the runtime
            // list when something was picked.
            const wanted = body.runtime !== undefined || body.model !== undefined || body.level !== undefined;
            const started = wanted ? checkStartPick(body, await providerIds(serverAiEnv(text => server.toAll({ type: "eesha.note", text })))) : { pick: {} };

            if ("problem" in started)
                return sendJson(response, 400, started);

            const chatId = newChatId(Date.now());

            // "Own branch" in a worktree workspace's start box: a branch of its own.
            const own = body.ownBranch === true && saved
                ? await makeOwnBranch(server, chatId, saved, checked.folders, typeof body.text === "string" ? body.text : "")
                : undefined;

            if (own && "problem" in own)
                return sendJson(response, 409, own);

            writeSession(chatId, {
                folders: own ? own.folders : checked.folders,
                scratch: false,
                ...(saved?.tempFolder ? { tempFolder: true } : {}),
                ...(saved ? { workspace: workspaceKey(saved) } : {}),
                ...(own ? { branch: own.branch } : {})
            });

            // The runtime and model picked on the start page, or else
            // the folder's saved ones, become this session's own pick,
            // as if picked in its compose box.
            const pick = started.pick.runtime
                ? { provider: started.pick.runtime, ...(started.pick.model ? { model: started.pick.model } : {}) }
                : saved?.runtime ? {
                    provider: saved.runtime,
                    ...(saved.model ? { model: saved.model } : {}),
                    ...(saved.model && saved.effort ? { effort: saved.effort } : {})
                } : undefined;

            if (pick)
                await server.store.update(PICK_PREFIX + chatId, pick);

            // A level is kept per runtime, as the compose box's picker keeps it.
            if (started.pick.level)
                await writeLevel(server.store, started.pick.level.runtime, started.pick.level.level);

            if (checked.folders.length)
                await rememberFolders(server.store, checked.folders);

            // A first message for the window that opens this session to send.
            const first = body.first as { text?: unknown; files?: unknown } | undefined;

            if (first && typeof first.text === "string" && first.text.trim())
                server.firstTexts.set(chatId, { text: first.text, files: stringList(first.files) ?? [] });

            sweepEmpty(server, chatId);

            return sendJson(response, 200, { chatId, ...(saved ? { workspace: workspaceKey(saved) } : {}) });
        }

        case API.setWorkspace: {

            const entry = tabOf(server, body.view)?.chat;

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            if (entry.controller.working)
                return sendJson(response, 409, { problem: "Still working - stop the agent first, then change the workspace." });

            const checked = checkFolders(body.folders);

            if ("problem" in checked)
                return sendJson(response, 400, checked);

            const before = entry.host.userFolders();

            const started = entry.controller.started;
            const scratch = entry.host.inScratch();

            // Once a runtime answered, the conversation is tied to the
            // folder it started in: a runtime finds its transcript by
            // that folder. Before that, anything goes.
            if (started && !scratch && !samePath(checked.folders[0], before[0]))
                return sendJson(response, 400, { problem: "The first folder is where this session's conversation started, so it stays first. Start a new session to work in another folder." });

            const unchanged = checked.folders.length === before.length && checked.folders.every((one, index) => samePath(one, before[index]));

            if (unchanged)
                return sendJson(response, 200, { ok: true });

            // A chat that got its conversation in scratch stays there.
            // A new first folder: the session is in that folder's
            // newest workspace from now on, or in none.
            const moved = !samePath(checked.folders[0], before[0]);
            const placed = moved ? (checked.folders[0] ? workspaceAt(server.store, checked.folders[0]) : undefined) : undefined;

            entry.host.setFolders(checked.folders, started && scratch, moved ? (placed ? workspaceKey(placed) : undefined) : entry.host.workspaceKey());

            if (checked.folders.length)
                await rememberFolders(server.store, checked.folders);

            // Only a conversation that exists needs reopening.
            if (started)
                await entry.controller.foldersChanged();

            server.chatChanged(entry.controller);

            return sendJson(response, 200, { ok: true });
        }

        // The Other sessions popup's Allow once or Deny, for a session
        // stopped on a permission card. The session is not opened.
        case API.answerAsk: {

            const { chatId, askId, answer } = body;

            if (!isChatId(chatId) || typeof askId !== "string" || !askId || !isListAnswer(answer))
                return sendJson(response, 400, { problem: "Send a session id, a question id and an answer: \"allow-once\" or \"deny\"." });

            const entry = [...server.chats].find(one => one.controller.chatId === chatId && one.controller.openAsk(askId));
            const open = entry?.controller.openAsk(askId);

            if (!entry || !open)
                return sendJson(response, 409, { problem: ALREADY_ANSWERED });

            // The same words the card on the session's own page sends.
            const text = listAnswerText(open.permission, answer);

            if (text === undefined)
                return sendJson(response, 400, { problem: "This one cannot be answered from here. Open the session to answer it." });

            const outcome = await entry.controller.answerOutside(askId, text);

            if (outcome === "gone")
                return sendJson(response, 409, { problem: ALREADY_ANSWERED });

            if (outcome !== "done")
                return sendJson(response, 502, { problem: outcome.problem });

            // A tab showing the chat has already done this. With no tab,
            // the answer line reaches no page, so the list is told here.
            questionChanged(server, entry);

            return sendJson(response, 200, { ok: true });
        }

        case API.reply: {

            const tab = tabOf(server, body.view);

            const id = typeof body.id === "number" ? body.id : undefined;

            const answer = id !== undefined ? tab?.prompts.get(id) : undefined;

            if (tab && id !== undefined && answer) {

                tab.prompts.delete(id);
                answer(typeof body.value === "string" ? body.value : undefined);
            }

            return sendJson(response, 200, { ok: true });
        }

        case API.firstText: {

            const asked = typeof body.chatId === "string" ? body.chatId : "";
            const first = server.firstTexts.get(asked);

            server.firstTexts.delete(asked);

            return sendJson(response, 200, first ? { first } : {});
        }

        case API.toolText: {

            const entry = tabOf(server, body.view)?.chat;

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            const chatId = typeof body.chatId === "string" ? body.chatId : "";
            const callId = typeof body.callId === "string" ? body.callId : "";
            const part = body.part === "input" || body.part === "output" ? body.part : undefined;
            const arg = typeof body.arg === "string" ? body.arg : undefined;

            // A chat of this tab's history, by its id: the id is made
            // safe as a file name, so it cannot point anywhere else.
            const events = chatId ? chatEventsPath(entry.host.historyKey(), chatId) : undefined;

            if (!events || !callId || !part || !fs.existsSync(events))
                return sendJson(response, 404, { problem: "That session is not here any more." });

            const text = readToolText(events, callId, part, arg);

            return sendJson(response, 200, text === undefined
                ? { problem: "The whole text of this tool call was not kept - only what the chat shows." }
                : { text });
        }
    }
}
