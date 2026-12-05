import * as http from "http";

import { logger } from "../../core/logging/logger";
import { blame, COMMIT_LIMIT, commitFiles, commitList, fileDiff, findRepos, GitError, isGitAction, isGraphRefs, repoLists, repoOf, repoStatus, RepoWatch, runAction } from "../git";
import { writeCommitMessage } from "../gitMessage";
import { API } from "../protocol";
import { moveToTrash } from "../storage";
import type { EeshaServer } from "../EeshaServer";
import { send, tabOf, viewScope, workingIn } from "./tabChats";
import { sendJson } from "./replies";

/*
 * Requests from the git panel.
 */

/**
 * The git panel's requests.
 * Only the repositories this tab's chat's folders give; nothing that
 * changes a repository while the chat's agent is working.
 */
export async function git(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    const tab = tabOf(server, body.view);
    const scope = viewScope(server, tab, body);

    if (!tab || !scope)
        return sendJson(response, 409, { problem: "This tab shows no session and no workspace - reload the page." });

    if (route === API.gitMessage && body.stop === true) {

        tab.gitJob?.stop();

        return sendJson(response, 200, { ok: true });
    }

    const repos = await findRepos(scope.folders);

    if (route === API.gitWatch) {

        if (body.on === true) {

            tab.gitWatch ??= new RepoWatch(root => send(server, tab, { type: "eesha.gitChanged", root }));
            tab.gitWatch.set(repos.map(repo => repo.root));

        } else {

            tab.gitWatch?.close();
            tab.gitWatch = undefined;
        }

        return sendJson(response, 200, { ok: true });
    }

    if (route === API.gitStatus) {

        // The folders may have changed since the watch started.
        tab.gitWatch?.set(repos.map(repo => repo.root));

        const read = await Promise.all(repos.map(async repo => {

            try {

                return { status: await repoStatus(repo) };

            } catch (error) {

                return { problem: { root: repo.root, problem: (error as Error).message } };
            }
        }));

        return sendJson(response, 200, {
            repos: read.flatMap(one => one.status ? [one.status] : []),
            problems: read.flatMap(one => one.problem ? [one.problem] : [])
        });
    }

    const repo = repoOf(repos, body.root);

    if (!repo)
        return sendJson(response, 404, { problem: "That repository is not in these folders any more." });

    try {

        switch (route) {

            case API.gitLists:
                return sendJson(response, 200, await repoLists(repo));

            case API.gitCommits: {

                // Absent: Auto, from the newest commit. `line`: only the branch's own line, for "Undo commits till".
                const refs = body.refs ?? { kind: "auto" };
                const skip = body.skip ?? 0;
                const limit = body.limit ?? COMMIT_LIMIT;

                if (!isGraphRefs(refs) || typeof skip !== "number" || !Number.isInteger(skip) || skip < 0 || skip > 100_000)
                    return sendJson(response, 400, { problem: "Say which branches and which commits to show." });

                if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > COMMIT_LIMIT)
                    return sendJson(response, 400, { problem: "Say how many commits to show." });

                if (body.line !== undefined && typeof body.line !== "boolean")
                    return sendJson(response, 400, { problem: "Say how many commits to show." });

                return sendJson(response, 200, await commitList(repo, { refs, skip, limit, ...(body.line === true ? { line: true } : {}) }));
            }

            case API.gitCommitFiles:
                return sendJson(response, 200, await commitFiles(repo, typeof body.hash === "string" ? body.hash : ""));

            case API.gitDiff: {

                const ask = body.ask as Record<string, unknown> | undefined;

                if (!ask || !["staged", "changes", "conflict", "commit"].includes(ask.side as string))
                    return sendJson(response, 400, { problem: "Say which diff to show." });

                return sendJson(response, 200, await fileDiff(repo, ask as never));
            }

            // The path is checked in `blame`: inside the repository, relative to it.
            case API.gitBlame:
                return sendJson(response, 200, await blame(repo, body.path));

            case API.gitAction: {

                if (workingIn(server, scope))
                    return sendJson(response, 409, { problem: "An agent is working in these folders. Wait for it to finish, or stop it, then try again." });

                if (!isGitAction(body.action))
                    return sendJson(response, 400, { problem: "Not a git action." });

                const text = await runAction(repo, body.action, { trash: moveToTrash });

                return sendJson(response, 200, { ok: true, ...(text ? { text } : {}) });
            }

            case API.gitMessage: {

                // The message is written by the session's own AI: with no session there is none.
                const entry = scope.entry;

                if (!entry)
                    return sendJson(response, 409, { problem: "Open a session to write the message with AI." });

                if (tab.gitJob)
                    return sendJson(response, 409, { problem: "Already writing a message - click the AI button again to stop it." });

                let stopped = false;
                let stopSession: (() => void) | undefined;

                const job = { stop: () => { stopped = true; stopSession?.(); } };

                tab.gitJob = job;

                try {

                    const message = await writeCommitMessage({
                        ai: await entry.controller.sideJobAi(),
                        root: repo.root,
                        workerPath: server.workerPath,
                        onStop: stop => { stopSession = stop; },
                        stopped: () => stopped
                    });

                    return sendJson(response, 200, { message });

                } finally {

                    if (tab.gitJob === job)
                        tab.gitJob = undefined;
                }
            }
        }

    } catch (error) {

        // Git's own words for a git failure; ours for a check that refused.
        if (!(error instanceof GitError))
            logger.warning(`Eesha Code: git panel ${route} failed. ${(error as Error).message}`);

        return sendJson(response, 200, { problem: (error as Error).message });
    }

    sendJson(response, 404, { problem: "Not found." });
}
