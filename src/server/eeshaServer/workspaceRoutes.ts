import * as http from "http";
import * as path from "path";

import { providerIds } from "../../chat/aiChoice";
import { serverAiEnv } from "../ServerChatHost";
import { API, folderKey, type WorkspaceLink, workspaceKey, worktreeOpen } from "../protocol";
import { rememberFolders } from "../sessions";
import { archiveWorkspace, checkWorkspace, defaultWorkspaceName, newWorkspaceId, removeWorkspace, saveWorkspace, workspaceByKey } from "../workspaces";
import { copySetupFiles, makeWorktree, WORKTREE_LIMIT, worktreeOffer } from "../worktrees";
import type { EeshaServer } from "../EeshaServer";
import { sendJson, stringList } from "./replies";
import { aliases } from "./chatList";
import { checkedOutWhere, openWorktrees } from "./worktreeState";

/*
 * Requests that save, archive or remove a workspace.
 */

/** The workspace requests. EeshaServer's request switch sends them here. */
export async function workspaceRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.saveWorkspace: {

            // Only the runtime ids - no model list is fetched for a save.
            const checked = checkWorkspace(body, await providerIds(serverAiEnv(text => server.toAll({ type: "eesha.note", text }))));

            if ("problem" in checked)
                return sendJson(response, 400, checked);

            // With a key: the workspace changed. Its main folder stays -
            // its sessions and SDD are kept under it.
            const editKey = typeof body.key === "string" && body.key ? body.key : undefined;
            const existing = editKey ? workspaceByKey(server.store, editKey) : undefined;

            if (editKey && !existing)
                return sendJson(response, 404, { problem: "That workspace is not in the list any more. Reload the page." });

            if (existing && folderKey(existing.folders[0]!) !== folderKey(checked.workspace.folders[0]!))
                return sendJson(response, 400, { problem: "A workspace keeps its main folder. Add a new workspace for another one." });

            // The link: the saved one when the page sent its path back
            // unchanged - no connector call, so an edit saves even when
            // the connector cannot be reached. Else asked of the connector.
            let link: WorkspaceLink | undefined;

            if (checked.linkPath) {

                const saved = existing?.link;

                if (saved && saved.path.join(">").toLowerCase() === checked.linkPath.join(">").toLowerCase())
                    link = saved;
                else {

                    const made = await server.connectors.linkItem(checked.linkPath);

                    if ("problem" in made)
                        return sendJson(response, 400, made);

                    link = made.link;
                }
            }

            // A new one: a second workspace on the same main folder gets a key of its own.
            const now = Date.now();
            const id = existing ? existing.id : newWorkspaceId(server.store, checked.workspace.folders[0]!, now);
            const created = existing ? existing.created : now;

            const name = checked.workspace.name ?? defaultWorkspaceName(checked.workspace.folders[0]!, aliases(server));

            // Its own worktree: made before the workspace is saved, so
            // a workspace is never saved with half a worktree. Kept as
            // it is on an edit - the page never sends it back.
            let worktree = existing?.worktree;

            if (checked.worktreeBranch) {

                if (existing)
                    return sendJson(response, 400, { problem: "A worktree is only made when a workspace is added. Add a new workspace for it." });

                const offer = await worktreeOffer(checked.workspace.folders[0]!);

                if ("repo" in offer && openWorktrees(server, offer.repo) >= WORKTREE_LIMIT)
                    return sendJson(response, 409, { problem: `This repository has ${WORKTREE_LIMIT} open worktrees already, the most it may have. Finish a work item first.` });

                try {

                    worktree = await makeWorktree({
                        mainFolder: checked.workspace.folders[0]!,
                        branch: checked.worktreeBranch,
                        folderName: link ? link.id.split("#").pop()! : checked.worktreeBranch,
                        label: name,
                        ...(checked.worktreeLinked ? { linked: true } : {})
                    });

                } catch (error) {

                    return sendJson(response, 400, { problem: checkedOutWhere(server, (error as Error).message) });
                }
            }

            const workspace = {
                ...(id ? { id } : {}),
                ...(created !== undefined ? { created } : {}),
                ...(existing?.archived ? { archived: true as const } : {}),
                ...checked.workspace,
                ...(link ? { link } : {}),
                ...(worktree ? { worktree } : {}),
                name
            };

            // A new worktree gets the workspace's setup: files copied
            // in, then the command started - a message waits for it.
            const setup = worktree && !existing ? workspace.worktreeSetup : undefined;
            const copied = setup && worktree ? copySetupFiles(checked.workspace.folders[0]!, worktree.folder, setup.copy) : [];

            await saveWorkspace(server.store, workspace);
            await rememberFolders(server.store, workspace.folders);

            const started = setup?.run && worktree ? server.worktreeSetups.start(workspaceKey(workspace), worktree.folder, setup.run) : undefined;

            server.toAll({ type: "eesha.listChanged" });

            return sendJson(response, 200, {
                ok: true,
                // The page opens a new workspace's page by it.
                key: workspaceKey(workspace),
                ...(started && "problem" in started ? { note: `The worktree was made, but its setup did not start: ${started.problem}` } : {}),
                ...(copied.length ? { copied } : {})
            });
        }

        case API.workspaceItem: {

            const path = stringList(body.path);

            if (!path?.length)
                return sendJson(response, 400, { problem: "Say which item." });

            const made = await server.connectors.linkItem(path);

            return sendJson(response, "problem" in made ? 400 : 200, made);
        }

        case API.archiveWorkspace: {

            if (typeof body.key !== "string" || !body.key || typeof body.archived !== "boolean")
                return sendJson(response, 400, { problem: "Send the workspace's key, and archived as true or false." });

            // A finished work item stays archived: its sessions worked
            // in a worktree that is gone, and new ones would land in your clone.
            const finished = workspaceByKey(server.store, body.key)?.worktree;

            if (!body.archived && finished && !worktreeOpen(finished))
                return sendJson(response, 409, { problem: "This work item is finished and its worktree is gone. Use Next work item for new work on these folders." });

            if (!await archiveWorkspace(server.store, body.key, body.archived))
                return sendJson(response, 404, { problem: "That workspace is not in the list any more. Reload the page." });

            server.toAll({ type: "eesha.listChanged" });

            return sendJson(response, 200, { ok: true });
        }

        case API.removeWorkspace: {

            const key = typeof body.key === "string" && body.key ? body.key
                : typeof body.folder === "string" && path.isAbsolute(body.folder) ? folderKey(body.folder) : undefined;

            if (!key)
                return sendJson(response, 400, { problem: "Send the workspace's key." });

            if (worktreeOpen(workspaceByKey(server.store, key)?.worktree))
                return sendJson(response, 409, { problem: "This workspace has its own worktree. Use Finish work item first: keep its branch or throw it away." });

            await removeWorkspace(server.store, key);

            server.toAll({ type: "eesha.listChanged" });

            return sendJson(response, 200, { ok: true });
        }
    }
}
