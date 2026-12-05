import { useState } from "react";

import { EditorTabs } from "../view/ui";
import { type PromptRequest } from "../server/protocol";
import { PromptDialog } from "./Dialogs";
import type { TabsState } from "./editorTabs";
import type { EditorHelp, TabHelp } from "./editorArea/shared";
import { TabBody } from "./editorArea/TabBody";

export { type DiffLayout, type EditorHelp, type TabHelp } from "./editorArea/shared";

/*
 * The editor tabs the Files, Git and Changed files views share. The
 * library's Tabs draws the row: a close button on every tab, the preview tab in italics, a double-click keeps it. Only the tab
 * that shows is drawn, and read again each time it shows.
 *
 * A file tab's head is all icons, each with its name as a tooltip: the
 * path, git's letter and the AI's sparkle when they changed it, then a
 * switch of the views the file has - File, Git diff, AI diff, and Preview
 * for a Markdown file - then Find (or, in a diff, Side by side / Inline),
 * Copy path and Add this file to the message. Preview colours the spec
 * words when the file sits in a `spec` or `specs` folder; an icon turns
 * that off. The file is coloured, its changed lines marked, and picked
 * lines can go to the message box. A diff tab shows its letter, path,
 * line counts and the Side by side / Inline icons; a turn's diff
 * also what was asked and a switch between the turn alone and the turn
 * against now.
 *
 * Every diff's head also has arrows to the previous and next change with
 * "1 of 3", and a switch that hides lines which differ only in spaces. A
 * Changes diff has Stage block and Revert block on each change, a Staged
 * diff Unstage block, and the AI diff a purple Revert block. In the File
 * view a click on a change mark opens that change in a small box under
 * the line; the blame switch shows who last changed the cursor line; a
 * file with conflicts has a row of picks above each conflict. The All
 * changes tab (ChangesTab.tsx) and the merge editor tab are tabs too.
 * Everything that changes files is off while the agent works.
 *
 * The library draws all of it (EditorTabs, EditorView, SegmentSwitch).
 * This file reads the files and the git diffs from the server, picks what
 * each tab shows, and passes it in.
 */

export default function EditorArea({ state, emptyText, help, running, onShow, onClose, onKeep, onHide, beside, maximized, onMaximize }: {
    state: TabsState;

    /** Said when no tab is open - what the list on the left opens. */
    emptyText: string;

    help: EditorHelp;

    /** The agent is working: every button of the tabs that changes files is off. */
    running: boolean;

    onShow(id: string): void;
    onClose(id: string): void;
    onKeep(id: string): void;

    /** Hides the editor. Its tabs stay open, and come back with it. */
    onHide(): void;

    /** What is beside the editor - "chat" - for the maximize button's hover text. Nothing: only the panels are beside it. */
    beside?: string;

    /** The editor takes the whole row: what is beside it is hidden. */
    maximized: boolean;

    /** Maximizes the editor, or gives the room back. */
    onMaximize(): void;
}) {

    // A question a tab asks before a step that loses work: Revert block, Discard.
    const [asking, setAsking] = useState<{ prompt: PromptRequest; run(): void }>();

    const tabHelp: TabHelp = {
        ...help,
        running,
        confirm: (text, action, run) => setAsking({ prompt: { kind: "confirm", text, action }, run })
    };

    return (
        <>
            <EditorTabs
                tabs={state.tabs}
                active={state.active}
                emptyText={emptyText}
                renderTab={tab => <TabBody tab={tab} help={tabHelp} />}
                onShow={onShow}
                onClose={onClose}
                onKeep={onKeep}
                onHide={onHide}
                onMaximize={onMaximize}
                maximized={maximized}
                maximizeTitle={`Maximize the editor - the ${beside ? `${beside} and the ` : ""}panels hide until you restore it`}
                restoreTitle={`Restore the editor - the ${beside ? `${beside} and the ` : ""}panels show beside it again`} />

            {asking
                ? (
                    <PromptDialog
                        prompt={asking.prompt}
                        onAnswer={value => { setAsking(undefined); if (value !== undefined) asking.run(); }} />
                )
                : null}
        </>
    );
}
