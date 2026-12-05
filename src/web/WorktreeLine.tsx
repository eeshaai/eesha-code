import React, { useEffect, useState } from "react";
import { Button } from "../view/ui";
import { API, type Workspace, workspaceKey, worktreeOpen } from "../server/protocol";
import { bridge } from "./bridge";
import { count, useWorktreeView } from "./worktreeLine/shared";

export { FinishWorkItem } from "./worktreeLine/FinishWorkItem";
export { WorktreeFolders } from "./worktreeLine/WorktreeFolders";

/*
 * A work item's worktree on the page (server/worktrees.ts):
 *
 * 1. `WorktreeLine`, above the message box of every session in a
 *    workspace with an open worktree: its branch, what it started from,
 *    commits so far, files not committed, how far the base moved on with
 *    Update from <base>, the pull request once one is open, and Finish
 *    work item.
 * 2. `FinishWorkItem`, the window behind Finish work item (also on the
 *    workspace menu):
 *    - Files not committed, with a message box and Commit.
 *    - Merge into <base>: updates from the base first, then moves the
 *      base forward (a fast-forward only); "As one commit" squashes.
 *    - Push and open a pull request, linked to the work item. The
 *      worktree stays, for review fixes.
 *    - Keep the branch.
 *    - Throw it away - asks once more, with what is lost.
 *    Merge, Keep and Throw away remove the worktree's folder and archive
 *    the workspace.
 */

/**
 * The line above the message box. `again` is the session's git status:
 * the line is read again each time it changes, so its numbers follow
 * the agent's edits and your commits.
 */
export function WorktreeLine({ workspace, chatId, again, onFinish, onNote }: {
    workspace: Workspace;
    /** The session shown: when it is on a branch of its own, the line is that branch's. */
    chatId?: string;
    again?: unknown;
    /** Finish… was clicked. `session`: on the session's own branch. */
    onFinish(session: boolean): void;
    onNote(text: string): void;
}): React.JSX.Element | null {

    const key = workspaceKey(workspace);
    const { view, reload } = useWorktreeView(key, again, chatId);
    const [updating, setUpdating] = useState(false);
    const [starting, setStarting] = useState(false);
    const [showLast, setShowLast] = useState(false);
    const session = view?.session === true;
    const sent = { key, ...(chatId ? { chatId } : {}) };
    const worktree = session ? view!.worktree : workspace.worktree;
    const setup = view?.setup;

    // While the setup command runs, read the line again every 2 seconds.
    useEffect(() => {

        if (setup?.state !== "running")
            return;

        const timer = setTimeout(reload, 2000);

        return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [setup?.state, view]);

    // A session branch already finished: the thread says so, and the line goes.
    if (!worktree || (session && !worktreeOpen(worktree)))
        return null;

    const base = worktree.base.branch;
    const from = base ?? worktree.base.commit.slice(0, 7);

    const update = async (): Promise<void> => {

        setUpdating(true);

        try {

            const answer = await bridge.request<{ text?: string }>(API.updateWorktree, sent);

            onNote(answer.problem ?? answer.text ?? "Updated.");

        } finally {

            setUpdating(false);
            reload();
        }
    };

    /** Run again, or Make it again: the two server steps that start the setup. */
    const start = async (route: string): Promise<void> => {

        setStarting(true);

        try {

            const answer = await bridge.request<{ text?: string }>(route, sent);

            if (answer.problem || answer.text)
                onNote(answer.problem ?? answer.text!);

        } finally {

            setStarting(false);
            reload();
        }
    };

    return (
        <div className="eesha-worktree-line" role="group" aria-label={session ? "Session branch" : "Work item branch"} title={worktree.path}>
            <span className="eesha-ws-tag">{worktree.branch}</span>
            <span>from {from}</span>
            {view?.missing
                ? (
                    <>
                        <span>The worktree folder is gone</span>
                        <Button size="xs" variant="secondary" fill="outline" disabled={starting} onClick={() => void start(API.remakeWorktree)}>
                            {starting ? "Making it…" : "Make it again"}
                        </Button>
                    </>
                )
                : view
                    ? (
                        <>
                            <span>{count(view.commits, "commit", "commits")}</span>
                            {view.files.length ? <span>{count(view.files.length, "file", "files")} not committed</span> : null}
                            {view.conflict ? <span>Conflict from an update, in the worktree: fix it, then commit</span> : null}
                            {view.behind && base && !view.conflict
                                ? (
                                    <>
                                        <span>{base} moved {count(view.behind, "commit", "commits")}</span>
                                        <Button size="xs" variant="secondary" fill="outline" disabled={updating} onClick={() => void update()}>
                                            {updating ? "Updating…" : `Update from ${base}`}
                                        </Button>
                                    </>
                                )
                                : null}
                        </>
                    )
                    : null}
            {setup
                ? (
                    <>
                        <span title={setup.command}>
                            {setup.state === "running" ? "Setup running…" : setup.state === "failed" ? "Setup failed" : "Setup done"}
                        </span>
                        {setup.state !== "running" && setup.last
                            ? <Button size="xs" fill="ghost" variant="secondary" aria-expanded={showLast} onClick={() => setShowLast(open => !open)}>{showLast ? "Hide output" : "Output"}</Button>
                            : null}
                        {setup.state !== "running"
                            ? <Button size="xs" variant="secondary" fill="outline" disabled={starting} onClick={() => void start(API.runWorktreeSetup)}>Run again</Button>
                            : null}
                    </>
                )
                : null}
            {worktree.pr ? <a href={worktree.pr} target="_blank" rel="noreferrer">Pull request</a> : null}
            <Button size="xs" variant="secondary" fill="outline" onClick={() => onFinish(session)}>{session ? "Finish session branch…" : "Finish work item…"}</Button>
            {showLast && setup?.last ? <pre className="eesha-worktree-setup-output">{setup.last}</pre> : null}
        </div>
    );
}
