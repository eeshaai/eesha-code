import { useCallback, useRef, useState } from "react";

import type { ToChatView } from "../../shared/chatMessages";
import type { FileEntry } from "../../view/ui";
import type { ToolTextAsk } from "../../server/protocol";
import { focusSdd } from "../../sdd/view/host";
import { bridge } from "../bridge";
import type { DiffLayout } from "../EditorArea";
import { NO_TABS, openTab, tabId, TabsState, TabWhat, toolTabTitle, type TurnDiff } from "../editorTabs";
import type { SpecInAddress } from "../pageRoute";
import { editorFits, pageWidth, Widths } from "../sideState";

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
    setEditorHidden: (hidden: boolean) => void) {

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

    /** The editor's tabs. Kept only in the page's memory: a reload starts with none, but the spec tab the address names. */
    const [tabs, setTabs] = useState<TabsState>(NO_TABS);

    /**
     * The phase each spec tab shows first, by tab id: the one picked in
     * a link or a menu. Without one, the phase of the chat beside it. A
     * spec tab is drawn again each time it comes to the front.
     */
    const [specPicks, setSpecPicks] = useState<Record<string, string>>({});

    /**
     * What `open` needs to know of the layout now, without being made again
     * on each change. `chatBeside`: a session's chat is on the right of the
     * editor; set once the page knows (place.ts).
     */
    const layout = useRef({ listOpen, navWidth, widths, chatBeside: false, workspacePage: false });

    /**
     * Opens a file, a diff or a spec as a tab, and shows the editor. When
     * the editor would get less than its least room, the panel on the
     * left closes by itself.
     */
    const open = useCallback((what: TabWhat, title: string, tip: string, keep: boolean) => {

        setTabs(current => openTab(current, { title, tip, what }, keep));
        setEditorHidden(false);

        const now = layout.current;

        // Something on the right of the editor: a session's chat, or on a workspace page a spec's pane. Nothing on the start page.
        const right = now.chatBeside || (now.workspacePage && what.kind === "spec") ? now.widths.chat : 0;

        if (now.listOpen && !editorFits(pageWidth(window.innerWidth), now.navWidth, right))
            setListOpen(false);
    }, []);

    /** Opens a spec as a tab here, or shows it - at `phase` when one is given. */
    const openSpecTab = useCallback((workspace: string, spec: SpecInAddress, phase?: string) => {

        const what: TabWhat = { kind: "spec", workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) };

        if (phase) {

            setSpecPicks(current => ({ ...current, [tabId(what)]: phase }));

            // Drawn already: it moves now. Drawn later: it starts there.
            focusSdd(phase.includes("@") ? { ownerId: phase } : { phase });
        }

        open(what, spec.spec, `Spec ${spec.spec}${spec.folder ? ` in ${spec.folder}` : ""}`, true);

    }, [open]);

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
        tabs, setTabs, specPicks, layout, open, openSpecTab, attach, openToolText
    };
}
