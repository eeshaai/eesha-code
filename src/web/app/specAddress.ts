import { useEffect, useRef } from "react";

import type { ChatInfo, ChatRow, Workspace } from "../../server/protocol";
import type { EditorTab, TabsState } from "../editorTabs";
import { chatAddress, type SpecInAddress, workspaceAddress } from "../pageRoute";
import type { SddPlace } from "../workspacePick";
import { keepTabs } from "./carried";
import { specTabOf } from "./helpers";

/*
 * The spec the address keeps beside a session, so its files come back
 * after a reload, and the tabs kept for the next page.
 */

export function useSpecAddress(p: {
    specRestored: boolean;
    setSpecRestored: (restored: boolean) => void;
    specAt: SpecInAddress | undefined;
    stageAt: SpecInAddress | undefined;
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
    tabsMoved: boolean;
    tabsRestored: boolean;
    openSpecTab: (workspace: string, spec: SpecInAddress, phase?: string, quiet?: boolean) => void;
}): void {

    const { specRestored, setSpecRestored, specAt, stageAt, settings, unknown, chatsLoaded, chats, workspacePage, workspaceAt, oldSpecLink, chat, chatId, sddWorkspace, sddShown, tabs, tabsMoved, tabsRestored, openSpecTab } = p;

    // A normal chat's address names a spec: its last written document
    // opens beside it, once the page knows the workspace. A phase chat's
    // own file opens in stage.ts. Tabs that came back already: nothing opens.
    useEffect(() => {

        if (specRestored || !specAt)
            return;

        if (settings || unknown)
            return setSpecRestored(true);

        if (!chatsLoaded || !chat)
            return;

        if (sddShown && !chat.spec && !tabsMoved && !tabsRestored)
            openSpecTab(sddShown.key, specAt, undefined, true);

        setSpecRestored(true);

    }, [specRestored, specAt, settings, unknown, chatsLoaded, chat, sddShown, tabsMoved, tabsRestored, openSpecTab]);

    /** The spec the address keeps, by tab id - see the effect below. */
    const addressSpec = useRef<string | undefined>(undefined);

    // The address keeps one spec: the session's own; for a normal chat
    // the spec whose file is in front, else the one it kept while a file
    // of it is open, else any with an open file. Not before the lists
    // came: the address is made from their names - and made again when
    // they change (a new session listed, a rename).
    useEffect(() => {

        // A session or workspace that is not there keeps the address it came on.
        if (!specRestored || !chatsLoaded || settings || oldSpecLink || unknown || (!chatId && !workspacePage) || (workspacePage && !sddWorkspace))
            return;

        // The session's details are still to come: its spec is not known yet.
        if (!workspacePage && !chat)
            return;

        const specTabs = tabs.tabs.filter(tab => tab.what.kind === "spec");
        const kept = specTabs.find(tab => tab.id === tabs.active) ?? specTabs.find(tab => tab.id === addressSpec.current) ?? specTabs[0];

        addressSpec.current = kept?.id;

        const own = chat?.spec && sddShown ? { spec: chat.spec.spec, ...(chat.spec.folder ? { folder: chat.spec.folder } : {}) } : undefined;
        const spec = stageAt ?? own ?? specTabOf(kept?.what);
        const address = workspacePage ? workspaceAddress(workspaceAt ?? "", stageAt) : chatAddress(chatId, spec);

        if (`${location.pathname}${location.search}` !== address)
            history.replaceState(history.state, "", address);

        // The next session or stage of this spec keeps the open tabs.
        keepTabs(sddShown && spec ? { workspace: sddShown.key, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) } : undefined, tabs);

    }, [tabs, specRestored, chatsLoaded, chats, settings, oldSpecLink, unknown, chat, chatId, workspacePage, workspaceAt, stageAt, sddWorkspace, sddShown?.key]);
}

/** The tab in front, and the file it shows - its row is marked in Files. */
export function useFrontTab(tabs: TabsState): { activeTab: EditorTab | undefined; currentFile: string | undefined } {

    const activeTab: EditorTab | undefined = tabs.tabs.find(tab => tab.id === tabs.active);

    return { activeTab, currentFile: activeTab?.what.kind === "file" ? activeTab.what.path : undefined };
}
