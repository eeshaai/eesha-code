import React, { useEffect, useState } from "react";

import { Button, Checkbox, ConfirmModal, Input, Modal, Textarea } from "../view/ui";
import { API, type Workspace, type WorktreeFolderView, type WorktreeView, workspaceKey, worktreeOpen } from "../server/protocol";
import { bridge } from "./bridge";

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

/** "1 commit", "3 commits". */
function count(number: number, one: string, many: string): string {

    return `${number} ${number === 1 ? one : many}`;
}

/**
 * A workspace's worktree as it is now - or, with `chatId` of a session
 * on its own branch, that branch. Read again whenever `again` changes,
 * or `reload` is called.
 */
function useWorktreeView(key: string, again?: unknown, chatId?: string): { view?: WorktreeView; problem?: string; reload(): void } {

    const [state, setState] = useState<{ view?: WorktreeView; problem?: string }>({});
    const [round, setRound] = useState(0);

    useEffect(() => {

        let live = true;

        void bridge.request<WorktreeView>(API.worktreeState, { key, ...(chatId ? { chatId } : {}) })
            .then(answer => { if (live) setState(answer.problem ? { problem: answer.problem } : { view: answer }); })
            .catch(error => { if (live) setState({ problem: (error as Error).message }); });

        return () => { live = false; };
    }, [key, again, round, chatId]);

    return { ...state, reload: () => setRound(now => now + 1) };
}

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

/**
 * The Finish work item window. `ai`: this tab shows a session of the
 * workspace, so the AI buttons can write the messages. `onDone` is told
 * what happened after a step worked; `ended` is true when the worktree
 * is gone and the window closes.
 */
