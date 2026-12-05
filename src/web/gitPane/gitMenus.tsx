import { branchLabel, shortAgo } from "../../view/git/gitStatusView";
import { type GitGroup, type GitPanelCommit, type GitPanelListAction, type GitPanelListItem, type GitPanelRow } from "../../view/ui";
import { GitCommit, GitGraphRefs, GitStatus } from "../../server/protocol";
import { discardQuestion, fullPath } from "../gitView";
import type { useGitData } from "./gitData";
import type { useGitActions } from "./gitActions";
import { AUTO, copy, filterLabel, folderNames, type MenuEntry, type MenuItem } from "../GitPane";
import type GitPane from "../GitPane";

/** The panel's menus: Undo commits till, the repository, Commit, file rows, Graph, its filter and the Repositories pane. */
export function useGitMenus(p: Pick<ReturnType<typeof useGitData>, "undoLists" | "setUndoLists" | "loadUndo" | "tree" | "changeTree" | "setDialog" | "loadLists" | "graphRefs" | "setGraphRefs" | "loadCommits" | "lists" | "repos" | "dialog"> & Pick<ReturnType<typeof useGitActions>, "confirm" | "act" | "switchBranch" | "newBranch" | "pickBranch" | "renameBranch" | "deleteBranch" | "stashAll" | "newTag" | "commit" | "openRowDiff" | "copyMessage" | "dropStash"> & { onOpenFile: Parameters<typeof GitPane>[0]["onOpenFile"]; onReveal: Parameters<typeof GitPane>[0]["onReveal"]; onOpenChanges: Parameters<typeof GitPane>[0]["onOpenChanges"]; place: Parameters<typeof GitPane>[0]["place"] }) {

    const { undoLists, confirm, setUndoLists, act, loadUndo, tree, changeTree, switchBranch, newBranch, pickBranch, renameBranch, setDialog, deleteBranch, stashAll, loadLists, newTag, commit, openRowDiff, onOpenFile, onReveal, onOpenChanges, copyMessage, graphRefs, setGraphRefs, loadCommits, lists, dropStash, repos, place, dialog } = p;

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

    return { repoMenu, commitMenu, fileMenu, graphMenu, graphFilter, listMenu, listAction, status, noRepo, branchDialog, branchChoices };
}
