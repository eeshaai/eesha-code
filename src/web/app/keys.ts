import { useCallback, useEffect, useRef } from "react";

import type { ChatInfo, ChatRow, Workspace } from "../../server/protocol";
import { bridge } from "../bridge";
import { listOrder } from "../chatGroups";
import { isMac, shortcutOf, typesText, worksInShell } from "../shortcuts";
import { type PanelState, pickDrawer, pickView, type View } from "../sideState";

/*
 * Picking the panel's view, and the page's keys.
 */

export function usePageKeys(p: {
    chat: ChatInfo | undefined;
    chatId: string | undefined;
    chats: ChatRow[];
    workspaces: readonly Workspace[];
    settings: boolean;
    chatOn: boolean;
    running: boolean;
    maximized: boolean;
    view: View;
    viewPlace: { key: string; folders: readonly string[] } | undefined;
    shortcuts: boolean;
    searching: boolean;
    setBesideHidden: (hidden: boolean) => void;
    setPanelState: (update: (now: PanelState) => PanelState) => void;
    setListOpen: (open: boolean | ((now: boolean) => boolean)) => void;
    setFooterPop: (update: (current: string | undefined) => string | undefined) => void;
    setSearching: (update: (current: boolean) => boolean) => void;
    setShortcuts: (update: (current: boolean) => boolean) => void;
    setFindingFile: (finding: boolean) => void;
    toggleLogs: () => void;
    newChat: (folder?: string) => Promise<void>;
    openChat: (next: string) => void;
    addToast: (text: string) => void;
}) {

    const { chat, chatId, chats, workspaces, settings, chatOn, running, maximized, view, viewPlace, shortcuts, searching, setBesideHidden, setPanelState, setListOpen, setFooterPop, setSearching, setShortcuts, setFindingFile, toggleLogs, newChat, openChat, addToast } = p;

    /**
     * A view's icon or key: the panel shows that view, or hides when it
     * shows it already. Maximized, the panel is hidden: the maximize ends
     * and the view shows, rather than hiding one you cannot see.
     */
    const pickPanelView = useCallback((one: View) => {

        if (maximized) {

            setBesideHidden(false);
            setPanelState(now => ({ ...now, open: true, view: one }));

            return;
        }

        // The view on screen is `view`, which may stand in for one not offered here.
        setPanelState(now => pickView({ ...now, view }, one));

    }, [maximized, view]);

    /** The next other session that waits for an answer, after this one in the list's order. */
    const nextWaiting = (): ChatRow | undefined => {

        const order = listOrder(chats, workspaces);
        const at = order.findIndex(row => row.chatId === chatId);

        return [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find(row => row.chatId !== chatId && row.waiting !== undefined);
    };

    // The keys, read in the capture phase so a control with the focus
    // cannot swallow them first. They act on what is on screen now - the
    // ref holds this draw's values for the one listener.
    const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);

    keys.current = (event: KeyboardEvent): void => {

        const mac = isMac();
        const shortcut = shortcutOf(event, mac);

        // A window over the page - a question, a diff - keeps its keys.
        // Ctrl+/ still closes the shortcut list itself, and Ctrl+K the
        // search window.
        const covered = document.querySelector("[role=dialog]") !== null;

        if (covered && !(shortcut === "help" && shortcuts) && !(shortcut === "search" && searching))
            return;

        if (!shortcut) {

            // Typing with nothing in focus goes into the compose box: the
            // focus moves before the key lands, so the letter goes there.
            if (typesText(event) && chatOn && (document.activeElement === document.body || !document.activeElement))
                document.querySelector<HTMLTextAreaElement>(".eesha-main .ee-prompt-input__textarea")?.focus();

            return;
        }

        const target = event.target as HTMLElement | null;

        // In the drawer's shell the keys go to the shell.
        if (target?.closest(".eesha-shell__screen") && !worksInShell(shortcut))
            return;

        const typing = target?.closest("input, textarea, [contenteditable=true]") !== null && target !== null;

        // Option+arrows move the cursor by paragraph in a Mac text box.
        if (mac && typing && (shortcut === "previousChat" || shortcut === "nextChat" || shortcut === "nextWaiting"))
            return;

        // In the editor, Alt+Shift+Down copies the line down.
        if (shortcut === "nextWaiting" && target?.closest(".eesha-editor-column"))
            return;

        // Ctrl+F finds in the chat. The editor and the drawer have their
        // own find or the browser's, and in our find box a second Ctrl+F
        // is the browser's.
        if (shortcut === "findInChat") {

            if (!chatOn || target?.closest(".eesha-editor-column, .ee-drawer, .chat-find"))
                return;

            event.preventDefault();
            bridge.toView({ type: "find" });

            return;
        }

        // Esc stops the turn only from the chat's message box, with no
        // menu open - a menu, or the box's own list of files and
        // commands, takes Esc first.
        if (shortcut === "stop") {

            const inCompose = target?.closest(".eesha-main .ee-prompt-input") !== null && target !== null;
            const listOpen = document.querySelector(".eesha-main [role=listbox], [role=menu]") !== null;

            if (!inCompose || listOpen || !running || !chatOn)
                return;

            event.preventDefault();
            bridge.toChat({ type: "cancel" });

            return;
        }

        event.preventDefault();

        switch (shortcut) {

            case "newChat":
                return void newChat(chat?.folders[0]);

            case "previousChat":
            case "nextChat": {

                const order = listOrder(chats, workspaces);
                const at = order.findIndex(row => row.chatId === chatId);
                const next = at < 0 ? order[0] : order[at + (shortcut === "nextChat" ? 1 : -1)];

                if (next)
                    openChat(next.chatId);

                return;
            }

            case "search":
                return setSearching(current => !current);

            case "list":

                if (settings)
                    return;

                // Maximized: the layout comes back with the panel shown - see `pickPanelView`.
                if (maximized) {

                    setBesideHidden(false);
                    setListOpen(true);

                    return;
                }

                setListOpen(current => !current);

                return;

            case "files":

                if (!settings)
                    pickPanelView("files");

                return;

            case "git":

                if (!settings)
                    pickPanelView("git");

                return;

            case "logs":

                if (chatOn)
                    toggleLogs();

                return;

            case "drawer":

                if (chatOn)
                    setPanelState(now => now.drawer ? pickDrawer(now, now.drawer) : pickDrawer(now, "jobs"));

                return;

            case "recent":
                return setFooterPop(current => current === "recent" ? undefined : "recent");

            case "nextWaiting": {

                const next = nextWaiting();

                if (next)
                    openChat(next.chatId);
                else
                    addToast("No other session is waiting for you.");

                return;
            }

            case "findFile":

                if (viewPlace && viewPlace.folders.length)
                    setFindingFile(true);

                return;

            case "help":
                return setShortcuts(current => !current);
        }
    };

    useEffect(() => {

        const onKey = (event: KeyboardEvent) => keys.current(event);

        window.addEventListener("keydown", onKey, true);

        return () => window.removeEventListener("keydown", onKey, true);

    }, []);

    return pickPanelView;
}
