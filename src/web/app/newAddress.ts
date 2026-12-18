import { useEffect, useRef } from "react";

import { type Workspace, workspaceKey } from "../../server/protocol";
import { goTo, newSessionOfAddress } from "../pageRoute";

/*
 * The `/new` address (pageRoute.ts): a page opened at it starts a new
 * session at once and moves to it. `/new` alone starts it in No
 * workspace, with no folder, so it works in its own empty scratch folder.
 * `/new?workspace=<key>` starts it in that workspace, as its "New session"
 * does.
 *
 * The session takes the place of `/new` in the tab's history, so Back
 * does not start another one. A page the browser loads ahead of time
 * (Chrome does that for an address being typed) starts nothing until it
 * is really shown.
 */

type NewChat = (folder?: string, text?: string, pick?: undefined, workspace?: string, send?: boolean, style?: undefined, replace?: boolean) => Promise<void>;

/** What `/new` does, once the workspace list is in when the address names a workspace. */
export function startFromNewAddress(asked: { workspace?: string }, workspaces: readonly Workspace[], newChat: NewChat, addToast: (text: string) => void): void {

    if (asked.workspace === undefined)
        return void newChat(undefined, "", undefined, undefined, false, undefined, true);

    const workspace = workspaces.find(one => workspaceKey(one) === asked.workspace);

    if (!workspace || workspace.archived) {

        addToast(workspace
            ? `${workspace.name} is archived, so no session was started. Unarchive it first.`
            : "That workspace is not in the list any more, so no session was started.");

        return goTo("/", true);
    }

    void newChat(workspace.folders[0], "", undefined, asked.workspace, false, undefined, true);
}

/** Whether the browser is loading this page ahead of time, before anyone sees it. */
function prerendering(): boolean {

    return (document as Document & { prerendering?: boolean }).prerendering === true;
}

export function useNewAddress(chatsLoaded: boolean, workspaces: readonly Workspace[], newChat: NewChat, addToast: (text: string) => void): void {

    const done = useRef(false);

    useEffect(() => {

        const asked = newSessionOfAddress(location.pathname, location.search);

        // The workspace list is needed to find a named workspace's folder.
        if (done.current || !asked || (asked.workspace !== undefined && !chatsLoaded))
            return;

        const start = (): void => {

            if (done.current)
                return;

            done.current = true;
            startFromNewAddress(asked, workspaces, newChat, addToast);
        };

        if (!prerendering())
            return start();

        document.addEventListener("prerenderingchange", start, { once: true });

        return () => document.removeEventListener("prerenderingchange", start);

    }, [chatsLoaded, workspaces, newChat, addToast]);
}
