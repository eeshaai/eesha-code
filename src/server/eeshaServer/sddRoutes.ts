import * as http from "http";

import { TITLES_KEY } from "../../chat/ChatController";
import type { PhaseOwner } from "../../chat/chatHost";
import type { PhaseChat } from "../../sdd/panel/sddHost";
import type { SddPlace } from "../ServerSddHost";
import { newChatId } from "../../chat/chatRules";
import type { ChatSpecLink } from "../../shared/chatMessages";
import { API, type CopyStyleAsk, type NewSpecAsk, type WriteStyleAsk } from "../protocol";
import { placeProblem, specProblem } from "../sddSpecs";
import { NO_WORKSPACE_SPECS, specCommand, specPathReference, specPathRows } from "../sddPaths";
import type { PathMatch } from "../../shared/composeFiles";
import { isSpecAction } from "../../shared/specPaths";
import type { ToPanel } from "../../shared/sddMessages";
import { writeSession } from "../sessions";
import type { EeshaServer } from "../EeshaServer";
import { entryFor, tabOf, waitForTab } from "./tabChats";
import { sendJson, stringList } from "./replies";

/*
 * SDD requests, and the phase chat calls the SDD module makes.
 */

/** SDD's side of a phase chat - the spec's controller answers. */
export function phaseOwner(server: EeshaServer, chatId: string, workspace: string, link: ChatSpecLink): PhaseOwner | undefined {

    return server.sdd.ownerOf(chatId, workspace, link);
}

/**
 * The `>spec` rows of a session's message box. In no workspace: one
 * row that cannot be picked, saying specs are only in a workspace.
 */
export async function specPaths(server: EeshaServer, workspace: string | undefined, below: readonly string[], query: string): Promise<PathMatch[] | undefined> {

    return specPathRows(server.sdd, workspace, below, query);
}

/** What a `>spec>...` path in a sent message gives the agent. In no workspace: the problem that says why there is none. */
export async function specReference(server: EeshaServer, workspace: string | undefined, below: readonly string[]): Promise<{ line?: string; problem?: string } | undefined> {

    return workspace
        ? specPathReference(server.sdd, workspace, below)
        : { problem: NO_WORKSPACE_SPECS };
}

/**
 * A new phase chat: a normal session in the place's folders - the
 * spec's folder first - in its workspace, with the spec link saved
 * on it and the name SDD gave it. The session list hears of it.
 */
export async function newPhaseChat(server: EeshaServer, place: SddPlace, link: ChatSpecLink, title: string): Promise<string> {

    const chatId = newChatId(Date.now());

    writeSession(chatId, { folders: [...place.folders], scratch: false, workspace: place.key, spec: link });

    const titles = server.store.get<unknown>(TITLES_KEY);

    await server.store.update(TITLES_KEY, { ...(titles && typeof titles === "object" ? titles : {}), [chatId]: title });

    server.toAll({ type: "eesha.listChanged" });

    return chatId;
}

/**
 * A phase chat as SDD drives it, opened with no tab when none shows
 * it - it is let go once idle, like a chat whose tab closed. The
 * session list is told when a turn SDD hands it starts and ends:
 * with no tab, its busy lines reach nobody.
 */
export function phaseChat(server: EeshaServer, chatId: string): PhaseChat | undefined {

    const entry = entryFor(server, chatId);

    if (!entry)
        return undefined;

    if (!entry.tab)
        waitForTab(server, entry);

    const controller = entry.controller;

    return {
        chatId,
        get working() {

            return controller.working;
        },
        held: () => controller.held(),
        runOwned: async (call, check) => {

            const running = controller.runOwned(call, check);

            server.toAll({ type: "eesha.listChanged" });

            try {

                return await running;

            } finally {

                server.toAll({ type: "eesha.listChanged" });
            }
        },
        stop: () => controller.stop()
    };
}

/** A stopped plan waits on this phase chat, or no longer does: a tab showing it redraws its Resume button. */
export function resumeChanged(server: EeshaServer, chatId: string): void {

    for (const entry of server.chats)
        if (entry.controller.chatId === chatId && entry.tab)
            entry.controller.postResume();
}

