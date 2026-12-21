import { useCallback, useRef, useState } from "react";

import type { ToChatView } from "../../shared/chatMessages";
import type { FileEntry } from "../../view/ui";
import type { ToolTextAsk } from "../../server/protocol";
import { bridge } from "../bridge";
import type { DiffLayout } from "../EditorArea";
import { openTab, TabsState, TabWhat, toolTabTitle, type TurnDiff } from "../editorTabs";
import type { SpecInAddress } from "../pageRoute";
import { startTabs } from "./carried";
import { lastWritten, readSpecFacts, shownFile, specFileTab, stageOfPhase } from "./specFile";
import { editorSide } from "../editorSide";
import { editorFits, editorFitsRight, pageWidth, Widths } from "../sideState";

/*
 * The editor's tabs: opening a file, a diff, a spec or a tool call's
 * text as a tab, and the settings every diff and file tab shares.
 */

export function useTabs(
    chatId: string | undefined,
    listOpen: boolean,
    navWidth: number,
    widths: Widths,
    setListOpen: (open: boolean) => void,
    setEditorHidden: (hidden: boolean) => void,
    addToast: (text: string) => void) {

    /** Diffs inline or side by side, for every diff tab. Not saved: a reload goes back to side by side. */
    const [diffLayout, setDiffLayout] = useState<DiffLayout>("split");

    /** Diffs hide lines that differ only in spaces, for every diff tab. Not saved, as the layout. */
    const [ignoreSpace, setIgnoreSpace] = useState(false);

    /** File tabs say who last changed the cursor line, for every file tab. Not saved, as the layout. */
    const [blame, setBlame] = useState(false);

    /** "AI changes" in a file tab: the diff the chat sent, by `pathKey` of the file - and which files asked for one. */
    const [agentDiffs, setAgentDiffs] = useState<Record<string, TurnDiff>>({});
    const askedAgentDiffs = useRef(new Set<string>());

    /** A turn's diff switched to the other comparison: the tab the answer takes the place of. */
    const replaceTurnTab = useRef<string | undefined>(undefined);

    /** The tabs this page starts with: kept from the session before of the same spec, or a spec's files after a reload - see carried.ts. */
    const [start] = useState(startTabs);

    /** The editor's tabs. */
    const [tabs, setTabs] = useState<TabsState>(start.state);

    /**
     * What `open` needs to know of the layout now, without being made again
     * on each change. `chatBeside`: a session or a stage is beside the
     * editor; set once the page knows (place.ts).
     */
    const layout = useRef({ listOpen, navWidth, widths, chatBeside: false });

    /**
     * Opens a file, a diff or a spec as a tab, and shows the editor. When
     * the editor would get less than its least room, the panel on the
     * left closes by itself.
     */
    const open = useCallback((what: TabWhat, title: string, tip: string, keep: boolean) => {

        setTabs(current => openTab(current, { title, tip, what }, keep));
        setEditorHidden(false);

        const now = layout.current;

        // A session or a stage is beside the editor. Nothing on the start page.
        const right = now.chatBeside ? now.widths.chat : 0;

        const fits = editorSide() === "right" && right
            ? editorFitsRight(pageWidth(window.innerWidth), now.navWidth)
            : editorFits(pageWidth(window.innerWidth), now.navWidth, right);

        if (now.listOpen && !fits)
            setListOpen(false);
    }, []);

    /**
     * Opens a file of a spec as a tab here, or shows it: the one of
     * `phase`, else the last one written. Not written yet: a notice says
     * so, and no tab opens. `quiet`: no notice either.
     */
    const openSpecTab = useCallback((workspace: string, spec: SpecInAddress, phase?: string, quiet = false): void => {

        void readSpecFacts(workspace, spec)
            .then(facts => {

                const stage = phase ? stageOfPhase(phase) : undefined;
                const found = stage ? facts.phases.find(one => one.id === stage) : lastWritten(facts.phases);

                if (!found || !shownFile(found))
                    return quiet ? undefined : addToast(found?.file ? `${found.file} is not written yet.` : `Spec ${spec.spec} has no file to show yet.`);

                const tab = specFileTab(workspace, spec, found);

                open(tab.what, tab.title, tab.tip, true);
            })
            .catch((error: Error) => quiet ? undefined : addToast(error.message));

    }, [open, addToast]);

    /** The + on a file in the pane: the file goes in the compose box as a chip. */
    const attach = useCallback((entry: FileEntry) => {

        // A folder goes as its path - the name ends in "/" so its chip reads as a folder.
        const message: ToChatView = { type: "addFiles", files: [{ path: entry.relativePath, name: entry.isDirectory ? `${entry.name}/` : entry.name }] };

        bridge.toView(message);
    }, []);

    // The chat on screen, read when a tool call's text is opened.
    const chatNow = useRef(chatId);
    chatNow.current = chatId;

    /** An opened tool call's Open full output, input or diff: that whole text as a tab. */
    const openToolText = useCallback((callId: string, ask: ToolTextAsk, subject: string) => {

        const id = chatNow.current;

        if (!id)
            return;

        open({ kind: "tool", chatId: id, callId, ask, subject }, toolTabTitle(ask, subject), toolTabTitle(ask, subject, true), false);
    }, [open]);

    return {
        diffLayout, setDiffLayout, ignoreSpace, setIgnoreSpace, blame, setBlame, agentDiffs, setAgentDiffs, askedAgentDiffs, replaceTurnTab,
        tabs, setTabs, tabsMoved: start.moved, tabsRestored: start.restored, layout, open, openSpecTab, attach, openToolText
    };
}
