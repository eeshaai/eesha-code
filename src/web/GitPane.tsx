import type { AgentFile } from "../view/chat/pendingChanges";
import { createBranchName, filterBranches } from "../view/git/branchFilter";
import { BranchDialog, type BranchPick, FormDialog, type GitFormField, GitPanel, type GitPanelMenuItem, type GitPanelRepo, type GitPanelRow, PickDialog, StashDialog } from "../view/ui";
import { GitCommit, GitDiffAsk, GitGraphRefs, GitStatus, PromptRequest } from "../server/protocol";
import { bridge } from "./bridge";
import "./gitPane.scss";
import { PromptDialog } from "./Dialogs";
import { discardQuestion, fullPath, type GitAsk } from "./gitView";
import { useGitData } from "./gitPane/gitData";
import { useGitActions } from "./gitPane/gitActions";
import { useGitMenus } from "./gitPane/gitMenus";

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
export interface CommitPage { list: GitCommit[]; more: boolean; base?: string; loadingMore?: boolean }

/** The commits "Undo commits till" lists for one repository: the branch's own, newest first. */
export interface UndoList { list: GitCommit[]; more: boolean; reading: boolean; problem?: string }

/** How many commits "Undo commits till" lists at first, and adds on each "Load more". */
export const UNDO_PAGE = 20;

export type Dialog =
    | { kind: "prompt"; prompt: PromptRequest; run(value: string): void }
    | { kind: "form"; title: string; text?: string; fields: GitFormField[]; submit: string; run(values: Record<string, string>): void }
    | { kind: "branch"; title: string; root: string; remote: boolean; allowCreate?: boolean; run(pick: BranchPick): void }
    | { kind: "pick"; title: string; items: { key: string; label: string; note?: string }[]; empty: string; run(key: string): void }
    | { kind: "stashes"; root: string };

/** A menu item. `writes`: it changes the repository, so it is off while the agent works or an action runs. */
export interface MenuItem extends Omit<GitPanelMenuItem, "disabled" | "submenu"> { writes?: boolean; disabled?: boolean; submenu?: MenuEntry[] }

export type MenuEntry = MenuItem | { heading: string };

/** The folders' own names, for the empty state: "a", "a and b", "a, b and c". */
export function folderNames(folders: readonly string[]): string {

    const names = folders.map(folder => folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folder);

    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
}

/** The filter chip's text: "Auto", "All", one branch's name, or how many branches. */
export function filterLabel(refs: GitGraphRefs): string {

    if (refs.kind === "auto")
        return "Auto";

    if (refs.kind === "all")
        return "All";

    return refs.refs.length === 1 ? refs.refs[0] : `${refs.refs.length} branches`;
}

export const AUTO: GitGraphRefs = { kind: "auto" };

export const request = <T,>(route: string, body: Record<string, unknown>) => bridge.request<T>(route, bridge.viewBody(body));

export const copy = (text: string): void => void navigator.clipboard?.writeText(text);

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

    const {
        repos, problems, loadProblem, busy, setBusy, writing, setWriting, notes, messages, setMessages, lists, graphRefs, setGraphRefs,
        infos, setInfos, undoLists, setUndoLists, open, setOpen, picked, setPicked, tree, changeTree, dialog, setDialog, branchText,
        setBranchText, infoAsked, note, loadCommits, loadLists, loadUndo, load, panelRepos, panelGraphs, panelListsByRoot, off, tellRef
    } = useGitData({ place, onRepos, agentFiles, running, onNote });
    const {
        act, confirm, pickBranch, switchBranch, newBranch, newTag, renameBranch, deleteBranch, stashAll, dropStash, commit, writeMessage,
        openDiff, openRowDiff, readInfo, copyMessage, entries
    } = useGitActions({
        setBusy, note, tellRef, load, setDialog, loadLists, setBranchText, running, busy, footerAsk, messages, setMessages, writing,
        setWriting, repos, onOpenDiff, infoAsked, setInfos, infos, off
    });
    const {
        repoMenu, commitMenu, fileMenu, graphMenu, graphFilter, listMenu, listAction, status, noRepo, branchDialog, branchChoices
    } = useGitMenus({
        undoLists, confirm, setUndoLists, act, loadUndo, tree, changeTree, switchBranch, newBranch, pickBranch, renameBranch, setDialog,
        deleteBranch, stashAll, loadLists, newTag, commit, openRowDiff, onOpenFile, onReveal, onOpenChanges, copyMessage, graphRefs,
        setGraphRefs, loadCommits, lists, dropStash, repos, place, dialog
    });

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