export function FinishWorkItem({ workspace, chatId, ai, onClose, onDone }: {
    workspace: Workspace;
    /** A session on its own branch: the window finishes that branch - merge back, or throw away. */
    chatId?: string;
    ai: boolean;
    onClose(): void;
    onDone(text: string, ended: boolean): void;
}): React.JSX.Element {

    const key = workspaceKey(workspace);
    const { view, problem: readProblem, reload } = useWorktreeView(key, undefined, chatId);
    const session = chatId !== undefined;
    const openBranches = view?.sessionBranches ?? [];
    const [problem, setProblem] = useState<string | undefined>();
    const [running, setRunning] = useState<string | undefined>();
    const [confirmDiscard, setConfirmDiscard] = useState(false);

    const [commitText, setCommitText] = useState("");
    const [squash, setSquash] = useState(false);
    const [squashText, setSquashText] = useState<string | undefined>();
    const [prTitle, setPrTitle] = useState<string | undefined>();
    const [prBody, setPrBody] = useState<string | undefined>();

    const worktree = session ? view?.worktree : workspace.worktree;
    const branch = worktree?.branch ?? "";
    const base = worktree?.base.branch;
    const files = view?.files ?? [];
    const commits = view?.commits ?? 0;
    const subjects = view?.subjects ?? [];

    // What the boxes start with, until you type: the branch's own commits.
    const oneCommitText = squashText ?? (subjects.length === 1 ? subjects[0]! : `${workspace.link ? `${workspace.link.id} ` : ""}${workspace.link?.title ?? branch}\n\n${subjects.map(one => `- ${one}`).join("\n")}`.trim());
    const title = prTitle ?? (subjects.length === 1 ? subjects[0]! : workspace.link?.title ?? branch);
    const body = prBody ?? subjects.map(one => `- ${one}`).join("\n");

    const busy = running !== undefined;
    const clean = view !== undefined && !files.length && !view.conflict;

    /** Runs one step. Gives back whether it worked. */
    const step = async (name: string, route: string, sent: Record<string, unknown>, ends: boolean): Promise<boolean> => {

        setRunning(name);
        setProblem(undefined);

        try {

            const answer = await bridge.request<{ text?: string }>(route, { key, ...(chatId ? { chatId } : {}), ...sent });

            if (answer.problem) {

                setProblem(answer.problem);
                return false;
            }

            onDone(answer.text ?? "Done.", ends);

            return true;

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

            return false;

        } finally {

            setRunning(undefined);
            reload();
        }
    };

    /** The AI button of a box. */
    const write = async (what: "commit" | "pr"): Promise<void> => {

        setRunning(`ai-${what}`);
        setProblem(undefined);

        try {

            if (what === "commit") {

                const answer = await bridge.request<{ message?: string }>(API.gitMessage, { view: bridge.view, root: worktree?.path });

                if (answer.message)
                    setCommitText(answer.message);
                else
                    setProblem(answer.problem ?? "The AI wrote nothing.");

                return;
            }

            const answer = await bridge.request<{ title?: string; body?: string }>(API.worktreePrText, { view: bridge.view, key });

            if (answer.title) {

                setPrTitle(answer.title);
                setPrBody(answer.body ?? "");

            } else
                setProblem(answer.problem ?? "The AI wrote nothing.");

        } finally {

            setRunning(undefined);
        }
    };

    // What Throw it away loses, in words.
    const lost = [
        commits ? count(commits, "commit", "commits") : "",
        files.length ? `${count(files.length, "file", "files")} not committed` : ""
    ].filter(Boolean).join(" and ");

    // Why Merge or Push cannot run yet.
    const notReady = !view ? "Reading the worktree…"
        : files.length ? "Commit the files above first."
            : view.conflict ? "Fix the conflict in the worktree and commit first."
                : !base ? "It started from no branch."
                    : !session && openBranches.length ? "Finish the session branches above first."
                        : undefined;

    // Merge and Keep wait for the work item's open session branches.
    const waitsForBranches = !session && openBranches.length > 0;

    return (
        <Modal show onHide={onClose} className="eesha-finish-modal">
            <Modal.Header closeButton onClose={onClose}>
                <Modal.Title>{session ? "Finish session branch" : "Finish work item"}</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <p className="eesha-workspace-quiet">
                    Branch <b>{branch}</b>{worktree ? `, from ${base ?? worktree.base.commit.slice(0, 7)}` : ""}.
                    {view ? ` ${count(commits, "commit", "commits")} on it so far.` : ""}
                    {view?.behind && base ? ` ${base} moved ${count(view.behind, "commit", "commits")} since: Merge updates from it first.` : ""}
                </p>

                {readProblem ? <p className="eesha-new-spec-problem" role="alert">{readProblem}</p> : null}

                {openBranches.length
                    ? (
                        <section className="eesha-finish-choice eesha-finish-choice--wide" aria-label="Session branches still open">
                            <div>
                                <b>{count(openBranches.length, "session branch", "session branches")} still open</b>
                                <p>{openBranches.map(one => `${one.branch} (${one.title})`).join(", ")}</p>
                                <p>Merge each back from its session's line first if you want its work in. Throw it away removes them too.</p>
                            </div>
                        </section>
                    )
                    : null}

                {files.length
                    ? (
                        <section className="eesha-finish-choice eesha-finish-choice--wide" aria-label="Files not committed">
                            <div>
                                <b>{count(files.length, "file", "files")} not committed</b>
                                <div className="eesha-finish-files">{files.join("\n")}</div>
                                <Textarea aria-label="Commit message" rows={3} placeholder="Commit message" value={commitText} onChange={event => setCommitText(event.target.value)} />
                            </div>
                            <div className="eesha-finish-buttons">
                                {ai
                                    ? <Button size="sm" variant="secondary" fill="outline" disabled={busy} onClick={() => void write("commit")}>{running === "ai-commit" ? "Writing…" : "AI"}</Button>
                                    : null}
                                <Button size="sm" variant="primary" disabled={busy || !commitText.trim()} onClick={() => void step("commit", API.commitWorktree, { message: commitText }, false).then(ok => { if (ok) setCommitText(""); })}>
                                    {running === "commit" ? "Committing…" : "Commit"}
                                </Button>
                            </div>
                        </section>
                    )
                    : null}

                {base
                    ? (
                        <section className="eesha-finish-choice eesha-finish-choice--wide" aria-label={`Merge into ${base}`}>
                            <div>
                                <b>{session ? `Merge back into ${base}` : `Merge into ${base}`}</b>
                                {session
                                    ? <p>Updates from {base} first, then moves {base} forward to this branch in the work item's folder. Git refuses, and changes nothing, when files changed there are the same ones. Then this branch's folder is removed.</p>
                                    : <p>Moves {base} forward to this branch, in your clone too when it has {base} checked out. Git refuses, and changes nothing, when you changed the same files there. Then the worktree is removed.</p>}
                                <Checkbox size="sm" label="As one commit" checked={squash} onChange={event => setSquash(event.target.checked)} />
                                {squash
                                    ? <Textarea aria-label="Message of the one commit" rows={4} value={oneCommitText} onChange={event => setSquashText(event.target.value)} />
                                    : null}
                                {notReady ? <p>{notReady}</p> : null}
                            </div>
                            <div className="eesha-finish-buttons">
                                <Button size="sm" variant="primary" disabled={busy || !clean || !commits || waitsForBranches || (squash && !oneCommitText.trim())}
                                    onClick={() => void step("merge", API.finishWorktree, { ending: "merge", squash, ...(squash ? { message: oneCommitText } : {}) }, true)}>
                                    {running === "merge" ? "Merging…" : session ? "Merge back" : `Merge into ${base}`}
                                </Button>
                            </div>
                        </section>
                    )
                    : null}

                {base && !session
                    ? (
                        <section className="eesha-finish-choice eesha-finish-choice--wide" aria-label="Push and open a pull request">
                            <div>
                                <b>Push and open a pull request</b>
                                {worktree?.pr
                                    ? <p>A pull request is open: <a href={worktree.pr} target="_blank" rel="noreferrer">{worktree.pr}</a>. Push again with Push in the Git panel.</p>
                                    : (
                                        <>
                                            <p>Pushes the branch and opens a pull request into {base}{workspace.link ? `, linked to ${workspace.link.kind === "workitem" ? `work item ${workspace.link.id}` : workspace.link.id}` : ""}. Needs the connector of the remote, with pull requests on Read and write. The worktree stays, for review fixes.</p>
                                            <Input size="sm" aria-label="Pull request title" placeholder="Title" value={title} onChange={event => setPrTitle(event.target.value)} />
                                            <Textarea aria-label="Pull request text" rows={4} placeholder="What changed and why" value={body} onChange={event => setPrBody(event.target.value)} />
                                        </>
                                    )}
                            </div>
                            {worktree?.pr
                                ? null
                                : (
                                    <div className="eesha-finish-buttons">
                                        {ai
                                            ? <Button size="sm" variant="secondary" fill="outline" disabled={busy || !commits} onClick={() => void write("pr")}>{running === "ai-pr" ? "Writing…" : "AI"}</Button>
                                            : null}
                                        <Button size="sm" variant="primary" disabled={busy || !clean || !commits || !title.trim()}
                                            onClick={() => void step("pr", API.pullRequestWorktree, { title, body }, false)}>
                                            {running === "pr" ? "Pushing…" : "Push and open"}
                                        </Button>
                                    </div>
                                )}
                        </section>
                    )
                    : null}

                {session
                    ? null
                    : (
                        <section className="eesha-finish-choice" aria-label="Keep the branch">
                            <div>
                                <b>Keep the branch</b>
                                <p>
                                    Removes the worktree's folder. The branch and its commits stay in your repository.
                                    {files.length ? " Commit or undo the files above first: removing the folder would lose them." : ""}
                                </p>
                            </div>
                            <Button size="sm" variant="secondary" fill="outline" disabled={!view || files.length > 0 || busy || waitsForBranches} onClick={() => void step("keep", API.finishWorktree, { ending: "keep" }, true)}>
                                {running === "keep" ? "Removing…" : "Keep the branch"}
                            </Button>
                        </section>
                    )}

                <section className="eesha-finish-choice" aria-label="Throw it away">
                    <div>
                        <b>Throw it away</b>
                        <p>
                            {session
                                ? "Removes this branch's folder and deletes the branch. The work item's branch is not touched."
                                : `Removes the worktree's folder and deletes the branch here${openBranches.length ? ", with the session branches above" : ""}. A copy of the branch on the remote is not touched.`}
                        </p>
                    </div>
                    {confirmDiscard
                        ? null
                        : <Button size="sm" variant="danger" disabled={!view || busy} onClick={() => setConfirmDiscard(true)}>Throw it away…</Button>}
                </section>

                {confirmDiscard
                    ? (
                        <div className="eesha-finish-choice" role="alert">
                            <p>
                                {lost ? `This loses ${lost}. ` : ""}
                                The branch's last commit stays reachable for 14 days as refs/eesha/discarded/{branch}.
                            </p>
                            <div className="eesha-finish-buttons">
                                <Button size="sm" variant="secondary" fill="outline" disabled={busy} onClick={() => setConfirmDiscard(false)}>Cancel</Button>
                                <Button size="sm" variant="danger" disabled={busy} onClick={() => void step("discard", API.finishWorktree, { ending: "discard" }, true)}>
                                    {running === "discard" ? "Throwing away…" : "Throw it away"}
                                </Button>
                            </div>
                        </div>
                    )
                    : null}

                <p className="eesha-ws-hint">
                    {session
                        ? "Both end this session's branch. The session can still be read, not sent to."
                        : "Merge, Keep and Throw away archive the workspace. Its sessions can still be read."}
                </p>

                {problem ? <p className="eesha-new-spec-problem" role="alert">{problem}</p> : null}
            </Modal.Body>
            <Modal.Footer>
                <Button variant="secondary" fill="outline" size="sm" onClick={onClose}>Close</Button>
            </Modal.Footer>
        </Modal>
    );
}

