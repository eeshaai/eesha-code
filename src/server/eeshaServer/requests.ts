import * as http from "http";

import { API } from "../protocol";
import { isOwnPart, NO_WORKSPACE_PART, resolveAddress } from "../../shared/pageAddress";
import { cookieKey, hostAllowed, isKey, KEY_HEADER, keyCookie, originAllowed, sameSite } from "../security";
import { readWorkspaces } from "../workspaces";
import { evalApi } from "./evalRoutes";
import { scheduleRoutes } from "./scheduleRoutes";
import { readJsonBody, sendJson, sendRedirect, sendText } from "./replies";
import { SOCKET_PATH, events } from "./socket";
import { asset, design, missingRoute, newAddressOf, page, sameAddress } from "./pages";
import { addressedChats, chatListRoutes } from "./chatList";
import { connectorApi, connectorControl, memoryApi, settingsRoutes } from "./settingsRoutes";
import { tabRoutes } from "./tabRoutes";
import { workspaceRoutes } from "./workspaceRoutes";
import { worktreeRoutes } from "./worktreeRoutes";
import { fileRoutes } from "./fileRoutes";
import { runRoutes } from "./runRoutes";
import { shellRoutes } from "./shellRoutes";
import { sideRoutes } from "./sideRoutes";
import { git } from "./gitRoutes";
import { sddApi } from "./sddRoutes";
import { EVAL_PAGE, PAGE_PATHS, type EeshaServer } from "../EeshaServer";
import { relayControl } from "../relay/relayControl";

/*
 * Requests to the server: each address, the control requests from the eesha command, and the page's API.
 */

// ---------------------------------------------------------------
// Requests
// ---------------------------------------------------------------

export async function handle(server: EeshaServer, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {

    const port = server.port;

    if (!hostAllowed(request, port))
        return sendText(response, 403, "Refused: this server only answers to 127.0.0.1 and localhost.");

    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);

    if (url.pathname.startsWith("/control/"))
        return control(server, request, response, url);

    // The link the command printed, or the one a new window opened
    // with (API.openWindow) - any page's address: the key is swapped
    // for a cookie, and taken out of the address.
    if (request.method === "GET" && url.searchParams.has("key")) {

        if (!sameSite(request) || !isKey(url.searchParams.get("key") ?? undefined, server.options.key))
            return sendText(response, 403, "Refused: that link's key is wrong. Run `eesha status` for the right link.");

        url.searchParams.delete("key");

        // A path starting `//` would send the browser to another site.
        const back = url.pathname.startsWith("//") ? "/" : url.pathname;

        response.writeHead(302, {
            "Set-Cookie": keyCookie(server.options.key),
            Location: `${back}${url.search}`,
            "Cache-Control": "no-store"
        });

        return void response.end();
    }

    if (!isKey(cookieKey(request), server.options.key))
        return sendText(response, 401, "Not signed in. Open the link `eesha start` printed - run `eesha status` to see it again.");

    if (request.method === "GET") {

        if (!sameSite(request))
            return sendText(response, 403, "Refused: requests from other sites are not answered.");

        if (url.pathname === "/events")
            return events(server, request, response, url);

        // The WebSocket's address asked as a plain request: the page does this when its WebSocket would not
        // open, to tell "not signed in" (401 above) from "the server is not there" (bridge.ts).
        if (url.pathname === SOCKET_PATH)
            return sendText(response, 426, "Open this address as a WebSocket.");

        if (url.pathname.startsWith("/assets/"))
            return asset(server, response, decodeURIComponent(url.pathname.slice("/assets/".length)));

        if (url.pathname === API.design)
            return design(response, url.searchParams.get("path"), url.searchParams.get("version"));

        // An older address of a session or a workspace page moves to
        // its new one, once (shared/pageAddress.ts).
        const moved = newAddressOf(server, url);

        if (moved)
            return sendRedirect(response, moved);

        // The start page, Settings, the Evaluator: one page, which
        // reads the path to know what to show.
        if (PAGE_PATHS.has(url.pathname) || EVAL_PAGE.test(url.pathname))
            return page(server, response);

        if (url.pathname.replace(/\/+$/, "") === `/${NO_WORKSPACE_PART}`)
            return sendRedirect(response, "/");

        // A workspace or a session by its name. A renamed one moves
        // to its new address; one that is not there gets the page,
        // which says so.
        if (!url.pathname.includes(".") && !isOwnPart(url.pathname.split("/")[1] ?? "")) {

            const chats = addressedChats(server);
            const found = resolveAddress(url.pathname, url.search, chats, readWorkspaces(server.store));

            if (found && !sameAddress(url, found.address))
                return sendRedirect(response, found.address);

            // A session: its workspace too, so the page shows it before the session's details come.
            const route = found && "chat" in found.route
                ? { ...found.route, place: chats.find(one => one.chatId === (found.route as { chat: string }).chat)?.workspace ?? "" }
                : found?.route;

            return page(server, response, route ?? missingRoute(url.pathname));
        }

        return sendText(response, 404, "Not found.");
    }

    if (request.method === "POST") {

        if (!originAllowed(request, port))
            return sendText(response, 403, "Refused: only this server's own page may send requests.");

        if (!(request.headers["content-type"] ?? "").toLowerCase().startsWith("application/json"))
            return sendText(response, 415, "Send JSON.");

        let body: Record<string, unknown>;

        try {

            body = await readJsonBody(request);

        } catch (error) {

            return sendJson(response, 400, { problem: (error as Error).message });
        }

        return api(server, response, url.pathname, body);
    }

    sendText(response, 405, "Method not allowed.");
}

