import { useEffect, useState } from "react";

import type { ChatInfo } from "../../server/protocol";
import { API } from "../../server/protocol";
import type { ExplorerState } from "../../server/explorerState";
import { bridge } from "../bridge";
import { NO_TABS, TabsState } from "../editorTabs";
import { joinFileTabs, savedOf, tabsOf, withFileTabs } from "../explorerSaved";

/*
 * A session's file tabs: brought back when the session shows, and kept
 * after each change.
 */

export function useSessionTabs(
    chat: ChatInfo | undefined,
    chatId: string | undefined,
    tabs: TabsState,
    setTabs: (update: (current: TabsState) => TabsState) => void,
    tabsMoved: boolean,
    addToast: (text: string, chatId?: string) => void) {

    /** The session the file tabs belong to, once its kept tabs are back. Until then nothing is kept. */
    const [tabsFor, setTabsFor] = useState<string | undefined>();

    // A session's file tabs come back when it is shown: on opening, and on
    // moving to it from another session, whose file tabs go (explorerSaved.ts).
    const sessionShown = !!chat && chat.chatId === chatId;

    useEffect(() => {

        if (!sessionShown || !chatId || tabsFor === chatId)
            return;

        let moved = false;

        bridge.request<{ state?: ExplorerState; gone?: number }>(API.sessionTabs, { chatId })
            .catch(() => ({ state: undefined, gone: 0 }))
            .then(kept => {

                if (moved)
                    return;

                setTabs(current => (tabsMoved ? joinFileTabs : withFileTabs)(current, kept.state ? tabsOf(kept.state, true) : NO_TABS));
                setTabsFor(chatId);

                if (kept.gone)
                    addToast(kept.gone === 1 ? "1 file open last time in this session is not there any more." : `${kept.gone} files open last time in this session are not there any more.`, chatId);
            });

        return () => { moved = true; };

    }, [sessionShown, chatId, tabsFor, tabsMoved, addToast]);

    // Each change to a session's file tabs is kept for next time, a moment after the last one.
    useEffect(() => {

        if (!chatId || tabsFor !== chatId)
            return;

        const later = setTimeout(() => void bridge.request(API.saveSessionTabs, { chatId, state: savedOf(tabs, {}) }).catch(() => undefined), 400);

        return () => clearTimeout(later);

    }, [tabs, tabsFor, chatId]);
}
