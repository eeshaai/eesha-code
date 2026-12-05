import * as fs from "fs";
import * as http from "http";

import { providerIds } from "../../chat/aiChoice";
import { PICK_PREFIX, TITLES_KEY } from "../../chat/ChatController";
import { newChatId } from "../../chat/chatRules";
import { serverAiEnv } from "../ServerChatHost";
import { chatEventsPath } from "../../core/events/eventFile";
import { API, workspaceKey, worktreeOpen } from "../protocol";
import { checkFolders, readSession, writeSession } from "../sessions";
import { sessionFolders, workspaceByKey } from "../workspaces";
import { stampText } from "../background/Background";
import type { Schedule } from "../background/backgroundStore";
import { desktopNotice } from "../background/desktopNotice";
import { scheduleProblem, scheduleView } from "../background/scheduleApi";
import type { EeshaServer } from "../EeshaServer";
import { sendJson } from "./replies";
import { entryFor, liveEntry, waitForTab } from "./tabChats";
import { makeOwnBranch } from "./worktreeState";

/*
 * Background jobs: their requests, starting a job, and waking or telling a chat.
 */

/** The schedule requests. EeshaServer's request switch sends them here. */
export async function scheduleRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        // A workspace's schedules - see background/Background.ts.
        case API.schedules: {

            const key = typeof body.workspace === "string" ? body.workspace : "";

            return sendJson(response, 200, {
                on: server.backgroundFlag,
                schedules: server.background.schedules(key).map(one => scheduleView(one, server.background.nextOf(one)))
            });
        }

        case API.saveSchedule: {

            if (!server.backgroundFlag)
                return sendJson(response, 409, { problem: "Background work is off (the backgroundTasks feature flag)." });

            const workspace = typeof body.workspace === "string" ? workspaceByKey(server.store, body.workspace) : undefined;

            if (!workspace)
                return sendJson(response, 404, { problem: "That workspace is not here any more." });

            const key = workspaceKey(workspace);
            const checked = scheduleProblem(
                body.schedule, key,
                server.background.schedules(key).map(one => one.id),
                await providerIds(serverAiEnv(text => server.toAll({ type: "eesha.note", text }))));

            if ("problem" in checked)
                return sendJson(response, 400, checked);

            server.background.saveSchedule(checked.schedule);

            return sendJson(response, 200, { ok: true });
        }

        case API.removeSchedule:
            return typeof body.id === "string" && server.background.removeSchedule(body.id)
                ? sendJson(response, 200, { ok: true })
                : sendJson(response, 404, { problem: "That schedule is not here any more." });

        case API.runSchedule: {

            if (!server.backgroundFlag)
                return sendJson(response, 409, { problem: "Background work is off (the backgroundTasks feature flag)." });

            const ran = await server.background.runScheduleNow(typeof body.id === "string" ? body.id : "");

            return sendJson(response, "problem" in ran ? 409 : 200, ran);
        }
    }
}

/**
 * A wakeup's or a job's message, sent into a chat as a new turn. A
 * chat no tab shows is opened for it and let go once idle, as a phase
 * chat SDD drives is.
 */
export function wakeChat(server: EeshaServer, chatId: string, line: string, text: string, from: "ai" | "job", file?: string): "sent" | "busy" | "gone" {

    if (!readSession(chatId))
        return "gone";

    const entry = entryFor(server, chatId);

    if (!entry)
        return "gone";

    const started = entry.controller.wake(line, text, from, file);

    // Let go once idle - also when the message waits: a chat opened
    // just for it is not kept open if the message is later dropped.
    if (!entry.tab)
        waitForTab(server, entry);

    if (!started)
        return "busy";

    server.toAll({ type: "eesha.listChanged" });

    return "sent";
}

/** A line in a chat's thread, the chat shown or not. */
export function noteChat(server: EeshaServer, chatId: string, text: string): void {

    if (!readSession(chatId))
        return;

    const entry = entryFor(server, chatId);

    if (!entry)
        return;

    if (!entry.tab)
        waitForTab(server, entry);

    entry.controller.backgroundLine(text);
}

/**
 * The same line in several sessions' threads. A session with nothing
 * said in it yet is left out: a line would make it show in the list.
 */
export function noteSessions(server: EeshaServer, chatIds: readonly string[], text: string): void {

    for (const chatId of chatIds)
        if (fs.existsSync(chatEventsPath(undefined, chatId)))
            noteChat(server, chatId, text);
}

/** A chat's wakeups or jobs changed: its strip, where a tab shows it, and the list. Nothing: a schedule did. */
export function backgroundChanged(server: EeshaServer, chatId: string | undefined): void {

    if (chatId === undefined)
        server.toAll({ type: "eesha.schedulesChanged" });
    else {

        const entry = liveEntry(server, chatId);

        if (entry?.tab)
            entry.controller.postBackground();
    }

    server.toAll({ type: "eesha.listChanged" });
}

/** Something the person should hear: a notice in every tab, or the computer's own notice when no tab is open. */
export function alert(server: EeshaServer, title: string, text: string): void {

    if (server.tabs.size)
        server.toAll({ type: "eesha.note", text: `${title}: ${text}` });
    else
        desktopNotice(`Eesha Code: ${title}`, text);
}

/**
 * A schedule's run: a new session in its workspace, as New session
 * there makes one - the workspace's folders, its runtime and model
 * unless the schedule picked others - sent the schedule's message
 * with `line` above it. Let go once idle; the list shows it.
 */
export async function startSchedule(server: EeshaServer, schedule: Schedule, line: string): Promise<{ chatId: string } | { problem: string }> {

    const workspace = workspaceByKey(server.store, schedule.workspace);

    if (!workspace)
        return { problem: "Its workspace is not here any more." };

    if (workspace.archived)
        return { problem: `${workspace.name} is archived.` };

    const checked = checkFolders(sessionFolders(workspace.folders[0]!, workspace));

    if ("problem" in checked)
        return { problem: `${checked.problem}. Fix it with Edit workspace on the workspace's menu.` };

    const now = Date.now();
    const chatId = newChatId(now);

    // In a worktree workspace each run gets a branch of its own, unless the schedule says otherwise.
    const own = worktreeOpen(workspace.worktree) && !schedule.sharedFolder
        ? await makeOwnBranch(server, chatId, workspace, checked.folders, schedule.name)
        : undefined;

    if (own && "problem" in own)
        return own;

    writeSession(chatId, {
        folders: own ? own.folders : checked.folders,
        scratch: false,
        ...(workspace.tempFolder ? { tempFolder: true } : {}),
        workspace: workspaceKey(workspace),
        ...(own ? { branch: own.branch } : {})
    });

    const pick = schedule.runtime
        ? { provider: schedule.runtime, ...(schedule.model ? { model: schedule.model } : {}) }
        : workspace.runtime ? {
            provider: workspace.runtime,
            ...(workspace.model ? { model: workspace.model } : {}),
            ...(workspace.model && workspace.effort ? { effort: workspace.effort } : {})
        } : undefined;

    if (pick)
        await server.store.update(PICK_PREFIX + chatId, pick);

    // Its name says which run it is: every run is sent the same message.
    const titles = server.store.get<unknown>(TITLES_KEY);

    await server.store.update(TITLES_KEY, { ...(titles && typeof titles === "object" ? titles : {}), [chatId]: `${schedule.name} - ${stampText(now)}` });

    const entry = entryFor(server, chatId);

    if (!entry)
        return { problem: "The new session could not be opened." };

    waitForTab(server, entry);

    entry.controller.wake(line, schedule.text, "schedule");

    server.toAll({ type: "eesha.listChanged" });

    return { chatId };
}
