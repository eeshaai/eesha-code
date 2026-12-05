import * as http from "http";
import * as path from "path";

import { TITLES_KEY } from "../../chat/ChatController";
import { folderKey, sessionBranchName, type Workspace, type WorkspaceWorktree, workspaceKey, worktreeOpen } from "../protocol";
import { isChatId, readSession, sessionBranchOf, sessionIds, writeSession } from "../sessions";
import { readWorkspaces, saveWorkspace, workspaceByKey } from "../workspaces";
import { checkWorktree, copySetupFiles, dropOldDiscarded, finishWorktree, isUnder, makeSessionBranch, mergeWorktree, WORKTREE_LIMIT } from "../worktrees";
import type { EeshaServer } from "../EeshaServer";
import { sendJson } from "./replies";
import { noteSessions } from "./scheduleRoutes";
import { chatRows } from "./chatList";

/*
 * Which worktrees and session branches exist, who owns them, and whether they are busy.
 */

/**
 * At start: each workspace's worktree record checked against the disk
 * (see `checkWorktree`). A record that changed is saved. Then kept
 * commits of branches thrown away more than 14 days ago are let go.
 */
export async function checkWorktrees(server: EeshaServer): Promise<void> {

    let changed = false;

    for (const workspace of readWorkspaces(server.store)) {

        if (!workspace.worktree)
            continue;

        const checked = await checkWorktree(workspace.worktree);

        if (checked !== workspace.worktree) {

            await saveWorkspace(server.store, { ...(workspaceByKey(server.store, workspaceKey(workspace)) ?? workspace), worktree: checked });
            changed = true;
        }
    }

    // Session branches too: open ones, and thrown-away ones whose kept tip may go.
    for (const chatId of sessionIds()) {

        const branch = readSession(chatId)?.branch;

        if (!branch)
            continue;

        const checked = await checkWorktree(branch);

        if (checked !== branch) {

            saveSessionBranch(server, chatId, checked);
            changed = true;
        }
    }

    if (changed)
        server.toAll({ type: "eesha.listChanged" });

    // After the records: an old thrown-away record has put its kept commit on the list.
    await dropOldDiscarded();
}

/** How many worktrees are open in a repository: every workspace's, and every session branch's. */
export function openWorktrees(server: EeshaServer, repo: string): number {

    const key = folderKey(repo);

    return readWorkspaces(server.store).filter(one => worktreeOpen(one.worktree) && folderKey(one.worktree.repo) === key).length
        + sessionBranchesIn(server, key);
}

/** How many session branches (level 2) are open in a repository. */
export function sessionBranchesIn(server: EeshaServer, repoKey: string): number {

    return openSessionBranches(server).filter(one => folderKey(one.branch.repo) === repoKey).length;
}

/** The open session branches' folders (level 2), by folder key, with who has each. */
export function sessionBranchOwners(server: EeshaServer): Map<string, { name: string; branch: string }> {

    return new Map(openSessionBranches(server).map(one => [folderKey(one.branch.path), { name: `Session ${one.title}`, branch: one.branch.branch }]));
}

/**
 * The worktree a request is about: a session's own branch when it
 * sends `chatId` and that session (or the one it was copied from) has
 * one, else the workspace's (`key`). `anyState`: a finished one too.
 *
 * - `setupKey`: what its setup command runs under - the workspace's
 *   key, or the session that owns the branch.
 * - `session`: that owner, for a session branch.
 * - `busy()`: why it may not change now - a session working in it.
 */
export function worktreeTarget(server: EeshaServer, body: Record<string, unknown>, anyState = false): {
        worktree: WorkspaceWorktree; workspace?: Workspace; setupKey: string; session?: string; busy(): string | undefined;
    } | undefined {

    const own = isChatId(body.chatId) ? sessionBranchOf(body.chatId) : undefined;

    if (own && (anyState || own.branch.state === "open")) {

        const key = readSession(own.owner)?.workspace;
        const workspace = key ? workspaceByKey(server.store, key) : undefined;

        return {
            worktree: own.branch,
            ...(workspace ? { workspace } : {}),
            setupKey: own.owner,
            session: own.owner,
            busy: () => sessionBranchBusy(server, own.owner)
        };
    }

    const key = typeof body.key === "string" && body.key ? body.key : undefined;
    const workspace = key ? workspaceByKey(server.store, key) : undefined;

    if (!key || !workspace?.worktree)
        return undefined;

    return { worktree: workspace.worktree, workspace, setupKey: key, busy: () => worktreeBusy(server, key) };
}

/**
 * Finish on a session's own branch: `merge` - update from the work
 * item's branch, then move it forward in the work item's folder (a
 * fast-forward only) - or `discard`. Its folder is removed either way,
 * and the session can be read, not sent to.
 */
