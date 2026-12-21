import * as fs from "fs";
import * as http from "http";
import * as path from "path";

import { ServerChatHost, readShown } from "../ServerChatHost";
import { changeDesign, designPages, designParts, undoDesign } from "../artifacts";
import { bringBack, designVersions, keepVersion } from "../designVersions";
import { isInside, listFiles } from "../folders";
import { openInApp, showFileInFolder } from "../serverChatHost/files";
import { chatAboutPlace, repoRootOf } from "../chatAbout";
import { explorerFile, explorerFiles } from "../explorer";
import { checkExplorerState, EXPLORER_STATE_KEY, explorerStateNow, SESSION_TABS_KEY, sessionTabsIn, withSessionTabs } from "../explorerState";
import { FileWatch } from "../fileWatch";
import { eeshaHome } from "../paths";
import { API, type Workspace, workspaceKey } from "../protocol";
import { placeRoots } from "../sddSpecs";
import { isChatId, rememberFolders } from "../sessions";
import { archiveWorkspace, newWorkspaceId, readWorkspaces, saveWorkspace } from "../workspaces";
import { readServerSettings } from "../settings";
import type { EeshaServer } from "../EeshaServer";
import { send, tabOf, viewScope } from "./tabChats";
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

            const shown = shownFiles(server, body);

            if (!shown)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            return sendFile(response, body, shown.where, shown.inside);
        }

        case API.saveFile: {

            const shown = shownFiles(server, body);

            if (!shown)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            if (typeof body.path !== "string" || !path.isAbsolute(body.path) || typeof body.text !== "string")
                return sendJson(response, 400, { problem: "Say which file, by its full path, and its text." });

            const file = path.resolve(body.path);

            // Only a Markdown file of the tab's own folders: the Doc view writes nothing else.
            if (!/\.(md|markdown)$/i.test(file) || !shown.inside(file))
                return sendJson(response, 403, { problem: `Only a Markdown file inside this ${shown.where} can be saved here.` });

            try {

                fs.writeFileSync(file, body.text, "utf8");

            } catch (error) {

                return sendJson(response, 500, { problem: `Could not save ${path.basename(file)}: ${(error as Error).message}` });
            }

            return sendJson(response, 200, { ok: true });
        }

        case API.fileWatch: {

            const tab = tabOf(server, body.view);
            const shown = shownFiles(server, body);

            // Nothing to watch, or the page moved on: whatever was watched for it stops.
            if (!tab || !shown || !Array.isArray(body.paths) || body.paths.length === 0) {

                tab?.fileWatch?.close();

                if (tab)
                    tab.fileWatch = undefined;

                return sendJson(response, 200, { ok: true });
            }

            // Only full paths this tab may read. A file opened anyway from outside is not watched.
            const paths = Array.isArray(body.paths) ? body.paths.filter((one): one is string => typeof one === "string" && path.isAbsolute(one)) : [];
            const files = paths.filter(one => isInside(eeshaHome(), path.resolve(one)) || shown.inside(path.resolve(one)));

            if (!files.length) {

                tab.fileWatch?.close();
                tab.fileWatch = undefined;

            } else {

                tab.fileWatch ??= new FileWatch(file => send(server, tab, { type: "eesha.fileChanged", path: file }));
                tab.fileWatch.set(files.map(one => path.resolve(one)));
            }

            return sendJson(response, 200, { ok: true });
        }

        case API.designPages:
            return sendJson(response, 200, { pages: designPages(body.path), parts: designParts(body.path), versions: designVersions(body.path) });

        case API.changeDesign:
        case API.undoDesign: {

            // What the AI made last is kept apart from the change: the end of its turn may not be here yet.
            tabOf(server, body.view)?.chat?.host.keepDesigns();
            keepVersion(body.path, { kind: "ai" });

            const answer = route === API.undoDesign ? undoDesign(body.path) : changeDesign(body.path, body.stamp, body.change);

            // The person's own change is not news to their page.
            if (!("problem" in answer)) {

                keepVersion(body.path, { kind: "hand" });
                tabOf(server, body.view)?.chat?.host.designSeen(body.path as string);
            }

            return sendJson(response, 200, answer);
        }

        case API.bringBackDesign: {

            // It writes every page, and the AI may be writing one of them now.
            if (tabOf(server, body.view)?.chat?.controller.busy)
                return sendJson(response, 200, { problem: "The AI is working. Wait until it is done." });

            const answer = bringBack(body.path, body.version);

            if ("problem" in answer)
                return sendJson(response, 200, answer);

            for (const file of answer.pages)
                tabOf(server, body.view)?.chat?.host.designSeen(file);

            return sendJson(response, 200, { ok: true });
        }

        case API.openInApp:
            return sendJson(response, 200, openInApp(body.path));

        case API.showInFolder:
            return sendJson(response, 200, showFileInFolder(body.path));

        // File explorer: no session, read only (explorer.ts).
        case API.explorerFiles:
            return sendJson(response, 200, await explorerFiles(body.path, readServerSettings().workingFolders));

        case API.explorerFile:
            return sendJson(response, 200, explorerFile(body.path, body.openLarge === true));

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
 * Answers a file tab. A file `inside` says yes to, or one in ~/.eesha, is
 * read at once. Any other is read only when the person said to open it
 * (`body.openOutside`); until then the answer says `outside`, and the tab
 * asks. A large file waits the same way for `body.openLarge`. One a tab
 * cannot show at all is not asked about: nothing of it is sent. Only the
 * person's own page gets here, never the agent.
 */
/**
 * Which files the tab may read, and what to call that place when one is
 * outside it. Nothing: the tab shows no session, spec or workspace.
 */
function shownFiles(server: EeshaServer, body: Record<string, unknown>): { where: string; inside(file: string): boolean } | undefined {

    const entry = tabOf(server, body.view)?.chat;

    // A tab showing a spec: the files inside its workspace.
    const spec = !entry && typeof body.view === "string" ? server.sdd.shownIn(body.view) : undefined;

    if (spec)
        return { where: "workspace", inside: file => placeRoots(spec.place).some(folder => isInside(folder, file)) };

    // A workspace page with no session: the files inside its folders.
    const scope = !entry ? viewScope(server, tabOf(server, body.view), body) : undefined;

    if (scope)
        return { where: "workspace", inside: file => scope.folders.some(folder => isInside(folder, file)) };

    if (!entry)
        return undefined;

    // The files inside the chat's folders, and a steering file or
    // CLAUDE.md the context window lists and this chat was already
    // shown, wherever it is.
    return { where: "session's workspace", inside: file => entry.host.mayShow(file) || entry.host.folders().some(folder => isInside(folder, file)) };
}

function sendFile(response: http.ServerResponse, body: Record<string, unknown>, where: string, inside: (file: string) => boolean): void {

    if (typeof body.path !== "string" || !path.isAbsolute(body.path))
        return sendJson(response, 403, { problem: "Not a full path." });

    const file = path.resolve(body.path);

    const read = readShown(file, body.openLarge === true);

    if ("problem" in read && read.unshown)
        return sendJson(response, 200, read);

    if (body.openOutside !== true && !isInside(eeshaHome(), file) && !inside(file))
        return sendJson(response, 403, { problem: `This file is outside this ${where}.`, outside: true });

    return sendJson(response, 200, read);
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
