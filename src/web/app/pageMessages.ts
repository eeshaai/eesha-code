import { useEffect, useRef } from "react";

import { fromServer } from "../../view/hostApi";
import { bridge } from "../bridge";
import { DESIGN_TITLE } from "../../shared/design";
import type { Toast } from "../Dialogs";
import { closeTab, tabId } from "../editorTabs";
import { pathKey } from "../fileMarks";
import { FIRST_TEXT_KEY, firstTextValue } from "../firstText";
import { noticeText, showNotice } from "../notices";
import { chatAddress, goTo, workspaceAddress } from "../pageRoute";
import { specLine } from "../sddLine";
import { applyFontSize, applyTheme } from "../theme";
import { applyEditorSide } from "../editorSide";
import { applyWindows } from "../windowMode";
import type { SddPlace } from "../workspacePick";
import { fileName, showUpgraded } from "./helpers";
import type { useSessionState } from "./sessionState";
import type { useTabs } from "./tabs";
import type { useUpdate } from "./update";
import type { usePanels } from "./panels";

/*
 * What the server and the chat view tell the page, and a spec's phase
 * starting in a chat.
 */

export function usePageMessages(
    session: ReturnType<typeof useSessionState>,
    update: ReturnType<typeof useUpdate>,
    editor: ReturnType<typeof useTabs>,
    panels: ReturnType<typeof usePanels>,
    sddShown: SddPlace | undefined,

    /** The page is a session or a stage of a spec. */
    ofSpec: boolean,
    addToast: (text: string, chatId?: string, offer?: Toast["offer"]) => void,
    loadChats: () => Promise<void>) {

    const { chatId, setChatId, setChat, setUnknown, setMoved, setRunning, setPrompts, setShown, setMark, setSides } = session;
    const { reloadOnHello, setVersion, setInstall } = update;
    const { tabs, setTabs, open, askedAgentDiffs, replaceTurnTab, setAgentDiffs } = editor;
    const { listOpen, panelState, setPanelState } = panels;

    /**
     * The workspaces whose specs this tab shows: those of its spec tabs,
     * and the page's own on a spec's session or stage, and while the Sessions or Specs view lists its specs. A spec's notice
     * (`eesha.sddNote`) is shown only here. Kept in a ref so the page's
     * message handler, set up once, reads the current one.
     */
    const sddShowing = useRef<(string | undefined)[]>([]);

    sddShowing.current = [ofSpec || (listOpen && (panelState.view === "sessions" || panelState.view === "specs")) ? sddShown?.key : undefined, ...tabs.tabs.flatMap(tab => tab.what.kind === "spec" ? [tab.what.workspace] : [])];

    /** The tabs open now, for the same reason. */
    const openIds = useRef<string[]>([]);

    openIds.current = tabs.tabs.map(tab => tab.id);

    useEffect(() => {

        const offPage = bridge.onPage(message => {

            switch (message.type) {

                case "eesha.hello":

                    if (reloadOnHello.current)
                        return location.reload();

                    if (message.upgraded)
                        showUpgraded(message.upgraded, addToast);

                    applyTheme(message.theme);
                    applyFontSize(message.fontSize);
                    setVersion(message.version);
                    setInstall(message.install);

                    if (message.chat)
                        setChat(message.chat);

                    return;

                // Changed on the settings page, in this tab or another.
                case "eesha.theme":
                    return applyTheme(message.theme);

                case "eesha.fontSize":
                    return applyFontSize(message.fontSize);

                case "eesha.windows":
                    return applyWindows(message.windows);

                case "eesha.editorArea":
                    return applyEditorSide(message.editorArea);

                case "eesha.chat":
                    return setChat(message.chat);

                case "eesha.sideChats":
                    return message.sides.chatId === bridge.chatId ? setSides(message.sides) : undefined;

                case "eesha.unknownChat":
                    return setUnknown(true);

                case "eesha.moved":
                    return setMoved(true);

                // The chat on screen was deleted: its workspace's page takes
                // its place - in the Back list too, so Back skips the gone chat.
                case "eesha.workspacePage":
                    return goTo(workspaceAddress(message.workspace), true);

                case "eesha.listChanged":
                    return void loadChats();

                case "eesha.note":
                    return addToast(message.text);

                case "eesha.offer":
                    return bridge.chatId ? addToast(message.text, undefined, { id: message.id, action: message.action, chatId: bridge.chatId }) : undefined;

                // A spec's notice: only where its workspace's specs are shown.
                case "eesha.sddNote":
                    return void (sddShowing.current.includes(message.workspace) && addToast(message.text));

                case "eesha.attention":
                    return addToast(message.text, message.chatId);

                // A turn ended or the agent asked something - this tab's
                // chat, or one with no tab. A click on the notice goes to
                // that chat.
                case "eesha.notify":

                    showNotice(message, () => {

                        if (message.chatId !== bridge.chatId)
                            bridge.switchTo(message.chatId);
                    });

                    if (message.chatId === bridge.chatId)
                        setMark(noticeText(message).mark);

                    return;

                case "eesha.prompt":
                    return setPrompts(current => [...current, { id: message.id, prompt: message.prompt }]);

                // A changed file clicked in the thread or the AI changes
                // list: its diff as a tab.
                case "eesha.diff": {

                    const { type: _type, ...diff } = message;

                    // Asked by a file tab's "AI changes": shown in that tab, no tab of its own.
                    const asked = diff.from && !diff.turn ? pathKey(`${diff.from.root}/${diff.from.file}`) : undefined;

                    if (asked && askedAgentDiffs.current.delete(asked))
                        return setAgentDiffs(current => ({ ...current, [asked]: diff }));

                    open({ kind: "turn", diff }, fileName(diff.path), `${diff.path} - ${diff.turn ? "before and after the turn" : "before the turn and now"}`, false);

                    // The other comparison of a turn's diff takes the old tab's place.
                    const replaced = replaceTurnTab.current;
                    replaceTurnTab.current = undefined;

                    if (replaced && replaced !== tabId({ kind: "turn", diff }))
                        setTabs(current => closeTab(current, replaced));

                    return;
                }

                case "eesha.review":
                    return setShown({ kind: "review", files: message.files });

                // A file link in the thread: the file as a tab.
                case "eesha.file":

                    // `asks`: the tab itself asks whether to open it.
                    if (!message.asks && (message.problem !== undefined || message.text === undefined))
                        return addToast(message.problem ?? `Could not read ${message.path}.`);

                    return open({ kind: "file", path: message.path }, fileName(message.path), message.path, false);

                // A design is new or changed. An open one draws itself again
                // (DesignTab.tsx) and stays where it is, so it never takes
                // the place of the tab you are reading.
                case "eesha.design": {

                    const what = { kind: "design" as const, path: message.path, ...(message.show ? { asked: Date.now() } : {}) };

                    if (!message.show && openIds.current.includes(tabId(what)))
                        return;

                    return open(what, DESIGN_TITLE, message.path, true);
                }
            }
        });

        // The chat on screen was deleted and another took its place: the
        // chat view has redrawn itself, and the list is read again.
        const offChat = bridge.onChat(next => {

            setChatId(next);
            void loadChats();

            // The side chats went with the old one.
            setSides(now => now?.chatId === next ? now : undefined);
            setPanelState(now => now.drawer === "side" ? (({ drawer: _closed, side: _gone, ...rest }) => rest)(now) : now);
        });

        // "busy": a turn is running, so the folders cannot change until it
        // ends. "history": sent after a rename or a delete, so the list is
        // read again.
        const onView = (event: MessageEvent) => {

            if (!fromServer(event))
                return;

            const data = event.data as { type?: unknown; running?: unknown } | undefined;

            if (data?.type === "busy")
                setRunning(data.running === true);
            else if (data?.type === "history")
                void loadChats();
        };

        window.addEventListener("message", onView);

        void loadChats();

        // The start page and Settings have no chat, but the stream still
        // brings the theme, the text size and the notices.
        bridge.connect();

        return () => {

            offPage();
            offChat();
            window.removeEventListener("message", onView);
        };
    }, [addToast, loadChats, open]);

    // A phase of the spec in front started in a chat: the page goes to
    // that chat, with the spec as a tab beside it. Already there: it stays.
    // With text - the Doc tab's notes - the text goes in that chat's
    // message box: now when it is on screen, else once the page for it
    // has loaded (see the first-text effect in firstMessage.ts).
    useEffect(() => specLine.onPhaseChat((id, spec, text) => {

        if (id === chatId) {

            if (text)
                bridge.toView({ type: "addText", text });

            return;
        }

        if (text) {

            try {

                sessionStorage.setItem(FIRST_TEXT_KEY, firstTextValue(id, text, false));

            } catch {

                // No storage: the page still goes to the chat.
            }
        }

        goTo(chatAddress(id, { spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) }));

    }), [chatId]);
}