/** "12 MB", "340 KB". */
function size(bytes: number): string {

    if (bytes >= 1024 ** 3)
        return `${(bytes / 1024 ** 3).toFixed(1)} GB`;

    if (bytes >= 1024 ** 2)
        return `${Math.round(bytes / 1024 ** 2)} MB`;

    return `${Math.round(bytes / 1024)} KB`;
}

/**
 * Settings › Storage, under the library's part: every folder under
 * ~/.eesha/wt, whose it is, and how big. A folder nothing uses any more
 * (its workspace was removed by hand, say) can be removed here; a used
 * one is ended with Finish work item instead.
 */
export function WorktreeFolders(): React.JSX.Element {

    const [folders, setFolders] = useState<WorktreeFolderView[] | undefined>();
    const [problem, setProblem] = useState<string | undefined>();
    const [removing, setRemoving] = useState<WorktreeFolderView | undefined>();
    const [round, setRound] = useState(0);

    useEffect(() => {

        let live = true;

        void bridge.request<{ folders?: WorktreeFolderView[] }>(API.worktreeFolders, {})
            .then(answer => { if (live) { setFolders(answer.folders ?? []); setProblem(answer.problem); } })
            .catch(error => { if (live) setProblem((error as Error).message); });

        return () => { live = false; };
    }, [round]);

    const remove = async (folder: WorktreeFolderView): Promise<void> => {

        setRemoving(undefined);

        try {

            const answer = await bridge.request(API.removeWorktreeFolder, { path: folder.path });

            setProblem(answer.problem);

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setRound(now => now + 1);
        }
    };

    // Settings rows, like the rest of Storage: the folder and a grey line
    // under it (who uses it, its branch, its size), Remove on the right.
    return (
        <section className="ee-settings__group" aria-label="Worktrees">
            <h2 className="ee-settings__heading">Worktrees</h2>
            <p className="ee-settings__quiet">The folders under ~/.eesha/wt. Each open work item with its own worktree has one.</p>
            {problem ? <p className="ee-settings__problem" role="alert">{problem}</p> : null}
            {!folders
                ? <p className="ee-settings__quiet">Loading…</p>
                : !folders.length
                    ? <p className="ee-settings__quiet">None.</p>
                    : (
                        <ul>
                            {folders.map(folder => (
                                <li key={folder.path} className="ee-settings__row">
                                    <div className="ee-settings__row-text">
                                        <span className="ee-settings__row-name ee-settings__path" title={folder.path}>{folder.path}</span>
                                        <span className="ee-settings__row-note">
                                            {folder.owner ?? "Not used"}
                                            {folder.branch ? <> · <code>{folder.branch}</code></> : null}
                                            {` · ${size(folder.bytes)}${folder.more ? "+" : ""}`}
                                        </span>
                                    </div>
                                    {!folder.owner
                                        ? (
                                            <div className="ee-settings__row-control">
                                                <Button size="sm" variant="secondary" fill="outline" onClick={() => setRemoving(folder)}>Remove</Button>
                                            </div>
                                        )
                                        : null}
                                </li>
                            ))}
                        </ul>
                    )}
            {removing
                ? (
                    <ConfirmModal
                        text={`Remove ${removing.path}? Files in it that were not committed are lost. Commits stay in your clone.`}
                        confirm="Remove"
                        onCancel={() => setRemoving(undefined)}
                        onConfirm={() => void remove(removing)} />
                )
                : null}
        </section>
    );
}
