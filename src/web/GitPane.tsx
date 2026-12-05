import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AgentFile } from "../view/chat/pendingChanges";
import { createBranchName, filterBranches } from "../view/git/branchFilter";
import { branchLabel, groupsOf, panelCommitInfo, panelCommits, panelLists, panelRepo, shortAgo, splitPath } from "../view/git/gitStatusView";
import {
    BranchDialog, type BranchPick, FormDialog, type GitFormField, type GitGroup, GitPanel, type GitPanelCommit, type GitPanelCommitInfo, type GitPanelCommitList,
    type GitPanelListAction, type GitPanelListItem, type GitPanelLists, type GitPanelMenuEntry, type GitPanelMenuItem, type GitPanelNote, type GitPanelRepo, type GitPanelRow, PickDialog,
    StashDialog
} from "../view/ui";
import {
    API, GitAction, GitCommit, GitCommitDetails, GitCommitPage, GitDiffAsk, GitGraphRefs, GitLists, GitStatus, PromptRequest
} from "../server/protocol";
import { bridge } from "./bridge";
import "./gitPane.scss";
import { PromptDialog } from "./Dialogs";
import { pathKey } from "./fileMarks";
import { discardQuestion, fullPath, type GitAsk } from "./gitView";
import { runGitAction } from "./gitRequest";
import { loadGitTree, saveGitTree } from "./sideState";

/*
 * The Git view of the side panel. The panel itself is drawn by the UI
 * library's GitPanel, and its windows by the library's GitDialogs. This file reads the repositories
 * from the server, runs every action, asks before anything that cannot
 * be undone, and builds the menus.
 *
 * Every button is the person's: the agent never uses this panel. While
 * the agent works, the buttons that change a repository are off; reading
 * still works.
 *
 * It works with no session too: on a workspace page it shows the
 * repositories in the workspace's folders. The AI button that writes a
 * commit message is there only with a session.
 *
 * The server watches the repositories while the Git view or a git tab is
 * open (App.tsx turns the watch on) and says when one changed, so the
 * panel reads it again by itself.
 *
 * The footer's branch popup asks for git steps too (`ask`): this file runs
 * them, with the same windows, and tells the page how each went
 * (`onNote`), since the Git view may be closed.
 *
 * A click on a file opens its diff as a tab: one click in
 * the preview tab, a double-click keeps the tab. A file with conflicts
 * opens as it is on disk instead, with a row of picks above each
 * conflict; its hover button opens the merge editor. The Changes and
 * Staged Changes headings, and a commit's menu, open all their files'
 * diffs in one tab.
 *
 * When the agent changed any file of a repository in this chat, each
 * list (conflicts, staged, changes) is split in two: "Changed by the AI"
 * first, then "Changed by you". When it changed none, the lists have no
 * such headings.
 *
 * Graph shows the branches its filter picks (Auto at first: this branch,
 * its upstream and the base branch), 50 commits at a time. A commit's
 * files and whole message are read once, when its row opens or is hovered.
 */

/** What a diff tab gets: its repository, its name, its hover text and what to read. */
export interface DiffOpen { root: string; title: string; tip: string; ask: GitDiffAsk }

/** Graph's commits for one repository, as the server sent them. */
interface CommitPage { list: GitCommit[]; more: boolean; base?: string; loadingMore?: boolean }

/** The commits "Undo commits till" lists for one repository: the branch's own, newest first. */
interface UndoList { list: GitCommit[]; more: boolean; reading: boolean; problem?: string }

/** How many commits "Undo commits till" lists at first, and adds on each "Load more". */
const UNDO_PAGE = 20;

type Dialog =
    | { kind: "prompt"; prompt: PromptRequest; run(value: string): void }
    | { kind: "form"; title: string; text?: string; fields: GitFormField[]; submit: string; run(values: Record<string, string>): void }
    | { kind: "branch"; title: string; root: string; remote: boolean; allowCreate?: boolean; run(pick: BranchPick): void }
    | { kind: "pick"; title: string; items: { key: string; label: string; note?: string }[]; empty: string; run(key: string): void }
    | { kind: "stashes"; root: string };

/** A menu item. `writes`: it changes the repository, so it is off while the agent works or an action runs. */
interface MenuItem extends Omit<GitPanelMenuItem, "disabled" | "submenu"> { writes?: boolean; disabled?: boolean; submenu?: MenuEntry[] }

type MenuEntry = MenuItem | { heading: string };

/** The folders' own names, for the empty state: "a", "a and b", "a, b and c". */
function folderNames(folders: readonly string[]): string {

    const names = folders.map(folder => folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folder);

    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
}

/** The filter chip's text: "Auto", "All", one branch's name, or how many branches. */
function filterLabel(refs: GitGraphRefs): string {

    if (refs.kind === "auto")
        return "Auto";

    if (refs.kind === "all")
        return "All";

    return refs.refs.length === 1 ? refs.refs[0] : `${refs.refs.length} branches`;
}

const AUTO: GitGraphRefs = { kind: "auto" };

const request = <T,>(route: string, body: Record<string, unknown>) => bridge.request<T>(route, bridge.viewBody(body));

