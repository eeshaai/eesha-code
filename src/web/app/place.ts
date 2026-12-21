import { useEffect } from "react";

import { ChatInfo, ChatRow, mainFolderOf, type Workspace, workspaceKey, worktreeOpen } from "../../server/protocol";
import { bridge } from "../bridge";
import { earlyChatPlace, type SpecInAddress } from "../pageRoute";
import { type Aliases, folderName } from "../chatGroups";
import type { TabsState } from "../editorTabs";
import type { PanelState, View, Widths } from "../sideState";
import { useShownPlace } from "../WorkspacePicker";
import { sddPlace } from "../workspacePick";

/*
 * Where the page is and what it shows: a session, a workspace page, the
 * start page or Settings; which workspace and folders the views work
 * in; whether the editor shows; which views the icon bar offers.
 */

/**
 * The page's workspace, for SDD: a workspace page's own; on a
 * session, the workspace the session recorded. Nothing: a session in
 * no workspace - it has no specs, whatever its folders - or the start
 * page.
 */
export function pageSdd(workspacePage: boolean, workspaceAt: string | undefined, chat: ChatInfo | undefined, workspaces: readonly Workspace[]) {

    const sddWorkspace = workspacePage
        ? workspaces.find(one => workspaceKey(one) === workspaceAt)
        : chat?.workspace !== undefined
            ? workspaces.find(one => workspaceKey(one) === chat.workspace)
            : undefined;

    /** That workspace's key, name and main folder - for New spec and Copy a style. */
    const sddShown = sddWorkspace ? sddPlace(sddWorkspace) : undefined;

    return { sddWorkspace, sddShown };
}