/**
 * `eesha status` and `eesha stop`, and `eesha mcp` asking
 * for the connector tools. The key comes in a header - the command
 * reads it from ~/.eesha/key.
 */
export async function control(server: EeshaServer, request: http.IncomingMessage, response: http.ServerResponse, url: URL): Promise<void> {

    const given = request.headers[KEY_HEADER];

    if (!isKey(typeof given === "string" ? given : undefined, server.options.key))
        return sendJson(response, 401, { problem: "Wrong key." });

    if (request.method === "GET" && url.pathname === "/control/status")
        return sendJson(response, 200, {
            pid: process.pid,
            port: server.port,
            tabs: server.tabs.size,
            chats: server.chats.size,
            working: [...server.chats].filter(entry => entry.controller.working).length,

            // Spec runs in flight - `eesha restart` refuses on these too, as the upgrade does.
            specsWorking: server.sdd.working,

            // Background jobs running - a restart stops them too.
            jobs: server.background.jobsRunning()
        });

    if (request.method === "POST" && url.pathname === "/control/stop") {

        sendJson(response, 200, { ok: true });

        return server.options.onStop();
    }

    if (request.method === "POST" && url.pathname.startsWith("/control/connectors/"))
        return connectorControl(server, request, response, url.pathname);

    if (url.pathname === "/control/relay" || url.pathname.startsWith("/control/relay/"))
        return relayControl(server, request, response, url);

    sendJson(response, 404, { problem: "Not found." });
}

