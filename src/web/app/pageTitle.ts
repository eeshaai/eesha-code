import { useEffect } from "react";

import type { ChatInfo } from "../../server/protocol";
import { pageTitle } from "../notices";

/*
 * The browser tab's title, and the mark in front of it after a notice.
 */

export function usePageTitle(
    chat: ChatInfo | undefined,
    mark: string | undefined,
    setMark: (mark: undefined) => void,
    workspacePage: boolean,
    workspaceName: string | undefined): void {

    useEffect(() => {

        // A session shows its workspace's name after its own. A workspace
        // page already shows the workspace's name as the title.
        document.title = pageTitle(
            chat?.title ?? (workspacePage ? workspaceName ?? "Workspace" : undefined),
            mark,
            chat ? workspaceName : undefined);

    }, [chat, mark, workspacePage, workspaceName]);

    // The title's mark goes once the person is at the page again: the
    // tab comes to the front, the window gets the focus, or they click
    // or type in it - the notice can come while they are looking.
    useEffect(() => {

        if (!mark)
            return;

        const seen = () => setMark(undefined);
        const shown = () => { if (document.visibilityState === "visible") seen(); };

        window.addEventListener("focus", seen);
        window.addEventListener("pointerdown", seen, true);
        window.addEventListener("keydown", seen, true);
        document.addEventListener("visibilitychange", shown);

        return () => {

            window.removeEventListener("focus", seen);
            window.removeEventListener("pointerdown", seen, true);
            window.removeEventListener("keydown", seen, true);
            document.removeEventListener("visibilitychange", shown);
        };
    }, [mark]);
}