export async function finishSessionBranch(server: EeshaServer, response: http.ServerResponse, owner: string, branch: WorkspaceWorktree, workspace: Workspace | undefined, body: Record<string, unknown>): Promise<void> {

    const ending = body.ending === "merge" || body.ending === "discard" ? body.ending : undefined;

    if (!ending)
        return sendJson(response, 400, { problem: "Send the ending as merge or discard." });

    const workItem = workspace?.worktree;

    if (ending === "merge" && !worktreeOpen(workItem))
        return sendJson(response, 409, { problem: "The work item's worktree is not open any more, so there is nothing to merge back into. Throw the branch away instead." });

    const busy = sessionBranchBusy(server, owner);

    if (busy)
        return sendJson(response, 409, { problem: busy });

    if (ending === "discard")
        server.worktreeSetups.stop(owner);

    let ended: WorkspaceWorktree;

    try {

        ended = ending === "merge"
            ? await mergeWorktree(branch, { squash: body.squash === true, ...(typeof body.message === "string" ? { message: body.message } : {}), into: workItem!.path })
            : await finishWorktree(branch, "discard");

    } catch (error) {

        return sendJson(response, 409, { problem: (error as Error).message });
    }

    server.worktreeSetups.stop(owner);
    saveSessionBranch(server, owner, ended);
    server.toAll({ type: "eesha.listChanged" });

    const text = ended.state === "merged"
        ? `Merged into ${ended.base.branch} as ${ended.merged?.slice(0, 7)}. The session's folder was removed.`
        : `The branch ${ended.branch} and its folder were removed. Its last commit is kept for 14 days.`;

    // The session's thread says so, and so do its Go back copies'.
    noteSessions(server, sessionIds().filter(chatId => chatId === owner || readSession(chatId)?.branchOf === owner), text);

    return sendJson(response, 200, { ok: true, text });
}

/** Why a session branch may not change now: its session, or a Go back copy of it, is working. */
export function sessionBranchBusy(server: EeshaServer, owner: string): string | undefined {

    const busy = chatRows(server).filter(row => (row.chatId === owner || readSession(row.chatId)?.branchOf === owner) && (row.working || (row.later?.jobs ?? 0) > 0));

    return busy.length ? `Stop the session first: ${busy.map(row => row.title).join(", ")}.` : undefined;
}

/** Every session with an open branch of its own (level 2), with its name. */
export function openSessionBranches(server: EeshaServer): { chatId: string; title: string; workspace?: string; branch: WorkspaceWorktree }[] {

    const stored = server.store.get<unknown>(TITLES_KEY);
    const titles = stored && typeof stored === "object" ? stored as Record<string, unknown> : {};

    return sessionIds().flatMap(chatId => {

        const saved = readSession(chatId);

        if (!saved?.branch || saved.branch.state !== "open")
            return [];

        const title = typeof titles[chatId] === "string" && titles[chatId] ? titles[chatId] as string : saved.branch.branch;

        return [{ chatId, title, ...(saved.workspace ? { workspace: saved.workspace } : {}), branch: saved.branch }];
    });
}

/**
 * A new session's own branch (level 2) in a workspace with an open
 * worktree: made beside the work item's, its setup files copied in and
 * its setup command started (a message waits for it). Gives back the
 * session's folders - the branch's folder first - and the record.
 */
export async function makeOwnBranch(server: EeshaServer, chatId: string, workspace: Workspace, folders: readonly string[], text: string): Promise<{ folders: string[]; branch: WorkspaceWorktree } | { problem: string }> {

    const workItem = workspace.worktree;

    if (!worktreeOpen(workItem))
        return { problem: "This workspace has no open worktree, so a session cannot have its own branch in it." };

    if (openWorktrees(server, workItem.repo) >= WORKTREE_LIMIT)
        return { problem: `This repository has ${WORKTREE_LIMIT} open worktrees already, the most it may have. Finish a session branch or a work item first.` };

    const last6 = chatId.slice(-6).toLowerCase();
    const number = workspace.link ? workspace.link.id.split("#").pop()! : path.basename(workItem.path);

    let branch: WorkspaceWorktree;

    try {

        branch = await makeSessionBranch(workItem, {
            branch: sessionBranchName(workspace.link, text, chatId),
            folderName: `${number}-${last6}`,
            label: workspace.name
        });

    } catch (error) {

        return { problem: (error as Error).message };
    }

    if (workspace.worktreeSetup) {

        copySetupFiles(workspace.folders[0]!, branch.folder, workspace.worktreeSetup.copy);

        if (workspace.worktreeSetup.run)
            server.worktreeSetups.start(chatId, branch.folder, workspace.worktreeSetup.run);
    }

    // The work item's folder gives way to the branch's; extra folders stay.
    return { folders: [branch.folder, ...folders.filter(one => !isUnder(one, workItem.path))], branch };
}

/** A session's branch changed (made, finished, checked): saved in its session file. */
export function saveSessionBranch(server: EeshaServer, chatId: string, branch: WorkspaceWorktree): void {

    const saved = readSession(chatId);

    if (saved)
        writeSession(chatId, { ...saved, branch });
}

/**
 * Git's "already checked out" or "already used by worktree" error, with
 * the workspace named when the folder git names is one of ours.
 */
export function checkedOutWhere(server: EeshaServer, message: string): string {

    const at = /(?:checked out at|used by worktree at) '([^']+)'/.exec(message)?.[1];

    if (!at)
        return message;

    const owner = readWorkspaces(server.store).find(one => one.worktree && worktreeOpen(one.worktree) && folderKey(one.worktree.path) === folderKey(path.resolve(at)));

    return owner
        ? `The branch is already checked out in the worktree of workspace '${owner.name}'. Finish that work item first, or pick another branch.`
        : `The branch is already checked out at ${at}. Switch that folder to another branch first, or pick another branch.`;
}

/**
 * Why a workspace's worktree may not be changed now: a session of it
 * is working or has a background job running there. Nothing when it may.
 */
export function worktreeBusy(server: EeshaServer, key: string): string | undefined {

    const busy = chatRows(server).filter(row => row.workspace === key && (row.working || (row.later?.jobs ?? 0) > 0));

    return busy.length
        ? `Stop the session${busy.length === 1 ? "" : "s"} still working first: ${busy.map(row => row.title).join(", ")}.`
        : undefined;
}
