import { useEffect, useState } from "react";

import type { EditorTab } from "../editorTabs";
import { loadRecent, noteRecent, type RecentPlace, recentKey } from "../recent";

/*
 * The footer's Recent: the sessions and specs opened last in this
 * browser (recent.ts).
 */

export function useRecentPlaces(chatOn: boolean, chatId: string | undefined, activeTab: EditorTab | undefined, footerPop: string | undefined, stagePlace: { workspace: string; spec: string; folder?: string } | undefined) {

    /** The footer's Recent: the sessions and specs opened last in this browser (recent.ts). */
    const [recent, setRecent] = useState<RecentPlace[]>(loadRecent);

    // Recent: the session on screen, and a spec whose file came to the front or whose stage is the page.
    useEffect(() => {

        if (chatOn && chatId)
            setRecent(noteRecent({ kind: "session", chatId }));

    }, [chatOn, chatId]);

    const frontSpec = activeTab?.what.kind === "spec" ? activeTab.what : stagePlace;
    const frontSpecKey = frontSpec ? recentKey({ kind: "spec", workspace: frontSpec.workspace, spec: frontSpec.spec, ...(frontSpec.folder ? { folder: frontSpec.folder } : {}) }) : undefined;

    useEffect(() => {

        if (frontSpec)
            setRecent(noteRecent({ kind: "spec", workspace: frontSpec.workspace, spec: frontSpec.spec, ...(frontSpec.folder ? { folder: frontSpec.folder } : {}) }));

    }, [frontSpecKey]);

    // Recent opens: read again, since another tab may have opened places since.
    useEffect(() => {

        if (footerPop === "recent")
            setRecent(loadRecent());

    }, [footerPop]);

    /** The page on screen, not listed under Recent. */
    const hereKeys = [...(chatOn && chatId ? [recentKey({ kind: "session", chatId })] : []), ...(frontSpecKey ? [frontSpecKey] : [])];

    return { recent, hereKeys };
}
