import { useCallback, useEffect, useRef, useState } from "react";

import type { AgentFile } from "../../view/chat/pendingChanges";
import { API, type ChatInfo, type ChatRow, type StyleChat, type Workspace } from "../../server/protocol";
import { bridge } from "../bridge";
import { useSpecs } from "../ChatList";
import type { EditorTab, TabsState, TabWhat } from "../editorTabs";
import { chatAddress, goTo, type SpecInAddress } from "../pageRoute";
import { phaseLabel } from "../sideViewFacts";
import { useStyleCheck } from "../StyleCheck";
import { readWatched, specOfFiles, type WatchedSpec, writeWatched } from "../widgets/watchedSpec";
import { readStyleChat, styleChanges } from "../widgets/styleChat";
import { type SpecAction, type SpecCommandAnswer, specCommand, specsNamed } from "../../shared/specPaths";
import type { SddPlace } from "../workspacePick";

/*
 * The spec a chat belongs to - a phase chat's own, or the one a normal
 * chat is tied to - the `>spec` commands of the message box, and the
 * style a Write a style with AI chat writes.
 */

export function useSpecLink(p: {
    chat: ChatInfo | undefined;
    chatId: string | undefined;
    chats: ChatRow[];
    chatOn: boolean;
    running: boolean;
    agentFiles: AgentFile[];
    sddWorkspace: Workspace | undefined;
    sddShown: SddPlace | undefined;
    specRestored: boolean;
    tabs: TabsState;
    editorShown: boolean;
    activeTab: EditorTab | undefined;
    open: (what: TabWhat, title: string, tip: string, keep: boolean) => void;
    openSpecTab: (workspace: string, spec: SpecInAddress, phase?: string) => void;
    setNewSpecIn: (newSpecIn: { text?: string }) => void;
    addToast: (text: string) => void;
}) {

    const { chat, chatId, chats, chatOn, running, agentFiles, sddWorkspace, sddShown, specRestored, tabs, editorShown, activeTab, open, openSpecTab, setNewSpecIn, addToast } = p;

    /** `>spec` works here: the session is in a workspace. Its key. */
    const specsAt = sddShown?.key;

    /** This chat is a phase chat: SDD made it for this spec and phase. */
    const phaseLink = chat?.spec;

    /**
     * The spec a normal chat is tied to, so its steps show over the
     * thread - see watchedSpec.ts. A phase chat is tied by SDD itself.
     */
    const [watched, setWatched] = useState<WatchedSpec | undefined>(() => readWatched(bridge.chatId));

    useEffect(() => setWatched(readWatched(chatId)), [chatId]);

    const watch = useCallback((next: WatchedSpec | undefined) => {

        setWatched(next);
        writeWatched(chatId, next);

    }, [chatId]);

    /**
     * The style this chat writes - Write a style with AI (see
     * widgets/styleChat.ts). Checked after each turn that changed a file
     * in its folder.
     */
    const [styleChat, setStyleChat] = useState<StyleChat | undefined>(() => readStyleChat(bridge.chatId));

    useEffect(() => setStyleChat(readStyleChat(chatId)), [chatId]);

    const styleShown = chatOn ? styleChat : undefined;
    const styleCheck = useStyleCheck(styleShown, running, styleShown ? styleChanges(agentFiles, styleShown.folder) : "");

    const openStyleFile = useCallback(() => {

        if (!styleShown)
            return;

        const file = `${styleShown.folder}${styleShown.folder.includes("\\") ? "\\" : "/"}style.yml`;

        open({ kind: "file", path: file }, "style.yml", file, false);

    }, [styleShown, open]);

    /**
     * One `>spec>NAME>action` (see shared/specPaths.ts): the server runs
     * it and says what the page does next. `quiet`: only tie the chat to
     * the spec - a problem is not said. `text`: for `next`, what the
     * spec's box beside it says - the phase's first pass gets it.
     */
    const specAction = useCallback(async (spec: string, action: SpecAction, quiet = false, text?: string): Promise<void> => {

        if (!specsAt)
            return;

        let answer: SpecCommandAnswer & { problem?: string };

        try {

            answer = await bridge.request<SpecCommandAnswer>(API.sddCommand, {
                workspace: specsAt, spec, action,
                ...(phaseLink ? { phase: phaseLink.phase } : {}),
                ...(text?.trim() ? { text } : {})
            });

        } catch (error) {

            return quiet ? undefined : addToast(`Could not reach the server: ${(error as Error).message}`);
        }

        if (answer.problem || typeof answer.spec !== "string")
            return quiet ? undefined : addToast(answer.problem ?? "That did not work.");

        const tab: SpecInAddress = { spec: answer.spec, ...(answer.folder ? { folder: answer.folder } : {}) };

        // A normal chat is tied to the spec it just worked with.
        if (!phaseLink)
            watch({ ...tab, by: "pick" });

        if (answer.note)
            addToast(answer.note);

        if (answer.text)
            bridge.toView({ type: "addText", text: answer.text });

        if (answer.chatId && answer.chatId !== chatId)
            return goTo(chatAddress(answer.chatId, tab));

        if (answer.chatId || answer.open)
            openSpecTab(specsAt, tab, answer.open?.phase);

    }, [specsAt, phaseLink, chatId, watch, addToast, openSpecTab]);

    /**
     * Asked with each message before it is sent. A message that is
     * nothing but a `>spec` command is run here, and the agent never
     * sees it: `>spec>new <text>` opens New spec with the text, and
     * `>spec>NAME>open` (resume, next, ...) is an action. Any other
     * message is sent as typed - and one that names a spec's document
     * ties this chat to that spec.
     */
    const takeSend = useCallback((text: string): boolean => {

        if (!specsAt)
            return false;

        const command = specCommand(text);

        if (!command) {

            const named = specsNamed(text);

            if (named.length && !phaseLink)
                void specAction(named[named.length - 1]!, "watch", true);

            return false;
        }

        if (command.kind === "action")
            void specAction(command.spec, command.action);

        else if (sddWorkspace?.archived)
            addToast("This workspace is archived - no new spec can be made in it.");

        else
            setNewSpecIn(command.text ? { text: command.text } : {});

        return true;

    }, [specsAt, phaseLink, specAction, sddWorkspace?.archived, addToast]);

    // By itself: a turn of a normal chat wrote a file inside a spec's
    // folder, so the chat is tied to that spec. Not over a pick. The
    // server says whether the folder is a spec.
    const wroteIn = specsAt && !phaseLink && watched?.by !== "pick"
        ? specOfFiles(agentFiles.map(file => file.path))
        : undefined;

    const watchedName = watched?.spec;

    useEffect(() => {

        if (wroteIn && wroteIn.toLowerCase() !== watchedName?.toLowerCase())
            void bridge.request<SpecCommandAnswer>(API.sddCommand, { workspace: specsAt!, spec: wroteIn, action: "watch" })
                .then(answer => {

                    if (!answer.problem && typeof answer.spec === "string")
                        watch({ spec: answer.spec, ...(answer.folder ? { folder: answer.folder } : {}), by: "auto" });
                })
                .catch(() => undefined);

    }, [wroteIn, watchedName, specsAt, watch]);

    /**
     * The spec a chat belongs to: a phase chat's own, made by SDD; else
     * the spec a normal chat is tied to (watchedSpec.ts).
     */
    const link = chatOn ? chat?.spec : undefined;
    const tiedTo = chatOn && !link ? watched : undefined;
    const lineSpec = link ?? tiedTo;
    const lineTab: SpecInAddress | undefined = lineSpec ? { spec: lineSpec.spec, ...(lineSpec.folder ? { folder: lineSpec.folder } : {}) } : undefined;

    /** That spec shows now as the editor's tab beside the chat. */
    const lineSpecShown = lineTab !== undefined && editorShown && activeTab?.what.kind === "spec"
        && activeTab.what.spec === lineTab.spec && (activeTab.what.folder ?? "") === (lineTab.folder ?? "");

    /**
     * A phase chat opens beside its spec - the spec page: the document
     * big in the middle, this chat narrow on the right. Once per chat and
     * page load, so a spec tab closed by hand stays closed.
     */
    const openedSpecFor = useRef<string | undefined>(undefined);

    useEffect(() => {

        if (!specRestored || !link || !specsAt || !chat || openedSpecFor.current === chat.chatId)
            return;

        openedSpecFor.current = chat.chatId;

        const there = tabs.tabs.some(tab => tab.what.kind === "spec" && tab.what.spec === link.spec && (tab.what.folder ?? "") === (link.folder ?? ""));

        if (!there)
            openSpecTab(specsAt, { spec: link.spec, ...(link.folder ? { folder: link.folder } : {}) }, link.phase);

    }, [specRestored, link, specsAt, chat, tabs.tabs, openSpecTab]);

    // A phase chat's phase by the name its spec's style gives it - read
    // from the spec list, the same one the Sessions view reads.
    const { specs: linkSpecs } = useSpecs(link ? sddWorkspace : undefined);
    const linkPhase = link ? phaseLabel(linkSpecs, link.spec, link.folder, link.phase) : undefined;

    /** This session's row in the list: its pin or archive mark, and the question it waits on. None until it is saved. */
    const chatRow = chat ? chats.find(row => row.chatId === chat.chatId) : undefined;

    return { specsAt, watched, styleShown, styleCheck, openStyleFile, specAction, takeSend, link, lineSpec, lineTab, lineSpecShown, linkPhase, chatRow };
}