export async function api(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.chat:
        case API.join:
        case API.leave:
        case API.openWindow:
        case API.folders:
        case API.newSession:
        case API.setWorkspace:
        case API.answerAsk:
        case API.reply:
        case API.firstText:
        case API.toolText:
            return tabRoutes(server, response, route, body);

        case API.sideOpen:
        case API.sideDelete:
            return sideRoutes(server, response, route, body);

        case API.chats:
        case API.openKiro:
        case API.deleteKiro:
        case API.renameKiro:
        case API.aiOptions:
        case API.sessionInfo:
        case API.workspaceName:
        case API.deleteChats:
        case API.exportChat:
        case API.searchChats:
        case API.markChat:
            return chatListRoutes(server, response, route, body);

        case API.schedules:
        case API.saveSchedule:
        case API.removeSchedule:
        case API.runSchedule:
            return scheduleRoutes(server, response, route, body);

        case API.saveWorkspace:
        case API.workspaceItem:
        case API.archiveWorkspace:
        case API.removeWorkspace:
            return workspaceRoutes(server, response, route, body);

        case API.worktreeOffer:
        case API.worktreeState:
        case API.runWorktreeSetup:
        case API.remakeWorktree:
        case API.worktreeFolders:
        case API.removeWorktreeFolder:
        case API.finishWorktree:
        case API.pullRequestWorktree:
        case API.worktreePrText:
        case API.worktreeBranches:
        case API.updateWorktree:
        case API.commitWorktree:
            return worktreeRoutes(server, response, route, body);

        case API.files:
        case API.file:
        case API.fileWatch:
        case API.saveFile:
        case API.designPages:
        case API.changeDesign:
        case API.undoDesign:
        case API.bringBackDesign:
        case API.openInApp:
        case API.showInFolder:
        case API.explorerFiles:
        case API.explorerFile:
        case API.explorerState:
        case API.saveExplorerState:
        case API.sessionTabs:
        case API.saveSessionTabs:
        case API.chatAboutPlace:
        case API.chatAbout:
        case API.explorerWorkspace:
            return fileRoutes(server, response, route, body);

        case API.shell:
        case API.shellStart:
        case API.shellType:
        case API.shellSize:
        case API.shellEnd:
            return shellRoutes(server, response, route, body);

        case API.shells:
        case API.machines:
        case API.machineTest:
        case API.run:
        case API.runAdmin:
        case API.runStop:
        case API.runCheck:
            return runRoutes(server, response, route, body);

        case API.gitStatus:
        case API.gitLists:
        case API.gitCommits:
        case API.gitCommitFiles:
        case API.gitDiff:
        case API.gitBlame:
        case API.gitAction:
        case API.gitWatch:
        case API.gitMessage:
            return git(server, response, route, body);

        case API.settings:
        case API.freePort:
        case API.settingsChange:
        case API.settingsModels:
        case API.settingsSave:
        case API.runtimeAdd:
        case API.runtimeRemove:
        case API.hookAdd:
        case API.hookRemove:
        case API.machineAdd:
        case API.machineEdit:
        case API.machineRemove:
        case API.emptyTrash:
        case API.removeScratch:
        case API.updateCheck:
        case API.updateStart:
            return settingsRoutes(server, response, route, body);

        case API.connectors:
        case API.connectorTurn:
        case API.connectorSignIn:
        case API.connectorSave:
        case API.connectorRemove:
            return connectorApi(server, response, route, body);

        case API.memory:
        case API.memoryChoices:
        case API.memorySave:
        case API.memoryRemove:
        case API.memoryRepoint:
            return memoryApi(server, response, route, body);

        case API.sdd:
        case API.sddSpecs:
        case API.sddOpen:
        case API.sddOffers:
        case API.sddCreate:
        case API.sddCopyOffers:
        case API.sddCopyStyle:
        case API.sddWriteStyle:
        case API.sddCheckStyle:
        case API.sddOfferStyle:
        case API.sddSort:
        case API.sddClearHistory:
        case API.sddExplorer:
        case API.sddRecent:
        case API.sddSessions:
        case API.sddWidget:
        case API.sddFileSpec:
        case API.sddStart:
        case API.sddCommand:
        case API.sddPick:
        case API.sddPickLink:
            return sddApi(server, response, route, body);

        case API.evalList:
        case API.evalGet:
        case API.evalCreate:
        case API.evalSend:
        case API.evalTasks:
        case API.evalVariantAdd:
        case API.evalStop:
        case API.evalReport:
        case API.evalPick:
        case API.evalVariantRemove:
        case API.evalVariantRetry:
        case API.evalDelete:
            return evalApi(server, response, route, body);
    }

    sendJson(response, 404, { problem: "Not found." });
}
