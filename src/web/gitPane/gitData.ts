import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { panelCommits, panelLists, panelRepo } from "../../view/git/gitStatusView";
import { type GitPanelCommitInfo, type GitPanelCommitList, type GitPanelLists, type GitPanelNote } from "../../view/ui";
import { API, GitCommitPage, GitGraphRefs, GitLists, GitStatus } from "../../server/protocol";
import { bridge } from "../bridge";
import { pathKey } from "../fileMarks";
import { loadGitTree, saveGitTree } from "../sideState";
import { AUTO, UNDO_PAGE, request, type CommitPage, type Dialog, type UndoList } from "../GitPane";
import type GitPane from "../GitPane";

/** What the git panel reads and holds: repositories, lists, Graph's commits, Undo commits till, and what the panel draws from them. */
export function useGitData(p: { place: Parameters<typeof GitPane>[0]["place"]; onRepos: Parameters<typeof GitPane>[0]["onRepos"]; agentFiles: Parameters<typeof GitPane>[0]["agentFiles"]; running: Parameters<typeof GitPane>[0]["running"]; onNote: Parameters<typeof GitPane>[0]["onNote"] }) {

    const { place, onRepos, agentFiles, running, onNote } = p;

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

    return { repos, problems, loadProblem, busy, setBusy, writing, setWriting, notes, messages, setMessages, lists, graphRefs, setGraphRefs, infos, setInfos, undoLists, setUndoLists, open, setOpen, picked, setPicked, tree, changeTree, dialog, setDialog, branchText, setBranchText, infoAsked, note, loadCommits, loadLists, loadUndo, load, panelRepos, panelGraphs, panelListsByRoot, off, tellRef };
}