export function usePlace(p: {
    chat: ChatInfo | undefined;
    chatId: string | undefined;
    chats: ChatRow[];
    workspaces: readonly Workspace[];
    aliases: Aliases;
    unknown: boolean;
    moved: boolean;
    settings: boolean;
    workspacePage: boolean;
    workspaceAt: string | undefined;
    oldSpecLink: unknown;

    /** A stage of a spec with no session: the page is that stage's. */
    stageAt: SpecInAddress | undefined;
    sddWorkspace: Workspace | undefined;
    sddShown: ReturnType<typeof sddPlace> | undefined;
    tabs: TabsState;
    editorHidden: boolean;
    besideHidden: boolean;
    setBesideHidden: (hidden: boolean) => void;
    listOpen: boolean;
    navWidth: number;
    widths: Widths;
    panelState: PanelState;
    layout: { current: { listOpen: boolean; navWidth: number; widths: Widths; chatBeside: boolean } };
}) {

    const { chat, chatId, chats, workspaces, aliases, unknown, moved, settings, workspacePage, workspaceAt, oldSpecLink, stageAt, sddWorkspace, sddShown, tabs, editorHidden, besideHidden, setBesideHidden, listOpen, navWidth, widths, panelState, layout } = p;

    /** The session's workspace, for the header row: its name, "No workspace", or its first folder and how many more. */
    const chatPlace = chat?.workspace;

    /** The session's workspace when it has an open worktree: the work item line shows above the message box. */
    const chatWorktree = chatPlace ? workspaces.find(one => workspaceKey(one) === chatPlace && worktreeOpen(one.worktree)) : undefined;

    const folderLabel = chat
        ? chat.folders.length ? `${(chatPlace ? aliases.get(chatPlace) : undefined) ?? folderName(chat.folders[0], aliases)}${chat.folders.length > 1 ? ` +${chat.folders.length - 1}` : ""}` : "No workspace"
        : "";

    const listed = chat ? chats.some(row => row.chatId === chat.chatId) : true;

    /** There is a chat the panels and tabs can show things of. */
    const chatOn = chat !== undefined && !unknown && !moved && !settings;

    layout.current = { listOpen, navWidth, widths, chatBeside: chatOn || stageAt !== undefined };

    /** The session has a folder: AI changes needs one. */
    const hasFolder = (chat?.folders.length ?? 0) > 0;

    /**
     * The session's workspace before the server says it (right after a
     * move to it, or a reload): from its row in the chat list, else from
     * when this tab made it, else from what the server named with the
     * page. Without this the header and the Sessions section showed
     * the place picked last - often "No workspace" - for a moment.
     */
    const row = !chat && chatId ? chats.find(one => one.chatId === chatId) : undefined;
    const earlyPlace = row ? row.workspace ?? "" : chatId ? earlyChatPlace(chatId) : undefined;

    /** The page's workspace, for the header and the Sessions section: the session's workspace, else "" for No workspace - whatever its folders - else a workspace page's. */
    const herePlace = chat ? chatPlace ?? "" : earlyPlace ?? (workspacePage ? workspaceAt : undefined);

    /** The workspace the header shows: the start page's box starts a session there. */
    const headerPlace = useShownPlace(chats, workspaces, herePlace);

    /** The start page is shown: no session, no workspace page, not Settings. */
    const startPage = !settings && !workspacePage && !oldSpecLink && !chatId;

    /**
     * With no session: the workspace the page shows - a workspace page's
     * own, or on the start page the one its header shows. Nothing: "No
     * workspace", or an archived one.
     */
    const pageWorkspace = chatOn ? undefined : workspacePage ? sddWorkspace : startPage ? headerPlace.shown.workspace : undefined;
    const pageWorkspaceOn = pageWorkspace && !pageWorkspace.archived ? pageWorkspace : undefined;
    const pageWorkspaceKey = pageWorkspaceOn ? workspaceKey(pageWorkspaceOn) : undefined;

    // The Git and Files views' requests name it (bridge.ts `viewBody`). Set while drawing, so the views' first reads
    // after this draw already carry it.
    bridge.pageWorkspace = pageWorkspaceKey;

    /** That workspace's folders, its open worktree in place of its main folder - as the server works them out. */
    const pageFolders = pageWorkspaceOn ? [mainFolderOf(pageWorkspaceOn), ...pageWorkspaceOn.folders.slice(1)] : [];

    /**
     * Where the Git and Files views work: the session's folders; with no
     * session, the folders of the workspace the page shows. Nothing:
     * neither - the views say so. `key` changes when the place does, so
     * the views read it again.
     */
    const viewPlace = chatOn
        ? { key: [chat!.chatId, chat!.scratch, ...chat!.folders].join("|"), folders: chat!.folders }
        : pageWorkspaceKey
            ? { key: `workspace|${pageWorkspaceKey}|${pageFolders.join("|")}`, folders: pageFolders }
            : undefined;

    /** With no session: a session of the page's workspace is working, so the git buttons that change a repository wait. */
    const workspaceWorking = pageWorkspaceKey !== undefined && chats.some(row => row.workspace === pageWorkspaceKey && row.working);

    /** The editor shows: a tab is open and it was not hidden. */
    const editorShown = chatOn && tabs.tabs.length > 0 && !editorHidden;

    /** On a workspace page: a file or a diff shows in its place - or beside it, on a stage's page. */
    const workspaceEditorShown = workspacePage && tabs.tabs.length > 0 && !editorHidden;

    /** On the start page: a file or a diff that the Git or Files view opened shows beside the page. */
    const startEditorShown = startPage && tabs.tabs.length > 0 && !editorHidden;

    // The editor hidden or its last tab closed: a maximize is over, so the
    // chat (or the page) is back, and the next tab opens beside it.
    const editorBeside = editorShown || workspaceEditorShown || startEditorShown;

    useEffect(() => {

        if (!editorBeside)
            setBesideHidden(false);

    }, [editorBeside]);

    /** The editor takes the whole row now. */
    const maximized = besideHidden && editorBeside;

    /**
     * The views the icon bar offers now: Specs on a page with a workspace,
     * Files and Git on every page (they say when there is nothing to show),
     * AI changes with a session that has a folder - it needs git, which
     * records each turn. Specs is there before the server says the
     * session's workspace too, so the Spec explorer does not blink on a
     * move to another session.
     */
    const early = !chat && earlyPlace !== undefined && workspaces.some(one => workspaceKey(one) === earlyPlace);
    const views: View[] = [
        "sessions",
        ...(!settings && (sddShown || early) ? ["specs" as const] : []),
        ...(!settings ? ["files" as const, "git" as const] : []),
        ...(chatOn && hasFolder ? ["changes" as const] : [])
    ];

    /** The view the panel shows: the one picked, or Sessions while the picked one is not offered here. */
    const view: View = views.includes(panelState.view) ? panelState.view : "sessions";

    /** A view is on screen: the panel shows it, and nothing is maximized. */
    const viewShown = (one: View): boolean => listOpen && !maximized && view === one;

    /** The agent pane shows: a session, not hidden behind a maximized editor. */
    const agentShown = chatOn && !(editorShown && besideHidden);

    return {
        chatWorktree, folderLabel, listed, chatOn, hasFolder, herePlace, headerPlace, startPage, viewPlace, workspaceWorking,
        editorShown, workspaceEditorShown, startEditorShown, maximized, views, view, viewShown, agentShown
    };
}