/** The SDD module's requests. */
export async function sddApi(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    try {

        if (route === API.sdd) {

            const message = body.message as ToPanel | undefined;

            if (!message || typeof message !== "object" || typeof message.type !== "string")
                return sendJson(response, 400, { problem: "Not a spec message." });

            if (typeof body.view !== "string" || !server.sdd.receive(body.view, message))
                return sendJson(response, 409, { problem: "This tab shows no spec - reload the page." });

            return sendJson(response, 200, { ok: true });
        }

        if (route === API.sddCreate) {

            const made = await server.sdd.create(body as Partial<NewSpecAsk>);

            if (!("name" in made))
                return sendJson(response, "problem" in made ? 400 : 200, made);

            // A Kiro spec's first phase starts at once. Refused: the spec is made all the same, and its Start button is there.
            const home = server.sdd.placeAt(body.workspace, body.folder);
            const first = home ? await server.sdd.startFirst(home, made.name) : undefined;

            return sendJson(response, 200, { ...made, ...(first && ("chatId" in first ? { chatId: first.chatId } : { note: first.problem })) });
        }

        // New spec's connector picker - the compose
        // box's `>` rows, read only. Nothing here needs a workspace.
        if (route === API.sddPick) {

            const path = stringList(body.path);

            if (!path)
                return sendJson(response, 400, { problem: "Say which level to list." });

            return sendJson(response, 200, {
                rows: await server.connectors.search(path, typeof body.query === "string" ? body.query : "", { refresh: body.refresh === true })
            });
        }

        if (route === API.sddPickLink) {

            const path = stringList(body.path);

            if (!path?.length)
                return sendJson(response, 400, { problem: "Say which item." });

            const found = await server.connectors.item(path);

            if (!found?.line)
                return sendJson(response, 404, { problem: found?.problem ?? "Could not read that item." });

            return sendJson(response, 200, { line: found.line, ...(found.link ? { link: found.link } : {}) });
        }

        if (route === API.sddCopyStyle) {

            const done = await server.sdd.copyStyle(body as Partial<CopyStyleAsk>);

            return sendJson(response, "problem" in done ? 400 : 200, done);
        }

        if (route === API.sddWriteStyle) {

            const done = await server.sdd.writeStyle(body as Partial<WriteStyleAsk>);

            return sendJson(response, "problem" in done ? 400 : 200, done);
        }

        // The start page: specs from every workspace, so no one workspace.
        if (route === API.sddRecent) {

            if (typeof body.count !== "number" || !Number.isInteger(body.count) || body.count < 1)
                return sendJson(response, 400, { problem: "Say how many specs." });

            return sendJson(response, 200, await server.sdd.recent(body.count));
        }

        // SDD always runs in a workspace.
        const place = server.sdd.placeAt(body.workspace, body.folder);

        if (!place)
            return sendJson(response, 404, { problem: placeProblem(body.folder) });

        if (route === API.sddSpecs)
            return sendJson(response, 200, await server.sdd.list(place));

        if (route === API.sddExplorer)
            return sendJson(response, 200, await server.sdd.explorer(place));

        if (route === API.sddSessions) {

            if (typeof body.spec !== "string" || !body.spec)
                return sendJson(response, 400, { problem: "Say which spec." });

            return sendJson(response, 200, { sessions: server.sdd.sessions(place, body.spec) });
        }

        if (route === API.sddFileSpec) {

            if (typeof body.path !== "string" || !body.path)
                return sendJson(response, 400, { problem: "Say which file." });

            return sendJson(response, 200, await server.sdd.specOfFile(place.key, body.path));
        }

        if (route === API.sddWidget) {

            if (typeof body.spec !== "string" || !body.spec)
                return sendJson(response, 400, { problem: "Say which spec." });

            const widget = await server.sdd.widget(place, body.spec, typeof body.phase === "string" && body.phase ? body.phase : undefined);

            return widget
                ? sendJson(response, 200, widget)
                : sendJson(response, 404, { problem: `There is no spec '${body.spec}' in ${place.mainFolder}.` });
        }

        if (route === API.sddCommand) {

            if (typeof body.spec !== "string" || !body.spec)
                return sendJson(response, 400, { problem: "Say which spec." });

            if (typeof body.action !== "string" || !isSpecAction(body.action))
                return sendJson(response, 400, { problem: "That is not something a spec does from the message box." });

            const done = await specCommand(
                server.sdd, place.key, body.spec, body.action,
                typeof body.phase === "string" && body.phase ? body.phase : undefined,
                typeof body.text === "string" ? body.text : undefined);

            return sendJson(response, "problem" in done ? 409 : 200, done);
        }

        if (route === API.sddStart) {

            if (typeof body.spec !== "string" || !body.spec)
                return sendJson(response, 400, { problem: "Say which spec." });

            if (typeof body.stageId !== "string" || !body.stageId)
                return sendJson(response, 400, { problem: "Say which phase to start." });

            const text = typeof body.text === "string" ? body.text.trim() : "";
            const started = await server.sdd.start(place, body.spec, body.stageId, text || undefined, body.revise === true && text !== "");

            return sendJson(response, "problem" in started ? 409 : 200, started);
        }

        if (route === API.sddOffers)
            return sendJson(response, 200, await server.sdd.offers(place));

        if (route === API.sddCopyOffers)
            return sendJson(response, 200, await server.sdd.copyOffers(place));

        if (route === API.sddCheckStyle || route === API.sddOfferStyle) {

            if (typeof body.style !== "string" || !body.style)
                return sendJson(response, 400, { problem: "Say which style." });

            if (route === API.sddCheckStyle)
                return sendJson(response, 200, await server.sdd.checkStyle(place, body.style));

            const offered = await server.sdd.offerStyle(place, body.style);

            return sendJson(response, "problem" in offered ? 409 : 200, offered);
        }

        if (route === API.sddSort) {

            if (body.sort !== "alpha" && body.sort !== "recent")
                return sendJson(response, 400, { problem: "Say alpha or recent." });

            await server.sdd.setSort(place, body.sort);

            return sendJson(response, 200, { ok: true });
        }

        if (route === API.sddClearHistory)
            return sendJson(response, 200, { removed: server.sdd.clearHistory(place) });

        if (route === API.sddOpen) {

            if (!tabOf(server, body.view))
                return sendJson(response, 409, { problem: "This tab is not connected - reload the page." });

            if (typeof body.spec !== "string" || !body.spec)
                return sendJson(response, 400, { problem: "Say which spec to open." });

            const opened = await server.sdd.open(body.view as string, place, body.spec);

            return sendJson(response, "problem" in opened ? 404 : 200, opened);
        }

    } catch (error) {

        // Nothing in the SDD module throws on purpose: a throw is a
        // failure (a file it could not read or write), not an answer.
        return sendJson(response, 500, specProblem(error));
    }

    sendJson(response, 404, { problem: "Not found." });
}
