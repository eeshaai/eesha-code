import { useEffect, useRef } from "react";

import { groupsOf, panelCommitInfo, splitPath } from "../../view/git/gitStatusView";
import { type BranchPick, type GitPanelCommit, type GitPanelCommitInfo, type GitPanelMenuEntry, type GitPanelRow } from "../../view/ui";
import { API, GitAction, GitCommitDetails, GitDiffAsk, GitStatus, PromptRequest } from "../../server/protocol";
import { type GitAsk } from "../gitView";
import { runGitAction } from "../gitRequest";
import type { useGitData } from "./gitData";
import { copy, request, type MenuEntry } from "../GitPane";
import type GitPane from "../GitPane";

/** The panel's actions: running one, branches, tags, stashes, steps from the footer, commit, the AI message, diffs and commit details. */
export function useGitActions(p: Pick<ReturnType<typeof useGitData>, "setBusy" | "note" | "tellRef" | "load" | "setDialog" | "loadLists" | "setBranchText" | "busy" | "messages" | "setMessages" | "writing" | "setWriting" | "repos" | "infoAsked" | "setInfos" | "infos" | "off"> & { running: Parameters<typeof GitPane>[0]["running"]; footerAsk: Parameters<typeof GitPane>[0]["ask"]; onOpenDiff: Parameters<typeof GitPane>[0]["onOpenDiff"] }) {

    const { setBusy, note, tellRef, load, setDialog, loadLists, setBranchText, running, busy, footerAsk, messages, setMessages, writing, setWriting, repos, onOpenDiff, infoAsked, setInfos, infos, off } = p;

    /**
     * Runs one action; git's words go under the repository's name. True
     * when it worked. `tell`: a step from the footer - the page is told
     * too, since the Git view may be closed.
     */
    const act = async (root: string, action: GitAction, tell = false): Promise<boolean> => {

        setBusy(root);
        note(root, undefined);

        try {

            const answer = await runGitAction(root, action);

            if (!answer.ok) {

                note(root, { text: answer.problem, error: true });

                if (tell)
                    tellRef.current?.(answer.problem, true);

                return false;
            }

            if (answer.text) {

                note(root, { text: answer.text });

                if (tell)
                    tellRef.current?.(answer.text, false);
            }

            return true;

        } finally {

            setBusy(undefined);

            // The status, the open graph and the branch lists are read again here.
            await load();
        }
    };

    const ask = (prompt: PromptRequest, run: (value: string) => void): void => setDialog({ kind: "prompt", prompt, run });

    const confirm = (text: string, action: string, run: () => void): void => ask({ kind: "confirm", text, action }, () => run());

    const pickBranch = async (root: string, title: string, remote: boolean, run: (pick: BranchPick) => void, allowCreate = false): Promise<void> => {

        if (!await loadLists(root))
            return;

        setBranchText("");
        setDialog({ kind: "branch", title, root, remote, allowCreate, run });
    };

    /** Switch branch: the branch window, with local and remote branches; a new name typed there makes that branch. */
    const switchBranch = (root: string, tell = false): void => void pickBranch(root, "Switch to a branch", true, pick => {
        setDialog(undefined);
        void act(root, "create" in pick ? { kind: "createBranch", name: pick.create } : { kind: "switch", branch: pick.branch.name, remote: pick.branch.remote }, tell);
    }, true);

    /** Create branch: a new branch from the commit checked out now - or from `from`, a branch, tag or commit - then switch to it. */
    const newBranch = (root: string, tell = false, from?: { ref: string; label: string }): void => setDialog({
        kind: "form", title: "Create branch",
        text: `A new branch from ${from ? from.label : "the commit checked out now"}. The panel switches to it.`,
        fields: [{ key: "name", label: "Branch name", required: true }], submit: "Create",
        run: values => { setDialog(undefined); void act(root, { kind: "createBranch", name: values.name.trim(), ...(from ? { from: from.ref } : {}) }, tell); }
    });

    /** Create tag: on the commit checked out now, or on `at`. With a message it is an annotated tag. */
    const newTag = (root: string, at?: { hash: string; label: string }): void => setDialog({
        kind: "form", title: "Create tag", text: `A tag on ${at ? at.label : "the commit checked out now"}. With a message it is an annotated tag.`,
        fields: [{ key: "name", label: "Tag name", required: true }, { key: "message", label: "Message" }], submit: "Create",
        run: values => { setDialog(undefined); void act(root, { kind: "createTag", name: values.name.trim(), message: values.message, ...(at ? { at: at.hash } : {}) }); }
    });

    /** Rename a local branch. */
    const renameBranch = (root: string, from: string): void => setDialog({
        kind: "form", title: "Rename branch", fields: [{ key: "name", label: "New name", value: from, required: true }], submit: "Rename",
        run: values => { setDialog(undefined); void act(root, { kind: "renameBranch", from, to: values.name.trim() }); }
    });

    /** Delete a local branch. Git refuses one that is not merged: one more question, then force. */
    const deleteBranch = async (root: string, name: string): Promise<void> => {

        if (await act(root, { kind: "deleteBranch", name }))
            return;

        confirm(`Git did not delete '${name}': its commits are not merged into another branch. Delete it anyway? Those commits are then only reachable by their ids.`,
            "Delete anyway", () => void act(root, { kind: "deleteBranch", name, force: true }));
    };

    /** Stash all changes, with an optional message. */
    const stashAll = (root: string, tell = false): void => setDialog({
        kind: "form", title: "Stash all changes", text: "Puts every change aside - new files too - and leaves the files as in the last commit.",
        fields: [{ key: "message", label: "Message" }], submit: "Stash",
        run: values => { setDialog(undefined); void act(root, { kind: "stash", message: values.message }, tell); }
    });

    const dropStash = (root: string, index: number, text: string): void =>
        confirm(`Drop the stash '${text}'? It cannot be brought back from here.`, "Drop", () => void act(root, { kind: "stashDrop", index }));

    // A step from the footer's branch popup: each `id` runs once.
    const askDone = useRef<number | undefined>(undefined);
    const askRun = useRef<(next: GitAsk) => void>(() => undefined);

    askRun.current = next => {

        if (running || busy !== undefined)
            return tellRef.current?.(running ? "The agent is working: git steps wait until it stops." : "Another git step is still running.", true);

        const { root, step } = next;

        switch (step.kind) {
            case "pull": return void act(root, { kind: "pull" }, true);
            case "push": return void act(root, { kind: "push" }, true);
            case "sync": return void act(root, { kind: "sync" }, true);
            case "fetch": return void act(root, { kind: "fetch" }, true);
            case "switch": return void act(root, { kind: "switch", branch: step.branch }, true);
            case "newBranch": return newBranch(root, true);
            case "stash": return stashAll(root, true);
            case "allBranches": return switchBranch(root, true);
        }
    };

    useEffect(() => {

        if (!footerAsk || askDone.current === footerAsk.id)
            return;

        askDone.current = footerAsk.id;
        askRun.current(footerAsk);

    }, [footerAsk]);

    /**
     * Commits. `then`: push or sync after it ("Commit & Push", "Commit &
     * Sync"). A branch with no upstream has nothing to sync with, so it is
     * pushed instead - which publishes it.
     */
    const commit = (repo: GitStatus, how: "commit" | "all" | "amend", then?: "push" | "sync"): void => {

        const message = messages[repo.root] ?? "";
        const groups = groupsOf(repo.files);

        if (how !== "amend" && !message.trim())
            return note(repo.root, { text: "Type a commit message first - or use the AI button to write one.", error: true });

        if (how !== "amend" && !groups.staged.length && !groups.changes.length && !groups.conflicts.length)
            return note(repo.root, { text: "Nothing to commit - no file has changed.", error: true });

        const after = then === "sync" && !repo.upstream ? "push" : then;

        const run = async (all: boolean): Promise<void> => {

            if (await act(repo.root, { kind: "commit", message, ...(all ? { all: true } : {}), ...(how === "amend" ? { amend: true } : {}), ...(after ? { then: after } : {}) }))
                setMessages(current => ({ ...current, [repo.root]: "" }));
        };

        // Nothing staged: ask to stage everything.
        if (how === "commit" && !groups.staged.length)
            return confirm("There are no staged changes. Stage all the changes and commit them?", "Stage all and commit", () => void run(true));

        void run(how === "all");
    };

    /** The AI button: a message from a hidden session, or - while one runs - stop it. */
    const writeMessage = async (root: string): Promise<void> => {

        if (writing === root) {

            void request(API.gitMessage, { stop: true });

            return;
        }

        setWriting(root);
        note(root, undefined);

        try {

            const answer = await request<{ message?: string }>(API.gitMessage, { root });

            if (answer.message !== undefined)
                setMessages(current => ({ ...current, [root]: answer.message! }));
            else if (answer.problem !== "Stopped.")
                note(root, { text: answer.problem ?? "No message came back.", error: true });

        } catch {

            note(root, { text: "Could not reach the server.", error: true });

        } finally {

            setWriting(current => current === root ? undefined : current);
        }
    };

    /** A file's diff as a tab: its name, and a hover text with the repository when there are several. */
    const openDiff = (root: string, path: string, where: string, diffAsk: GitDiffAsk, keep: boolean) => {

        const several = (repos?.length ?? 0) > 1;
        const repoName = several ? repos?.find(one => one.root === root)?.name : undefined;

        onOpenDiff({ root, title: splitPath(path).name, tip: `${repoName ? `${repoName}: ` : ""}${path} - ${where}`, ask: diffAsk }, keep);
    };

    /** A changed file's diff: what its list compares. */
    const openRowDiff = (root: string, row: GitPanelRow, keep: boolean): void => {

        const side: GitDiffAsk["side"] = row.group === "conflicts" ? "conflict" : row.group === "staged" ? "staged" : "changes";
        const where = row.group === "staged" ? "last commit and staged" : row.group === "conflicts" ? "last commit and now, with the conflict marks" : row.letter === "U" ? "new file" : "staged and now";

        openDiff(root, row.file.path, where, { side, path: row.file.path, ...(row.file.from && row.group === "staged" ? { from: row.file.from } : {}) }, keep);
    };

    /** A commit's files and whole message, read once. */
    const readInfo = async (root: string, hash: string): Promise<GitPanelCommitInfo | undefined> => {

        const key = `${root}|${hash}`;

        infoAsked.current.add(key);

        try {

            const answer = await request<Partial<GitCommitDetails>>(API.gitCommitFiles, { root, hash });
            const info: GitPanelCommitInfo = answer.files
                ? panelCommitInfo({ files: answer.files, message: answer.message ?? "" })
                : { added: 0, removed: 0, problem: answer.problem ?? "Could not read the commit." };

            setInfos(current => ({ ...current, [key]: info }));

            return info;

        } catch {

            // Asked again the next time it is needed.
            infoAsked.current.delete(key);

            return undefined;
        }
    };

    /** "Copy commit message": the whole message, read first when it is not yet. */
    const copyMessage = async (root: string, item: GitPanelCommit): Promise<void> => {

        const known = infos[`${root}|${item.hash}`]?.message;

        copy(known ?? (await readInfo(root, item.hash))?.message ?? item.subject);
    };

    /** The library's menu entries: the items that change the repository are off while `off`. */
    const entries = (list: MenuEntry[]): GitPanelMenuEntry[] => list.map(entry => {

        if ("heading" in entry)
            return entry;

        const { writes, submenu, ...item } = entry;

        return { ...item, ...(submenu ? { submenu: entries(submenu) } : {}), ...(writes && off ? { disabled: true } : {}) };
    });

    return { act, confirm, pickBranch, switchBranch, newBranch, newTag, renameBranch, deleteBranch, stashAll, dropStash, commit, writeMessage, openDiff, openRowDiff, readInfo, copyMessage, entries };
}
