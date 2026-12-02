import React, { useMemo } from "react";

import { LibraryMenu, type MenuEntry, StatusDot, UiIcon } from "../view/ui";
import { type ChatRow, mainFolderOf, type Workspace, worktreeOpen } from "../server/protocol";
import { runtimeName } from "../shared/runtimeNames";
import { type Aliases, chatsIn, deleteWhere, type FolderGroup, groupChats, NO_FOLDER } from "./chatGroups";
import { chatAddress, goTo, workspaceAddress } from "./pageRoute";
import { loadPanelPlace, savePanelPlace } from "./sideState";

/*
 * The workspace picker in the header: the name of the workspace the page
 * is about, and a menu.
 *
 * The workspace shown is the page's own - a session's workspace, or the
 * workspace page's. A page with none (the start page) shows the one
 * picked last in this browser, else the first saved workspace. The
 * Sessions section of the workspace panel (ChatList.tsx) always lists the
 * same workspace: both work it out with `useShownPlace`.
 *
 * The menu:
 * 1. Go to - every workspace, "No workspace" last, then the archived
 *    workspaces. Picking a workspace opens its page; "No workspace"
 *    opens the start page with the panel on it. So the header always
 *    names the workspace of the page you see. There are no folders here:
 *    a session is in a workspace or in "No workspace". A workspace's row
 *    is a link, so a middle-click opens its page in a new tab; see
 *    `placeLink` for why "No workspace" is not.
 * 2. The shown workspace's actions: its page, Edit, Rename, Next work
 *    item, Finish work item.
 * 3. Add a workspace.
 * 4. The ones that take something away, in red: Archive (Unarchive is
 *    not red), Delete all sessions, Remove from list. "No workspace" has
 *    only Delete all sessions.
 */

/** Which workspace the page shows, and every place the menu offers. */
export interface ShownPlace {

    /** Every workspace, "No workspace" always among them. */
    groups: FolderGroup[];

    /** The key of the one shown: a workspace's key, or "" for "No workspace". */
    shownKey: string;

    shown: FolderGroup;
}

/**
 * Works out the shown workspace: `place` (the page's own) when it is in
 * the list, else the one picked last in this browser, else the first
 * saved workspace that is not archived, else "No workspace".
 */
export function useShownPlace(chats: readonly ChatRow[], workspaces: readonly Workspace[], place: string | undefined): ShownPlace {

    const groups = useMemo(() => {

        const all = groupChats(chats, workspaces);

        // "No workspace" is always offered: sessions in no workspace start there.
        return all.some(group => group.key === "") ? all : [...all, { key: "", label: NO_FOLDER, chats: [], pinned: 0, archived: 0 } as FolderGroup];

    }, [chats, workspaces]);

    // Read on every draw, not once: the header, the Sessions section and
    // the start page's box must all show the place picked last.
    const kept = loadPanelPlace();
    const shownKey = [place, kept].find(key => key !== undefined && groups.some(group => group.key === key))
        ?? groups.find(group => group.workspace && !group.hidden)?.key
        ?? "";

    return { groups, shownKey, shown: groups.find(group => group.key === shownKey)! };
}

/**
 * The page a place's row links to, so a middle-click opens it in a new
 * tab. A left click still goes there in this tab. "No workspace" has no
 * link: its start page shows "No workspace" only when that is saved as
 * the last pick first, and a new tab would skip the save and show the
 * last workspace picked instead.
 */
export function placeLink(group: Pick<FolderGroup, "key" | "workspace">): string | undefined {

    return group.workspace ? workspaceAddress(group.key) : undefined;
}

/** A workspace's folders and runtime as lines, for the hover text of its name. */
function workspaceLines(workspace: Workspace): string {

    const runtime = workspace.runtime ? `${runtimeName(workspace.runtime)}${workspace.model ? ` · ${workspace.model}` : ""}` : "the server's default runtime";
    const extras = workspace.folders.slice(1);

    return [
        ...(extras.length ? [`Extra folders: ${extras.join(", ")}`] : []),
        `Main folder: ${mainFolderOf(workspace)} - its specs are kept here.`,
        `New sessions start on ${runtime}.`
    ].join("\n");
}

/** The dot of a place in the menu: waiting wins over working. */
function groupDot(chats: readonly Pick<ChatRow, "waiting" | "working">[]): React.ReactNode {

    return chats.some(chat => chat.waiting !== undefined)
        ? <StatusDot tone="waiting" label="a session here is waiting for you" />
        : chats.some(chat => chat.working) ? <StatusDot tone="working" label="a session here is working" /> : undefined;
}

export interface WorkspacePickerProps {

    chats: readonly ChatRow[];

    aliases: Aliases;

    workspaces: readonly Workspace[];

    /** The page's own workspace - see ChatList's `place`. Nothing: a page with none. */
    place?: string;

    /**
     * The branch the shown session works on - its own branch, or the
     * work item's. Named after the workspace's name when the workspace has
     * an open worktree. Nothing: the work item's branch is named.
     */
    branch?: string;

    /** Add a workspace: the workspace window, empty. */
    onAddFolder(): void;

    /** Edit workspace. */
    onEditFolder(workspace: Workspace): void;