const copy = (text: string): void => void navigator.clipboard?.writeText(text);

export default function GitPane({ place, session, hidden, running, agentFiles, onRepos, onOpenDiff, onOpenFile, onOpenChanges, onOpenMerge, onReveal, ask: footerAsk, onNote }: {
    /**
     * Where Git works: the session's folders, or with no session the
     * workspace page's. `key` changes when the place does. Nothing:
     * neither - the panel says there is no workspace, and reads nothing.
     */
    place?: { key: string; folders: readonly string[] };

    /** A session is open: the AI button writes commit messages with its AI. None without it. */
    session: boolean;

    /** Its section of the workspace panel is closed: this one stays on the page, hidden. */
    hidden?: boolean;

    /** The agent is working: nothing that changes a repository runs. */
    running: boolean;

    /**
     * The files this chat's turns changed. Each list puts them first,
     * under "Changed by the AI", with every other file under "Changed by
     * you" (see `partsByWho`).
     */
    agentFiles: readonly AgentFile[];

    /** Told the repositories each time they are read - the file tabs use them. */
    onRepos?(repos: GitStatus[]): void;

    /** A click on a file (`keep` false) or a double-click (`keep` true): its diff as a tab. */
    onOpenDiff(diff: DiffOpen, keep: boolean): void;

    /** "Open file": the file itself as a tab, by its full path. */
    onOpenFile(path: string, keep: boolean): void;

    /** "Open all changes": every file of the Changes or Staged Changes list, or of one commit (`commit`: its id), in one tab. */
    onOpenChanges?(root: string, list: "changes" | "staged" | "commit", commit?: string): void;

    /** "Open merge editor" on a file with conflicts. `path`: relative to the repository. */
    onOpenMerge?(root: string, path: string): void;

    /** "Reveal in Files view": the Files view shows the file's row. */
    onReveal(path: string): void;

    /** A git step from the footer's branch popup. Each new `id` runs once. */
    ask?: GitAsk;

    /** How a footer step went, for a toast: git's problem, or its words when it worked. */
    onNote?(text: string, error: boolean): void;
}) {

    const [repos, setRepos] = useState<GitStatus[] | undefined>();
    const [problems, setProblems] = useState<{ root: string; problem: string }[]>([]);
    const [loadProblem, setLoadProblem] = useState<string | undefined>();

    /** The repository an action is running in. */
    const [busy, setBusy] = useState<string | undefined>();

    /** The repository whose AI button is writing a message. */
    const [writing, setWriting] = useState<string | undefined>();

    const [notes, setNotes] = useState<Record<string, GitPanelNote | undefined>>({});
    const [messages, setMessages] = useState<Record<string, string>>({});
    const [lists, setLists] = useState<Record<string, GitLists | undefined>>({});
    const [commits, setCommits] = useState<Record<string, CommitPage | undefined>>({});

    /** Which branches each repository's Graph shows. Not in here: Auto. */
    const [graphRefs, setGraphRefs] = useState<Record<string, GitGraphRefs | undefined>>({});

    /** What was read about each commit, by `<root>|<hash>`: its files and whole message. */
    const [infos, setInfos] = useState<Record<string, GitPanelCommitInfo | undefined>>({});

    /** "Undo commits till": the commits its second menu lists, by repository. Read each time that menu opens. */
    const [undoLists, setUndoLists] = useState<Record<string, UndoList | undefined>>({});

    /** Parts closed or open: `<root>|graph`, `<root>|<list>`, `<root>|commit|<hash>`... */
    const [open, setOpen] = useState<Record<string, boolean>>({});

    /** With several repositories: the one picked in the Repositories pane. Nothing: the first. */
    const [picked, setPicked] = useState<string | undefined>();

    /** Files as a folder tree instead of a flat list. Kept in this browser across reloads. */
    const [tree, setTree] = useState(loadGitTree);

    const changeTree = (next: boolean): void => {

        setTree(next);
        saveGitTree(next);
    };
    const [dialog, setDialog] = useState<Dialog | undefined>();

    /** The text typed in the branch window's box. */
    const [branchText, setBranchText] = useState("");

    // ---------------------------------------------------------------
    // Reading
    // ---------------------------------------------------------------

    /** One read at a time; a change that comes in during one reads again after it. */
    const reading = useRef<{ now: boolean; again: boolean }>({ now: false, again: false });

    const openRef = useRef(open);
    openRef.current = open;

    const commitsRef = useRef(commits);
    commitsRef.current = commits;

    const graphRefsRef = useRef(graphRefs);
    graphRefsRef.current = graphRefs;

    /** Commits whose details were asked for already, by `<root>|<hash>`: each is read once. */
    const infoAsked = useRef(new Set<string>());

    const note = (root: string, value: GitPanelNote | undefined): void => setNotes(current => ({ ...current, [root]: value }));

    /**
     * Reads Graph's commits: the first page, or (`more`) the next one after
     * those shown. `refs`: the filter to read with, when it just changed.
     */
    const loadCommits = useCallback(async (root: string, more = false, refs?: GitGraphRefs) => {

        const filter = refs ?? graphRefsRef.current[root] ?? AUTO;
        const skip = more ? commitsRef.current[root]?.list.length ?? 0 : 0;

        if (more)
            setCommits(current => current[root] ? { ...current, [root]: { ...current[root]!, loadingMore: true } } : current);

        const answer = await request<Partial<GitCommitPage>>(API.gitCommits, { root, refs: filter, skip });

        if (!answer.commits) {

            setCommits(current => current[root] ? { ...current, [root]: { ...current[root]!, loadingMore: false } } : { ...current, [root]: { list: [], more: false } });
            note(root, { text: answer.problem ?? "Could not read the commits.", error: true });

            return;
        }

        const page = answer as GitCommitPage;

        setCommits(current => ({
            ...current,
            [root]: {
                list: more ? [...current[root]?.list ?? [], ...page.commits] : page.commits,
                more: page.more,
                ...(page.base ? { base: page.base } : {})
            }
        }));
    }, []);

    const loadLists = useCallback(async (root: string): Promise<GitLists | undefined> => {

        const answer = await request<Partial<GitLists>>(API.gitLists, { root });

        if (!answer.branches) {

            setNotes(current => ({ ...current, [root]: { text: answer.problem ?? "Could not read the branches.", error: true } }));

            return undefined;
        }

        const read = answer as GitLists;

        setLists(current => ({ ...current, [root]: read }));

        return read;
    }, []);

    const listsRef = useRef(lists);
    listsRef.current = lists;

    const undoRef = useRef(undoLists);
    undoRef.current = undoLists;

    /** The repositories whose "Undo commits till" list is being read now: one read at a time each. */
    const undoReading = useRef(new Set<string>());

    /**
     * Reads the branch's own commits for "Undo commits till": the first
     * 20, or (`more`) the next 20 after those shown. The first read starts
     * the list again, so it never shows commits from before a change.
     */
    const loadUndo = useCallback(async (root: string, more = false) => {

        if (undoReading.current.has(root))
            return;

        undoReading.current.add(root);

        const skip = more ? undoRef.current[root]?.list.length ?? 0 : 0;

        setUndoLists(current => ({ ...current, [root]: { list: more ? current[root]?.list ?? [] : [], more: false, reading: true } }));

        const failed = (problem: string): void =>
            setUndoLists(current => ({ ...current, [root]: { list: current[root]?.list ?? [], more: false, reading: false, problem } }));

        try {

            const answer = await request<Partial<GitCommitPage>>(API.gitCommits, { root, line: true, skip, limit: UNDO_PAGE });

            if (!answer.commits)
                return failed(answer.problem ?? "Could not read the commits.");

            const page = answer as GitCommitPage;

            setUndoLists(current => ({
                ...current,
                [root]: { list: more ? [...current[root]?.list ?? [], ...page.commits] : page.commits, more: page.more, reading: false }
            }));

        } catch {

            failed("Could not reach the server.");

        } finally {

            undoReading.current.delete(root);
        }
    }, []);

    const placeRef = useRef(place);
    placeRef.current = place;

    const load = useCallback(async () => {

        // Nowhere to read: the panel shows that there is no workspace.
        if (!placeRef.current) {

            setRepos([]);
            setProblems([]);
            setLoadProblem(undefined);

            return;
        }

        if (reading.current.now) {

            reading.current.again = true;

            return;
        }

        reading.current.now = true;

        try {

            do {

                reading.current.again = false;

                const answer = await request<{ repos?: GitStatus[]; problems?: { root: string; problem: string }[] }>(API.gitStatus, {});

                if (!answer.repos) {

                    setLoadProblem(answer.problem ?? "Could not read the repositories.");

                    continue;
                }

                setLoadProblem(undefined);
                setRepos(answer.repos);
                setProblems(answer.problems ?? []);

                // The graphs and the branch lists already read are read again too.
                for (const repo of answer.repos) {

                    if ((openRef.current[`${repo.root}|graph`] ?? false) && commitsRef.current[repo.root])
                        void loadCommits(repo.root);

                    if (listsRef.current[repo.root])
                        void loadLists(repo.root);
                }

            } while (reading.current.again);

        } catch {

            setLoadProblem("Could not reach the server.");

        } finally {

            reading.current.now = false;
        }
    }, [loadCommits, loadLists]);

    // Other folders, another chat, another workspace: read from the top.
    const folderKey = place?.key ?? "";

    useEffect(() => {

        setRepos(undefined);
        setLists({});
        setCommits({});
        setGraphRefs({});
        setInfos({});
        setUndoLists({});
        infoAsked.current = new Set();
        setPicked(undefined);

        void load();

    }, [folderKey, load]);

    // A repository changed, or the stream came back (the server may have
    // restarted - the page turns its watch back on).
    useEffect(() => bridge.onPage(message => {

        if (message.type === "eesha.gitChanged" || message.type === "eesha.hello")
            void load();

    }), [load]);

    /** The repository on screen: the picked one, or the first. */
    const shown = repos?.find(repo => repo.root === picked) ?? repos?.[0];
    const shownRoot = shown?.root;

    // Its Graph is closed at first. Once opened, its commits are read once,
    // and its branches too, for the filter's list.
    const graphOpen = shownRoot ? open[`${shownRoot}|graph`] ?? false : false;

    useEffect(() => {

        if (!shownRoot || !graphOpen)
            return;

        if (!commits[shownRoot])
            void loadCommits(shownRoot);

        if (!lists[shownRoot])
            void loadLists(shownRoot);

    }, [shownRoot, graphOpen, commits, lists, loadCommits, loadLists]);

    const tellRepos = useRef(onRepos);
    tellRepos.current = onRepos;

    useEffect(() => { if (repos) tellRepos.current?.(repos); }, [repos]);

    /** The agent's files, by `pathKey` of their full path. */
    const agentKeys = useMemo(() => new Set(agentFiles.map(one => pathKey(one.path))), [agentFiles]);

    /** What the panel draws: each repository's lists, trees and labels, worked out here. */
    const panelRepos = useMemo(
        () => repos?.map(repo => panelRepo(repo, path => agentKeys.has(pathKey(`${repo.root}/${path}`)))),
        [repos, agentKeys]);

    /** Graph's commits with their badges, "ago" text and branch lines. The text is worked out again each time the page draws. */
    const panelGraphs = useMemo(() => {

        const now = Date.now();
        const result: Record<string, GitPanelCommitList | undefined> = {};

        for (const [root, page] of Object.entries(commits)) {

            if (!page)
                continue;

            const repo = repos?.find(one => one.root === root);

            result[root] = {
                commits: panelCommits(page.list, { branch: repo?.branch, upstream: repo?.upstream, base: page.base }, repo?.commit, now),
                more: page.more,
                ...(page.loadingMore ? { loadingMore: true } : {})
            };
        }

        return result;
    }, [commits, repos]);

    /** The Repositories pane's branches, tags and stashes. */
    const panelListsByRoot = useMemo(() => {

        const now = Date.now();
        const result: Record<string, GitPanelLists | undefined> = {};

        for (const [root, read] of Object.entries(lists)) {

            const repo = repos?.find(one => one.root === root);

            if (read && repo)
                result[root] = panelLists(read, repo, now);
        }

        return result;
    }, [lists, repos]);

    // A turn ended: what the agent did is in the lists.
    const wasRunning = useRef(running);

    useEffect(() => {

        if (wasRunning.current && !running)
            void load();

        wasRunning.current = running;

    }, [running, load]);

    // ---------------------------------------------------------------
    // Acting
    // ---------------------------------------------------------------

    /** Buttons that change a repository are off while the agent works or any action runs. */
    const off = running || busy !== undefined;

    const tellRef = useRef(onNote);
    tellRef.current = onNote;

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

    /**
     * "Undo commits till": asks first, then undoes the picked commit and
     * every newer one. Their changes stay, staged. `index`: where the
     * picked one is in the list, newest first.
     */
    const undoTo = (repo: GitStatus, picked: GitCommit, index: number): void => {

        const undone = (undoLists[repo.root]?.list ?? []).slice(0, index + 1);
        const count = undone.length;

        // A commit not marked "not pushed yet" is on the upstream already.
        const pushed = repo.upstream !== undefined && undone.some(one => one.sync !== "out");

        const text = [
            count === 1 ? `Undo the last commit, '${picked.subject}'?` : `Undo the last ${count} commits, down to and with '${picked.subject}'?`,
            "Their changes stay in the files, staged.",
            ...(pushed ? [`Some of them are pushed to ${repo.upstream} already. Push will be refused after this unless you force push, which this panel does not do.`] : [])
        ].join(" ");

        confirm(text, count === 1 ? "Undo commit" : `Undo ${count} commits`, () => {

            setUndoLists(current => ({ ...current, [repo.root]: undefined }));
            void act(repo.root, { kind: "undoTo", hash: picked.hash });
        });
    };

    /** "Undo commits till": a second menu with the branch's own commits, newest first, 20 at a time. */
    const undoTill = (repo: GitStatus): MenuItem => {

        const root = repo.root;
        const read = undoLists[root];
        const now = Date.now();

        return {
            label: "Undo commits till", icon: "undo", writes: true,
            onSelect: () => undefined,
            onSubmenuOpen: () => void loadUndo(root),
            submenu: [
                ...(read?.list ?? []).map((one, index): MenuItem => ({
                    label: one.subject.length > 60 ? `${one.subject.slice(0, 57)}...` : one.subject || "(no message)",
                    end: `${one.short} · ${shortAgo(one.at, now)}`,
                    writes: true,
                    onSelect: () => undoTo(repo, one, index)
                })),
                ...(!read || read.reading ? [{ label: "Reading the commits...", disabled: true, onSelect: () => undefined }] : []),
                ...(read?.problem ? [{ label: read.problem, disabled: true, onSelect: () => undefined }] : []),
                ...(read && !read.reading && !read.problem && !read.list.length ? [{ label: "This branch has no commits.", disabled: true, onSelect: () => undefined }] : []),
                ...(read?.more && !read.reading ? [{ label: "Load more", line: true, keepOpen: true, onSelect: () => void loadUndo(root, true) }] : [])
            ]
        };
    };

    /** The repository's "..." menu: remote steps, branches, stash, tags, remotes, commits. */
    const repoMenu = (repo: GitStatus): MenuEntry[] => {

        const root = repo.root;
        const branch = repo.branch;
        const label = branchLabel(repo);

        // Pull, Push and Sync are icons on the panel's head, so the menu has only their other forms.
        return [
            { label: tree ? "View as list" : "View as tree", icon: tree ? "list-bullet" : "tree", onSelect: () => changeTree(!tree) },

            { label: "Fetch", icon: "cloud-download", writes: true, line: true, onSelect: () => void act(root, { kind: "fetch" }) },
            { label: "Pull (rebase)", icon: "pull", writes: true, onSelect: () => void act(root, { kind: "pull", rebase: true }) },

            { label: "Switch branch...", icon: "branch", writes: true, line: true, onSelect: () => switchBranch(root) },
            { label: "Create branch...", icon: "branch-new", writes: true, onSelect: () => newBranch(root) },
            {
                label: "Create branch from...", writes: true,
                onSelect: () => void pickBranch(root, "Create a branch from", true, pick => {
                    if (!("create" in pick))
                        newBranch(root, false, { ref: pick.branch.name, label: pick.branch.name });
                })
            },
            ...(branch ? [{ label: "Rename branch...", writes: true, onSelect: () => renameBranch(root, branch) } as MenuItem] : []),
            {
                label: "Delete branch...", writes: true,
                onSelect: () => void pickBranch(root, "Delete a branch", false, pick => {
                    setDialog(undefined);
                    if (!("create" in pick)) void deleteBranch(root, pick.branch.name);
                })
            },
            {
                label: "Merge branch into this one...", icon: "merge", writes: true,
                onSelect: () => void pickBranch(root, `Merge a branch into ${label}`, true, pick => {
                    setDialog(undefined);
                    if (!("create" in pick)) void act(root, { kind: "merge", branch: pick.branch.name });
                })
            },
            {
                label: "Rebase this branch onto...", writes: true,
                onSelect: () => void pickBranch(root, `Rebase ${label} onto`, true, pick => {
                    setDialog(undefined);
                    if (!("create" in pick)) void act(root, { kind: "rebase", branch: pick.branch.name });
                })
            },

            { label: "Stash all changes...", icon: "package", writes: true, line: true, onSelect: () => stashAll(root) },
            ...(repo.stashes
                ? [{
                    label: `Stashes (${repo.stashes})...`, icon: "archive",
                    onSelect: () => { setDialog({ kind: "stashes", root }); void loadLists(root); }
                } as MenuItem]
                : []),

            { label: "Create tag...", icon: "tag", writes: true, line: true, onSelect: () => newTag(root) },
            {
                label: "Delete tag...", writes: true,
                onSelect: () => void (async () => {
                    const read = await loadLists(root);
                    if (read) setDialog({
                        kind: "pick", title: "Delete a tag", empty: "This repository has no tags.",
                        items: read.tags.map(tag => ({ key: tag, label: tag })),
                        run: tag => { setDialog(undefined); void act(root, { kind: "deleteTag", name: tag }); }
                    });
                })()
            },
            { label: "Push tags", writes: true, onSelect: () => void act(root, { kind: "pushTags" }) },

            {
                label: "Add remote...", writes: true, line: true,
                onSelect: () => setDialog({
                    kind: "form", title: "Add remote",
                    fields: [{ key: "name", label: "Name", value: "origin", required: true }, { key: "url", label: "Address", placeholder: "https://github.com/owner/repo.git", required: true }],
                    submit: "Add",
                    run: values => { setDialog(undefined); void act(root, { kind: "addRemote", name: values.name.trim(), url: values.url.trim() }); }
                })
            },
            {
                label: "Remove remote...", writes: true,
                onSelect: () => void (async () => {
                    const read = await loadLists(root);
                    if (read) setDialog({
                        kind: "pick", title: "Remove a remote", empty: "This repository has no remotes.",
                        items: read.remotes.map(one => ({ key: one.name, label: one.name, note: one.url })),
                        run: name => { setDialog(undefined); void act(root, { kind: "removeRemote", name }); }
                    });
                })()
            },

            ...(repo.commit
                ? [{
                    label: "Undo last commit", icon: "undo", writes: true, line: true,
                    onSelect: () => void act(root, { kind: "undoCommit" })
                } as MenuItem, undoTill(repo)]
                : [])
        ];
    };

    /** The arrow beside the Commit button: VS Code's four, then ours. */
    const commitMenu = (repo: GitStatus): MenuEntry[] => [
        { label: "Commit", icon: "check", writes: true, onSelect: () => commit(repo, "commit") },
        { label: "Commit (Amend)", writes: true, onSelect: () => commit(repo, "amend") },
        { label: "Commit & Push", icon: "push", writes: true, onSelect: () => commit(repo, "commit", "push") },
        { label: "Commit & Sync", icon: "sync", writes: true, onSelect: () => commit(repo, "commit", "sync") },
        { label: "Commit all (stage everything first)", icon: "check-all", writes: true, line: true, onSelect: () => commit(repo, "all") },
        ...(repo.commit ? [{ label: "Undo last commit", icon: "undo", writes: true, onSelect: () => void act(repo.root, { kind: "undoCommit" }) } as MenuItem, undoTill(repo)] : [])
    ];

    /**
     * A file row's right-click menu, for one row or every selected row of
     * one list. "Open file" and "Reveal" skip deleted files: there is no
     * file to open.
     */
    const fileMenu = (repo: GitStatus, rows: GitPanelRow[], group: GitGroup): MenuEntry[] => {

        const root = repo.root;
        const paths = rows.map(row => row.file.path);
        const onDisk = rows.filter(row => row.letter !== "D");
        const several = rows.length > 1;

        const opening: MenuEntry[] = [
            { label: "Open Changes", icon: "diff", onSelect: () => rows.forEach(row => openRowDiff(root, row, several)) },
            {
                label: "Open File", icon: "file", disabled: !onDisk.length,
                onSelect: () => onDisk.forEach(row => onOpenFile(fullPath(root, row.file.path), several))
            }
        ];

        const where: MenuEntry[] = [
            { label: "Reveal in Files view", line: true, disabled: !onDisk.length, onSelect: () => onDisk[0] && onReveal(fullPath(root, onDisk[0].file.path)) },
            { label: "Copy Path", icon: "copy", line: true, onSelect: () => copy(paths.map(one => fullPath(root, one)).join("\n")) },
            { label: "Copy Relative Path", onSelect: () => copy(paths.join("\n")) }
        ];

        if (group === "conflicts")
            return [
                ...opening,
                { label: "Take ours", icon: "arrow-back", writes: true, line: true, onSelect: () => void act(root, { kind: "takeOurs", paths }) },
                { label: "Take theirs", icon: "arrow-down", writes: true, onSelect: () => void act(root, { kind: "takeTheirs", paths }) },
                { label: "Mark as resolved", icon: "check", writes: true, onSelect: () => void act(root, { kind: "resolve", paths }) },
                ...where
            ];

        if (group === "staged")
            return [
                ...opening,
                { label: "Unstage Changes", icon: "remove", writes: true, line: true, onSelect: () => void act(root, { kind: "unstage", paths }) },
                ...where
            ];

        return [
            ...opening,
            { label: "Discard Changes", icon: "undo", writes: true, line: true, onSelect: () => confirm(discardQuestion(rows), "Discard", () => void act(root, { kind: "discard", paths })) },
            { label: "Stage Changes", icon: "add", writes: true, onSelect: () => void act(root, { kind: "stage", paths }) },
            { label: "Add to .gitignore", writes: true, line: true, onSelect: () => void act(root, { kind: "ignore", paths }) },
            ...where.map((entry, index) => index === 0 && !("heading" in entry) ? { ...entry, line: false } : entry)
        ];
    };

    /** A commit's "..." and right-click menu in Graph. */
    const graphMenu = (repo: GitStatus, item: GitPanelCommit): MenuEntry[] => {

        const root = repo.root;
        const label = `${item.short} ${item.subject}`;

        return [
            ...(onOpenChanges ? [{ label: "Open all changes", icon: "diff-multiple", onSelect: () => onOpenChanges(root, "commit", item.hash) } as MenuItem] : []),
            {
                label: "Check out (no branch)", writes: true, line: Boolean(onOpenChanges),
                onSelect: () => confirm(`Check out ${item.short} with no branch? Commits made then belong to no branch until you create one.`, "Check out", () => void act(root, { kind: "checkoutCommit", hash: item.hash }))
            },
            { label: "Create branch here...", icon: "branch-new", writes: true, onSelect: () => newBranch(root, false, { ref: item.hash, label }) },
            { label: "Create tag here...", icon: "tag", writes: true, onSelect: () => newTag(root, { hash: item.hash, label }) },
            { label: "Cherry-pick onto this branch", writes: true, line: true, onSelect: () => void act(root, { kind: "cherryPick", hash: item.hash }) },
            { label: "Revert this commit", icon: "undo", writes: true, onSelect: () => void act(root, { kind: "revert", hash: item.hash }) },
            { label: "Copy commit id", icon: "copy", line: true, onSelect: () => copy(item.hash) },
            { label: "Copy commit message", onSelect: () => void copyMessage(root, item) }
        ];
    };

    /** Graph's filter chip: Auto, All, or the branches picked. Picking one again takes it out; none left is Auto. */
    const graphFilter = (repo: GitStatus): { label: string; items: MenuEntry[] } => {

        const root = repo.root;
        const now = graphRefs[root] ?? AUTO;
        const picked = now.kind === "pick" ? now.refs : [];

        const use = (next: GitGraphRefs): void => {

            setGraphRefs(current => ({ ...current, [root]: next }));
            void loadCommits(root, false, next);
        };

        const toggle = (name: string): void => {

            const next = picked.includes(name) ? picked.filter(one => one !== name) : [...picked, name];

            use(next.length ? { kind: "pick", refs: next } : AUTO);
        };

        const read = lists[root];
        const names = read ? [...read.branches.filter(one => !one.remote), ...read.branches.filter(one => one.remote)].map(one => one.name) : undefined;

        return {
            label: filterLabel(now),
            items: [
                { label: "Auto: this branch, its upstream and the base", checked: now.kind === "auto", onSelect: () => use(AUTO) },
                { label: "All branches", checked: now.kind === "all", onSelect: () => use({ kind: "all" }) },
                { heading: "Or pick branches" },
                ...names
                    ? names.map(name => ({ label: name, checked: picked.includes(name), onSelect: () => toggle(name) }))
                    : [{ label: "Reading the branches...", disabled: true, onSelect: () => undefined }]
            ]
        };
    };

    /** A branch, tag or stash row's "..." and right-click menu in the Repositories pane. */
    const listMenu = (repo: GitStatus, item: GitPanelListItem): MenuEntry[] => {

        const root = repo.root;

        if ("stash" in item)
            return [
                { label: "Apply", icon: "check", writes: true, onSelect: () => void act(root, { kind: "stashApply", index: item.stash.index }) },
                { label: "Pop", writes: true, onSelect: () => void act(root, { kind: "stashPop", index: item.stash.index }) },
                { label: "Drop...", icon: "delete", writes: true, line: true, onSelect: () => dropStash(root, item.stash.index, item.stash.text) }
            ];

        if ("tag" in item)
            return [
                { label: "Create branch from it...", icon: "branch-new", writes: true, onSelect: () => newBranch(root, false, { ref: item.tag, label: item.tag }) },
                { label: "Push tags", writes: true, line: true, onSelect: () => void act(root, { kind: "pushTags" }) },
                {
                    label: "Delete tag...", icon: "delete", writes: true,
                    onSelect: () => confirm(`Delete the tag '${item.tag}'?`, "Delete", () => void act(root, { kind: "deleteTag", name: item.tag }))
                }
            ];

        const branch = item.branch;
        const others: MenuEntry[] = branch.current
            ? []
            : [
                { label: "Switch to it", icon: "branch", writes: true, onSelect: () => void act(root, { kind: "switch", branch: branch.name, remote: branch.remote }) },
                { label: "Merge into this branch", icon: "merge", writes: true, onSelect: () => void act(root, { kind: "merge", branch: branch.name }) },
                { label: "Rebase this branch onto it", writes: true, onSelect: () => void act(root, { kind: "rebase", branch: branch.name }) }
            ];

        return [
            ...others,
            { label: "Create branch from it...", icon: "branch-new", writes: true, line: others.length > 0, onSelect: () => newBranch(root, false, { ref: branch.name, label: branch.name }) },
            ...branch.remote
                ? []
                : [
                    { label: "Rename...", writes: true, onSelect: () => renameBranch(root, branch.name) } as MenuItem,
                    ...branch.current ? [] : [{ label: "Delete...", icon: "delete", writes: true, onSelect: () => void deleteBranch(root, branch.name) } as MenuItem]
                ]
        ];
    };

    /** A hover button or a heading's "+" in the Repositories pane. */
    const listAction = (root: string, action: GitPanelListAction): void => {

        switch (action.kind) {
            case "switch": return void act(root, { kind: "switch", branch: action.branch.name, remote: action.branch.remote });
            case "merge": return void act(root, { kind: "merge", branch: action.branch.name });
            case "apply": return void act(root, { kind: "stashApply", index: action.stash.index });
            case "pop": return void act(root, { kind: "stashPop", index: action.stash.index });
            case "drop": return dropStash(root, action.stash.index, action.stash.text);
            case "newBranch": return newBranch(root);
            case "newTag": return newTag(root);
            case "stash": return stashAll(root);
        }
    };

    /** The repository the library hands back, as the server sent it. */
    const status = (root: string): GitStatus | undefined => repos?.find(one => one.root === root);

    /** The empty state when there is no repository. The server cannot make one (it has no "git init"), so there is no button. */
    const noRepo = !place
        ? { title: "No workspace", text: "Open a workspace or a session to see its git repositories." }
        : place.folders.length
            ? {
                title: "Not a git repository",
                text: `${folderNames(place.folders)} ${place.folders.length === 1 ? "has" : "have"} no git repository, so there is nothing to commit and no history. AI changes needs git too, because it records each turn in git.`
            }
            : { title: "No workspace", text: "This session is not tied to a workspace, so there is no git repository to show. Git and AI changes need a workspace." };

    const branchDialog = dialog?.kind === "branch" ? dialog : undefined;

    /** The branches the window can list: the remote ones only when it was asked for them. */
    const branchChoices = branchDialog ? (lists[branchDialog.root]?.branches ?? []).filter(one => branchDialog.remote || !one.remote) : [];

    return (
        <>
            <GitPanel
                hidden={hidden}
                repos={panelRepos}
                loadProblem={loadProblem}
                problems={problems}
                noRepo={noRepo}
                running={running}
                busy={busy !== undefined}
                picked={picked}
                onPick={setPicked}
                notes={notes}
                onHideNote={root => note(root, undefined)}
                messages={messages}
                onMessage={(root, text) => setMessages(current => ({ ...current, [root]: text }))}
                writing={writing}
                {...(session ? { onWriteMessage: (root: string) => void writeMessage(root) } : {})}
                open={open}
                onOpenChange={(key, isOpen) => setOpen(current => ({ ...current, [key]: isOpen }))}
                onRefresh={() => void load()}
                tree={tree}
                onTreeChange={changeTree}
                onSwitchBranch={repo => switchBranch(repo.root)}
                repoMenu={repo => entries(repoMenu(status(repo.root)!))}
                commitMenu={repo => entries(commitMenu(status(repo.root)!))}
                fileMenu={(repo, rows, group) => entries(fileMenu(status(repo.root)!, rows, group))}
                graphMenu={(repo, item) => entries(graphMenu(status(repo.root)!, item))}
                onCommit={repo => commit(status(repo.root)!, "commit")}
                onFileAction={(repo, action, rows, all) => {

                    const root = repo.root;
                    const paths = rows.map(row => row.file.path);

                    switch (action) {
                        case "stage": return void act(root, all ? { kind: "stageAll" } : { kind: "stage", paths });
                        case "unstage": return void act(root, all ? { kind: "unstageAll" } : { kind: "unstage", paths });
                        case "discard": return confirm(discardQuestion(rows), all ? "Discard all" : "Discard", () => void act(root, all ? { kind: "discardAll" } : { kind: "discard", paths }));
                        case "takeOurs": return void act(root, { kind: "takeOurs", paths });
                        case "takeTheirs": return void act(root, { kind: "takeTheirs", paths });
                        case "resolve": return void act(root, { kind: "resolve", paths });
                    }
                }}
                onSync={(repo, kind) => void act(repo.root, { kind })}
                onOperation={(repo, kind) => void act(repo.root, { kind })}
                onOpenFile={(repo, row, keep) => row.group === "conflicts"
                    // A file with conflicts opens as it is on disk, with its picks above each conflict.
                    ? onOpenFile(fullPath(repo.root, row.file.path), keep)
                    : openRowDiff(repo.root, row, keep)}
                onOpenFileItself={(repo, row) => onOpenFile(fullPath(repo.root, row.file.path), false)}
                {...(onOpenChanges ? { onOpenAll: (repo: GitPanelRepo, list: "staged" | "changes") => onOpenChanges(repo.root, list) } : {})}
                {...(onOpenMerge ? { onOpenMerge: (repo: GitPanelRepo, row: GitPanelRow) => onOpenMerge(repo.root, row.file.path) } : {})}
                commits={panelGraphs}
                onLoadMore={root => void loadCommits(root, true)}
                commitInfo={infos}
                onCommitInfo={(root, item) => { if (!infoAsked.current.has(`${root}|${item.hash}`)) void readInfo(root, item.hash); }}
                onOpenCommitFile={(one, file, keep) => {

                    const item = one.commit;

                    openDiff(one.root, file.path, `in ${item.short} ${item.subject}`, { side: "commit", path: file.path, commit: item.hash, ...(file.from ? { from: file.from } : {}) }, keep);
                }}
                graphFilter={repo => {

                    const filter = graphFilter(status(repo.root)!);

                    return { label: filter.label, items: entries(filter.items) };
                }}
                lists={panelListsByRoot}
                onReadLists={root => void loadLists(root)}
                onListAction={(repo, action) => listAction(repo.root, action)}
                listMenu={(repo, item) => entries(listMenu(status(repo.root)!, item))} />

            {dialog?.kind === "prompt"
                ? (
                    <PromptDialog
                        prompt={dialog.prompt}
                        onAnswer={value => { setDialog(undefined); if (value !== undefined) dialog.run(value); }} />
                )
                : null}

            {dialog?.kind === "form"
                ? <FormDialog title={dialog.title} text={dialog.text} fields={dialog.fields} submit={dialog.submit} onSubmit={dialog.run} onClose={() => setDialog(undefined)} />
                : null}

            {branchDialog
                ? (
                    <BranchDialog
                        title={branchDialog.title}
                        branches={filterBranches(branchChoices, branchText)}
                        filter={branchText}
                        onFilterChange={setBranchText}
                        allowCreate={branchDialog.allowCreate}
                        createName={createBranchName(branchChoices, branchText, branchDialog.allowCreate)}
                        onPick={branchDialog.run}
                        onClose={() => setDialog(undefined)} />
                )
                : null}

            {dialog?.kind === "pick"
                ? <PickDialog title={dialog.title} items={dialog.items} empty={dialog.empty} onPick={dialog.run} onClose={() => setDialog(undefined)} />
                : null}

            {dialog?.kind === "stashes"
                ? (
                    <StashDialog
                        stashes={lists[dialog.root]?.stashes}
                        off={off}
                        onApply={index => { setDialog(undefined); void act(dialog.root, { kind: "stashApply", index }); }}
                        onPop={index => { setDialog(undefined); void act(dialog.root, { kind: "stashPop", index }); }}
                        onDrop={(index, text) => dropStash(dialog.root, index, text)}
                        onClose={() => setDialog(undefined)} />
                )
                : null}
        </>
    );
}
