import * as fs from "fs";
import * as http from "http";
import * as path from "path";

import { ServerChatHost, readShown } from "../ServerChatHost";
import { isInside, listFiles } from "../folders";
import { chatAboutPlace, repoRootOf } from "../chatAbout";
import { explorerFile, explorerFiles } from "../explorer";
import { checkExplorerState, EXPLORER_STATE_KEY, explorerStateNow, SESSION_TABS_KEY, sessionTabsIn, withSessionTabs } from "../explorerState";
import { API, type Workspace, workspaceKey } from "../protocol";
import { placeRoots } from "../sddSpecs";
import { isChatId, rememberFolders } from "../sessions";
import { archiveWorkspace, newWorkspaceId, readWorkspaces, saveWorkspace } from "../workspaces";
import { readServerSettings } from "../settings";
import type { EeshaServer } from "../EeshaServer";
import { tabOf, viewScope } from "./tabChats";
import { sendJson } from "./replies";

/*
 * Requests for files and the file explorer, and starting a chat about a place.
 */

/** The file and explorer requests. EeshaServer's request switch sends them here. */
export async function fileRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.files: {

            const scope = viewScope(server, tabOf(server, body.view), body);
            const entry = scope?.entry;

            if (!scope)
                return sendJson(response, 409, { problem: "This tab shows no session and no workspace - reload the page." });

            // A workspace page with no session: its folders, and only inside them.
            if (!entry) {

                if (body.path === undefined)
                    return sendJson(response, 200, { entries: scope.folders.map(folder => ({ name: path.basename(folder) || folder, path: folder, folder: true })) });

                const inside = insideFolders(scope.folders, body.path);

                if (typeof inside !== "string")
                    return sendJson(response, 403, inside);

                try {

                    return sendJson(response, 200, { entries: await listFiles(inside) });

                } catch (error) {

                    return sendJson(response, 200, { problem: (error as Error).message });
                }
            }

            const host = entry.host;

            if (body.path === undefined)
                return sendJson(response, 200, {
                    entries: host.folders().map(folder => ({
                        name: samePath(folder, host.scratchFolder()) ? "Scratch folder" : path.basename(folder) || folder,
                        path: folder,
                        folder: true
                    }))
                });

            const folder = paneTarget(host, body.path);

            if (typeof folder !== "string")
                return sendJson(response, 403, folder);

            try {

                return sendJson(response, 200, { entries: await listFiles(folder) });

            } catch (error) {

                // The scratch folder is made when the agent first starts in it.
                if ((error as NodeJS.ErrnoException).code === "ENOENT" && samePath(folder, host.scratchFolder()))
                    return sendJson(response, 200, { entries: [] });

                return sendJson(response, 200, { problem: (error as Error).message });
            }
        }

        case API.file: {

            const entry = tabOf(server, body.view)?.chat;

            // A tab showing a spec: a file inside its workspace.
            const spec = !entry && typeof body.view === "string" ? server.sdd.shownIn(body.view) : undefined;

            if (spec) {

                const file = typeof body.path === "string" && path.isAbsolute(body.path) ? path.resolve(body.path) : undefined;

                if (!file || !placeRoots(spec.place).some(folder => isInside(folder, file)))
                    return sendJson(response, 403, { problem: "Only files inside this workspace are shown here." });

                return sendJson(response, 200, readShown(file));
            }

            // A workspace page with no session: a file inside its folders.
            const scope = !entry ? viewScope(server, tabOf(server, body.view), body) : undefined;

            if (scope) {

                const inside = insideFolders(scope.folders, body.path);

                if (typeof inside !== "string")
                    return sendJson(response, 403, inside);

                return sendJson(response, 200, readShown(inside));
            }

            if (!entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            // A steering file or CLAUDE.md the context window lists and
            // this chat was already shown: read wherever it is. Any
            // other file only inside the chat's folders.
            const listed = typeof body.path === "string" && path.isAbsolute(body.path) && entry.host.mayShow(path.resolve(body.path));

            const file = listed ? path.resolve(body.path as string) : paneTarget(entry.host, body.path);

            if (typeof file !== "string")
                return sendJson(response, 403, file);

            return sendJson(response, 200, readShown(file));
        }

        // File explorer: no session, read only (explorer.ts).
        case API.explorerFiles:
            return sendJson(response, 200, await explorerFiles(body.path, readServerSettings().workingFolders));

        case API.explorerFile:
            return sendJson(response, 200, explorerFile(body.path));

        case API.explorerState:
            return sendJson(response, 200, explorerStateNow(server.store.get<unknown>(EXPLORER_STATE_KEY)));

        case API.saveExplorerState: {

            const state = checkExplorerState(body.state);

            if (!state)
                return sendJson(response, 400, { problem: "Send the tabs and the open folders." });

            await server.store.update(EXPLORER_STATE_KEY, state);

            return sendJson(response, 200, { ok: true });
        }

        // A session's file tabs, kept by its id (explorerState.ts).
        case API.sessionTabs: {

            if (!isChatId(body.chatId))
                return sendJson(response, 400, { problem: "Send the session's id." });

            return sendJson(response, 200, explorerStateNow(sessionTabsIn(server.store.get<unknown>(SESSION_TABS_KEY), body.chatId)));
        }

        case API.saveSessionTabs: {

            const state = checkExplorerState(body.state);

            if (!isChatId(body.chatId) || !state)
                return sendJson(response, 400, { problem: "Send the session's id and its tabs." });

            await server.store.update(SESSION_TABS_KEY, withSessionTabs(server.store.get<unknown>(SESSION_TABS_KEY), body.chatId, state));

            return sendJson(response, 200, { ok: true });
        }

        // File explorer's Chat about this, and Open as workspace on a
        // folder (chatAbout.ts). Chat about this goes to the folder's
        // repository; Open as workspace to the folder itself.
        case API.chatAboutPlace:
        case API.chatAbout:
        case API.explorerWorkspace: {

            if (typeof body.path !== "string" || !path.isAbsolute(body.path) || !fs.existsSync(body.path))
                return sendJson(response, 400, { problem: "Send the full path of a file or folder that is there." });

            const asFolder = route === API.explorerWorkspace;

            if (asFolder && !fs.statSync(body.path).isDirectory())
                return sendJson(response, 400, { problem: "Only a folder opens as a workspace." });

            const place = chatAboutPlace(readWorkspaces(server.store), asFolder ? path.resolve(body.path) : repoRootOf(body.path));

            if (route === API.chatAboutPlace)
                return sendJson(response, 200, place);

            let key = place.key;

            if (place.state === "new") {

                const now = Date.now();
                const id = newWorkspaceId(server.store, place.root, now);
                const made: Workspace = { ...(id ? { id } : {}), created: now, name: place.name, folders: [place.root] };

                await saveWorkspace(server.store, made);
                await rememberFolders(server.store, made.folders);

                key = workspaceKey(made);
            }

            if (place.state === "archived")
                await archiveWorkspace(server.store, key!, false);

            if (place.state !== "there")
                server.toAll({ type: "eesha.listChanged" });

            return sendJson(response, 200, asFolder ? { key } : { folder: place.root, workspace: key });
        }
    }
}

/**
 * A path the files pane asks for, checked: a full path inside one of the
 * chat's folders. The page could send any path; the key keeps other
 * programs out, this keeps the pane to the chat.
 */
export function paneTarget(host: ServerChatHost, value: unknown): string | { problem: string } {

    if (typeof value !== "string" || !path.isAbsolute(value))
        return { problem: "Not a full path." };

    const resolved = path.resolve(value);

    if (!host.folders().some(folder => isInside(folder, resolved)))
        return { problem: "Only files inside this session's workspace are shown here." };

    return resolved;
}

/** The same check for a workspace page with no session: a full path inside one of its folders. */
export function insideFolders(folders: readonly string[], value: unknown): string | { problem: string } {

    if (typeof value !== "string" || !path.isAbsolute(value))
        return { problem: "Not a full path." };

    const resolved = path.resolve(value);

    if (!folders.some(folder => isInside(folder, resolved)))
        return { problem: "Only files inside this workspace are shown here." };

    return resolved;
}

export function samePath(left: string | undefined, right: string | undefined): boolean {

    if (left === undefined || right === undefined)
        return false;

    const a = path.resolve(left);
    const b = path.resolve(right);

    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}
