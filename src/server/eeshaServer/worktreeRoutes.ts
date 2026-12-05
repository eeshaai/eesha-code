import * as http from "http";
import * as path from "path";

import { pullRequestPrompt, writeCommitMessage } from "../gitMessage";
import { API, folderKey, type WorkspaceWorktree, worktreeOpen } from "../protocol";
import { isChatId, readSession, sessionIds } from "../sessions";
import { readWorkspaces, saveWorkspace, workspaceByKey } from "../workspaces";
import { commitWorktree, copySetupFiles, finishWorktree, mergeWorktree, pushWorktree, remakeWorktree, removeWorktreeFolder, updateWorktree, worktreeFolders, worktreeOffer, worktreeView } from "../worktrees";
import type { EeshaServer } from "../EeshaServer";
import { sendJson, stringList } from "./replies";
import { finishSessionBranch, openSessionBranches, saveSessionBranch, sessionBranchOwners, worktreeBusy, worktreeTarget } from "./worktreeState";
import { noteSessions } from "./scheduleRoutes";
import { tabOf } from "./tabChats";

/*
 * Requests about worktrees and session branches: make, finish, push, commit, update.
 */

/** The worktree requests. EeshaServer's request switch sends them here. */
export async function worktreeRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.worktreeOffer: {

            if (typeof body.folder !== "string" || !path.isAbsolute(body.folder))
                return sendJson(response, 400, { problem: "Send the main folder as a full path." });

            return sendJson(response, 200, await worktreeOffer(body.folder));
        }

        case API.worktreeState: {

            // A session on its own branch: that branch. Else the workspace's worktree.
            const target = worktreeTarget(server, body, true);

            if (!target)
                return sendJson(response, 404, { problem: "That workspace has no worktree." });

            try {

                const setup = server.worktreeSetups.view(target.setupKey);

                // The work item's open session branches, for its Finish window.
                const branches = target.session
                    ? []
                    : openSessionBranches(server).filter(one => one.workspace === target.setupKey).map(one => ({ chatId: one.chatId, title: one.title, branch: one.branch.branch }));

                return sendJson(response, 200, {
                    ...await worktreeView(target.worktree),
                    ...(setup ? { setup } : {}),
                    ...(target.session ? { session: true } : {}),
                    ...(branches.length ? { sessionBranches: branches } : {})
                });

            } catch (error) {

                return sendJson(response, 409, { problem: (error as Error).message });
            }
        }

        case API.runWorktreeSetup:
        case API.remakeWorktree: {

            const target = worktreeTarget(server, body);

            if (!target || !worktreeOpen(target.worktree) || !target.workspace)
                return sendJson(response, 404, { problem: "There is no open worktree for this. Reload the page." });

            const { worktree, workspace, setupKey } = target;

            if (route === API.runWorktreeSetup) {

                if (!workspace.worktreeSetup?.run)
                    return sendJson(response, 409, { problem: "This workspace has no setup command. Add one with Edit workspace." });

                const started = server.worktreeSetups.start(setupKey, worktree.folder, workspace.worktreeSetup.run);

                return sendJson(response, "problem" in started ? 409 : 200, started);
            }

            try {

                await remakeWorktree(worktree, workspace.name);

            } catch (error) {

                return sendJson(response, 409, { problem: (error as Error).message });
            }

            const copied = workspace.worktreeSetup ? copySetupFiles(workspace.folders[0]!, worktree.folder, workspace.worktreeSetup.copy) : [];

            if (workspace.worktreeSetup?.run)
                server.worktreeSetups.start(setupKey, worktree.folder, workspace.worktreeSetup.run);

            server.toAll({ type: "eesha.listChanged" });

            return sendJson(response, 200, { ok: true, text: `The worktree folder was made again from ${worktree.branch}.${copied.length ? ` Copied: ${copied.join(", ")}.` : ""}` });
        }

        case API.worktreeFolders: {

            const owners = new Map<string, { name: string; branch: string }>();

            for (const workspace of readWorkspaces(server.store))
                if (worktreeOpen(workspace.worktree))
                    owners.set(folderKey(workspace.worktree.path), { name: `Workspace ${workspace.name}`, branch: workspace.worktree.branch });

            for (const [folder, owner] of sessionBranchOwners(server))
                owners.set(folder, owner);

            return sendJson(response, 200, { folders: worktreeFolders(owners) });
        }

        case API.removeWorktreeFolder: {

            if (typeof body.path !== "string" || !path.isAbsolute(body.path))
                return sendJson(response, 400, { problem: "Send the folder as a full path." });

            const used = readWorkspaces(server.store).some(one => worktreeOpen(one.worktree) && folderKey(one.worktree.path) === folderKey(body.path as string))
                || sessionBranchOwners(server).has(folderKey(body.path));

            if (used)
                return sendJson(response, 409, { problem: "That worktree is in use. Finish its work item or session branch instead." });

            try {

                await removeWorktreeFolder(body.path);

            } catch (error) {

                return sendJson(response, 409, { problem: (error as Error).message });
            }

            return sendJson(response, 200, { ok: true });
        }

        case API.finishWorktree: {

            // A session's own branch: merge back into the work item's branch, or throw it away.
            const sessionTarget = isChatId(body.chatId) ? worktreeTarget(server, body) : undefined;

            if (sessionTarget?.session)
                return finishSessionBranch(server, response, sessionTarget.session, sessionTarget.worktree, sessionTarget.workspace, body);

            const key = typeof body.key === "string" && body.key ? body.key : undefined;
            const found = key ? workspaceByKey(server.store, key) : undefined;
            const ending = body.ending === "merge" || body.ending === "keep" || body.ending === "discard" ? body.ending : undefined;

            if (!key || !found)
                return sendJson(response, 404, { problem: "That workspace is not in the list any more. Reload the page." });

            if (!ending)
                return sendJson(response, 400, { problem: "Send the ending as merge, keep or discard." });

            if (!worktreeOpen(found.worktree))
                return sendJson(response, 409, { problem: "This workspace has no open worktree." });

            const busy = worktreeBusy(server, key);

            if (busy)
                return sendJson(response, 409, { problem: busy });

            // Open session branches: Throw it away takes them too. Merge
            // and Keep wait for them - their work would be left behind.
            const branches = openSessionBranches(server).filter(one => one.workspace === key);

            if (branches.length && ending !== "discard")
                return sendJson(response, 409, { problem: `Finish the session branches first - merge them back or throw them away: ${branches.map(one => one.branch.branch).join(", ")}.` });

            for (const one of branches) {

                server.worktreeSetups.stop(one.chatId);

                try {

                    saveSessionBranch(server, one.chatId, await finishWorktree(one.branch, "discard"));

                } catch (error) {

                    return sendJson(response, 409, { problem: `Could not throw away the session branch ${one.branch.branch}: ${(error as Error).message}` });
                }
            }

            let ended: WorkspaceWorktree;

            // Its setup command must not hold files in the folder being removed.
            if (ending !== "merge")
                server.worktreeSetups.stop(key);

            try {

                ended = ending === "merge"
                    ? await mergeWorktree(found.worktree, { squash: body.squash === true, ...(typeof body.message === "string" ? { message: body.message } : {}) })
                    : await finishWorktree(found.worktree, ending);

                // Read again: the store may have changed while git ran.
                const now = workspaceByKey(server.store, key) ?? found;

                await saveWorkspace(server.store, { ...now, worktree: ended, archived: true });

            } catch (error) {

                return sendJson(response, 409, { problem: (error as Error).message });
            }

            server.toAll({ type: "eesha.listChanged" });

            const text = ended.state === "merged"
                ? `Merged into ${ended.base.branch} as ${ended.merged?.slice(0, 7)}. Worktree removed. The workspace is archived.`
                : ended.state === "kept"
                    ? `Worktree removed. The branch ${ended.branch} is kept. The workspace is archived.`
                    : `Worktree and branch ${ended.branch} removed${branches.length ? `, with ${branches.length === 1 ? "1 session branch" : `${branches.length} session branches`}` : ""}. The workspace is archived.`;

            // A line in each of the workspace's sessions, so its thread says how the work item ended.
            noteSessions(server, sessionIds().filter(chatId => readSession(chatId)?.workspace === key), text.replace(/ The workspace is archived\.$/, ""));

            return sendJson(response, 200, { ok: true, text });
        }

        case API.pullRequestWorktree: {

            const key = typeof body.key === "string" && body.key ? body.key : undefined;
            const found = key ? workspaceByKey(server.store, key) : undefined;
            const title = typeof body.title === "string" ? body.title.trim() : "";
            const text = typeof body.body === "string" ? body.body : "";

            if (!key || !found || !worktreeOpen(found.worktree))
                return sendJson(response, 404, { problem: "That workspace has no open worktree. Reload the page." });

            if (!title)
                return sendJson(response, 400, { problem: "Give the pull request a title." });

            if (!found.worktree.base.branch)
                return sendJson(response, 409, { problem: "The worktree started from no branch, so there is no branch to open a pull request into." });

            const busy = worktreeBusy(server, key);

            if (busy)
                return sendJson(response, 409, { problem: busy });

            try {

                const { remoteUrl } = await pushWorktree(found.worktree);

                const opened = await server.connectors.openPullRequest({
                    remoteUrl, branch: found.worktree.branch, base: found.worktree.base.branch, title, body: text, ...(found.link ? { link: found.link } : {})
                });

                if ("problem" in opened)
                    return sendJson(response, 409, { problem: `The branch was pushed, but the pull request did not open: ${opened.problem}` });

                const now = workspaceByKey(server.store, key) ?? found;

                await saveWorkspace(server.store, { ...now, worktree: { ...found.worktree, state: "pr", pr: opened.url } });

                server.toAll({ type: "eesha.listChanged" });

                return sendJson(response, 200, { ok: true, url: opened.url, text: `Pull request opened: ${opened.url}. The worktree stays for review fixes.` });

            } catch (error) {

                return sendJson(response, 409, { problem: (error as Error).message });
            }
        }

        case API.worktreePrText: {

            const entry = tabOf(server, body.view)?.chat;
            const found = typeof body.key === "string" && body.key ? workspaceByKey(server.store, body.key) : undefined;

            if (!entry)
                return sendJson(response, 409, { problem: "Open a session of this workspace to have the AI write it." });

            if (!worktreeOpen(found?.worktree) || !found.worktree.base.branch)
                return sendJson(response, 404, { problem: "That workspace has no open worktree with a base branch." });

            try {

                const written = await writeCommitMessage({
                    ai: await entry.controller.sideJobAi(),
                    root: found.worktree.path,
                    workerPath: server.workerPath,
                    onStop: () => undefined,
                    stopped: () => false,
                    prompt: pullRequestPrompt(found.worktree.path, found.worktree.branch, found.worktree.base.branch)
                });

                const [first, ...rest] = written.split("\n");

                return sendJson(response, 200, { title: (first ?? "").trim(), body: rest.join("\n").trim() });

            } catch (error) {

                return sendJson(response, 409, { problem: (error as Error).message });
            }
        }

        case API.worktreeBranches: {

            const asked = stringList(body.link);

            if (!asked?.length)
                return sendJson(response, 400, { problem: "Send the work item's > path." });

            const item = await server.connectors.linkItem(asked);

            if ("problem" in item)
                return sendJson(response, 400, item);

            const branches = await server.connectors.linkedBranches(item.link);

            return sendJson(response, "problem" in branches ? 409 : 200, "problem" in branches ? branches : { branches });
        }

        case API.updateWorktree:
        case API.commitWorktree: {

            const target = worktreeTarget(server, body);

            if (!target || !worktreeOpen(target.worktree))
                return sendJson(response, 404, { problem: "There is no open worktree for this. Reload the page." });

            const busy = target.busy();

            if (busy)
                return sendJson(response, 409, { problem: busy });

            try {

                if (route === API.commitWorktree) {

                    await commitWorktree(target.worktree, typeof body.message === "string" ? body.message : "");

                    return sendJson(response, 200, { ok: true, text: "Committed." });
                }

                const updated = await updateWorktree(target.worktree);

                return sendJson(response, 200, { ok: true, text: updated.conflict ? `${updated.text} Conflicts in: ${updated.conflict.join(", ")}.` : updated.text });

            } catch (error) {

                return sendJson(response, 409, { problem: (error as Error).message });
            }
        }
    }
}