    /** Remove from list, by the workspace's key. Its sessions stay. */
    onRemoveFolder(key: string): void;

    /** Next work item: the workspace window, for a new workspace like this one. */
    onNextItem(workspace: Workspace): void;

    /** Finish work item: the window that ends the workspace's own worktree. */
    onFinishWorkItem(workspace: Workspace): void;

    /** Archive workspace, or Unarchive workspace, by its key. */
    onArchiveWorkspace(key: string, archived: boolean): void;

    /** Rename: asks for the workspace's name. `folder`: its main folder; `key`: its key. */
    onAlias(folder: string, key?: string): void;

    /** Delete all sessions. `where` ends the question - `in 'api'`. */
    onDeleteMany(chatIds: string[], where: string): void;
}

export default function WorkspacePicker({ chats, workspaces, place, branch, onAddFolder, onEditFolder, onRemoveFolder, onNextItem, onFinishWorkItem, onArchiveWorkspace, onAlias, onDeleteMany }: WorkspacePickerProps) {

    const { groups, shownKey, shown } = useShownPlace(chats, workspaces, place);
    const workspace = shown.workspace;
    const here = chatsIn(chats, shownKey);

    /** Goes to a place: a saved workspace's page, else the start page with the panel on it. */
    const pick = (group: FolderGroup): void => {

        if (group.key === shownKey)
            return;

        savePanelPlace(group.key);
        goTo(group.workspace ? workspaceAddress(group.key) : chatAddress(undefined));
    };

    const placeItem = (group: FolderGroup): MenuEntry => ({
        label: group.label,
        icon: group.workspace ? "workspace" : "folder-off",
        // The shown place has a tick; the others a dot when a session there is working or waiting.
        end: group.key === shownKey ? <UiIcon name="check" size="sm" /> : groupDot(chatsIn(chats, group.key)),
        href: placeLink(group),
        onSelect: () => pick(group)
    });

    const archivedGroups = groups.filter(group => group.hidden);
    const deleteHere = (): void => {

        if (here.length)
            onDeleteMany(here.map(chat => chat.chatId), deleteWhere(shown.label));
    };

    // Last, after a line: what takes something away, in red.
    const lastGroup: MenuEntry[] = [
        ...(workspace
            ? [workspace.archived
                ? { label: "Unarchive workspace", icon: "unarchive" as const, onSelect: () => onArchiveWorkspace(shownKey, false) }
                : { label: "Archive workspace", icon: "archive" as const, danger: true, onSelect: () => onArchiveWorkspace(shownKey, true) }]
            : []),
        ...(here.length ? [{ label: "Delete all sessions", icon: "clear-all" as const, danger: true, onSelect: deleteHere }] : []),
        ...(workspace && !here.length ? [{ label: "Remove from list", icon: "list-remove" as const, danger: true, onSelect: () => onRemoveFolder(shownKey) }] : [])
    ];

    const menu: MenuEntry[] = [
        { heading: "Go to" },
        ...groups.filter(group => !group.hidden).map(placeItem),
        ...(archivedGroups.length ? [{ heading: "Archived workspaces" }, ...archivedGroups.map(placeItem)] : []),
        "divider",
        { heading: shown.label },
        ...(workspace ? [{ label: "Workspace page", icon: "open-new" as const, href: workspaceAddress(shownKey) }] : []),
        ...(workspace
            ? [
                { label: "Edit workspace", icon: "tune" as const, onSelect: () => onEditFolder(workspace) },
                { label: "Rename", icon: "tag" as const, onSelect: () => onAlias(workspace.folders[0]!, shownKey) }
            ]
            : []),
        ...(workspace && !workspace.archived ? [{ label: "Next work item", icon: "next-step" as const, onSelect: () => onNextItem(workspace) }] : []),
        ...(workspace && worktreeOpen(workspace.worktree) ? [{ label: "Finish work item...", icon: "check" as const, onSelect: () => onFinishWorkItem(workspace) }] : []),
        "divider",
        { label: "Add a workspace...", icon: "folder-new", onSelect: onAddFolder },
        ...(lastGroup.length ? ["divider" as const, ...lastGroup] : [])
    ];

    const tip = workspace
        ? `${shown.path}\n${workspaceLines(workspace)}`
        : "Sessions in no workspace - each works in its own folders, or in a scratch folder";

    // In a box of its own: the menu wraps its button, and the header's style places the box (frame.scss).
    return (
        <div className="eesha-header-place-box">
        <LibraryMenu
            ariaLabel="Workspaces"
            placement="bottom"
            items={menu}
            trigger={
                <button type="button" className="eesha-header-place" title={`${tip}\n\nClick to go to another workspace, or for this one's actions`}>
                    <UiIcon name={workspace ? "workspace" : "folder-off"} size="sm" />
                    <span className="eesha-place__label">{shown.label}</span>
                    {worktreeOpen(workspace?.worktree)
                        ? <span className="eesha-place__tag eesha-place__branch" title="The branch this works on">{branch ?? workspace.worktree.branch}</span>
                        : null}
                    {workspace?.archived ? <span className="eesha-place__tag">archived</span> : null}
                    <UiIcon name="expand" size="sm" />
                </button>
            } />
        </div>
    );
}
