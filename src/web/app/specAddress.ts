import { useEffect, useRef } from "react";

import type { ChatInfo, ChatRow, Workspace } from "../../server/protocol";
import type { EditorTab, TabsState } from "../editorTabs";
import { chatAddress, goTo, type SpecInAddress, workspaceAddress } from "../pageRoute";
import { readWatched } from "../widgets/watchedSpec";
import { lastSpecChat } from "../workspaceView";
import type { SddPlace } from "../workspacePick";
import { specTabOf } from "./helpers";

/*
 * The spec tab the address keeps, so it comes back after a reload, and
 * a spec in front on a workspace page moving to its session.
 */

export function useSpecAddress(p: {
    specRestored: boolean;
    setSpecRestored: (restored: boolean) => void;
    specAt: SpecInAddress | undefined;
    settings: boolean;
    unknown: boolean;
    chatsLoaded: boolean;
    chats: ChatRow[];
    workspacePage: boolean;
    workspaceAt: string | undefined;
    oldSpecLink: unknown;
    chat: ChatInfo | undefined;
    chatId: string | undefined;
    sddWorkspace: Workspace | undefined;
    sddShown: SddPlace | undefined;
    tabs: TabsState;
    openSpecTab: (workspace: string, spec: SpecInAddress, phase?: string) => void;
}): void {

    const { specRestored, setSpecRestored, specAt, settings, unknown, chatsLoaded, chats, workspacePage, workspaceAt, oldSpecLink, chat, chatId, sddWorkspace, sddShown, tabs, openSpecTab } = p;

    // The address's spec tab opens once the page knows its workspace - the
    // session's, or the workspace page's - at the phase of the chat beside
    // it. With no workspace to open it in, it is dropped.
    useEffect(() => {

        if (specRestored || !specAt)
            return;

        if (settings || unknown)
            return setSpecRestored(true);

        if (!chatsLoaded || (!workspacePage && !chat))
            return;

        if (sddShown)
            openSpecTab(sddShown.key, specAt);

        setSpecRestored(true);

    }, [specRestored, specAt, settings, unknown, chatsLoaded, workspacePage, chat, sddShown, openSpecTab]);

    /** The spec tab the address keeps, by tab id - see the effect below. */
    const addressSpec = useRef<string | undefined>(undefined);

    // The address keeps one spec tab, so it comes back after a reload: the
    // one in front, else the one it kept while that is still open, else
    // any open one. Nothing else of the tabs is kept. Not before the
    // lists came: the address is made from their names - and made again
    // when they change (a new session listed, a rename).
    useEffect(() => {

        // A session or workspace that is not there keeps the address it came on.
        if (!specRestored || !chatsLoaded || settings || oldSpecLink || unknown || (!chatId && !workspacePage) || (workspacePage && !sddWorkspace))
            return;

        const specTabs = tabs.tabs.filter(tab => tab.what.kind === "spec");
        const kept = specTabs.find(tab => tab.id === tabs.active) ?? specTabs.find(tab => tab.id === addressSpec.current) ?? specTabs[0];

        addressSpec.current = kept?.id;

        const spec = specTabOf(kept?.what);
        const address = workspacePage ? workspaceAddress(workspaceAt ?? "", spec) : chatAddress(chatId, spec);

        if (`${location.pathname}${location.search}` !== address)
            history.replaceState(history.state, "", address);

    }, [tabs, specRestored, chatsLoaded, chats, settings, oldSpecLink, unknown, chatId, workspacePage, workspaceAt, sddWorkspace]);
}

/**
 * The tab in front, and on a workspace page the spec beside the page.
 * Called after the repositories' effects (repos.ts), as the page always
 * ran them.
 */
export function useSpecPane(tabs: TabsState, workspaceEditorShown: boolean, workspacePage: boolean, workspaceAt: string | undefined, chatsLoaded: boolean, chats: ChatRow[]) {

    /** The file the open tab shows - its row is marked in Files. */
    const activeTab: EditorTab | undefined = tabs.tabs.find(tab => tab.id === tabs.active);

    /** A spec tab in front on a workspace page: the page beside it is that spec's pane (WorkspacePage.tsx). */
    const specBesidePage = workspaceEditorShown ? specTabOf(activeTab?.what) : undefined;

    // A spec in front on a workspace page that a session has worked on:
    // the page goes to that session, with the spec beside it, so the
    // spec's chat goes on in the right-hand pane.
    const specPaneChat = workspacePage && workspaceAt && specBesidePage && chatsLoaded
        ? lastSpecChat(chats, workspaceAt, specBesidePage, id => readWatched(id))?.chatId
        : undefined;

    useEffect(() => {

        if (specPaneChat && specBesidePage)
            goTo(chatAddress(specPaneChat, specBesidePage), true);

    }, [specPaneChat, specBesidePage]);
    const currentFile = activeTab?.what.kind === "file" ? activeTab.what.path : undefined;

    return { activeTab, specBesidePage, currentFile };
}
