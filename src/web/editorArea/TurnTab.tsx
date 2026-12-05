import { useMemo } from "react";

import { AskedNote, ChangeLetter, DiffCounts, EditorDiff, EditorGap, EditorIconButton, EditorView, SegmentSwitch } from "../../view/ui";
import { diffLineCounts, useEditorDiffText } from "../../view/diff/editorDiff";
import { DiffNav, LayoutSwitch, useChangeCount, useChangeFocus, useSpaceOnly } from "../diffParts";
import type { EditorTab, TurnDiff } from "../editorTabs";
import { fullPath } from "../gitView";
import type { TabHelp } from "./shared";
import { PathLine } from "./PathLine";

/** What one turn did to a file, or the file before the turn against now - with what was asked. */
export function TurnTab({ tab, diff, help }: { tab: EditorTab; diff: TurnDiff; help: TabHelp }) {

    const asked = diff.from ? help.turnMessages[`${diff.from.root}|${diff.from.after}`] : undefined;
    const letter = diff.before === undefined ? "A" : diff.after === "" ? "D" : "M";
    const diffText = useEditorDiffText(diff, { ignoreSpace: help.ignoreSpace });
    const counts = useMemo(() => diff.binary ? undefined : diffLineCounts(diff.before, diff.after), [diff]);
    const changeCount = useChangeCount(diffText);
    const nav = useChangeFocus(changeCount, diff.turn);
    const spaces = useSpaceOnly(diff, help.ignoreSpace);
    const from = diff.from;

    return (
        <EditorView
            head={(
                <>
                    <ChangeLetter letter={letter} />
                    <PathLine path={diff.path} folders={[]} />
                    {counts ? <DiffCounts added={counts.added} removed={counts.removed} /> : null}
                    <EditorGap />
                    {diff.from
                        ? (
                            <SegmentSwitch<"turn" | "now">
                                label="Compare"
                                value={diff.turn ? "turn" : "now"}
                                options={[
                                    { value: "turn", text: "What this turn did", title: "The file before this turn and right after it" },
                                    { value: "now", text: "Before the turn vs now", title: "The file before this turn and as it is now" }
                                ]}
                                onChange={value => { if ((value === "turn") !== Boolean(diff.turn)) help.onCompare(tab, diff); }} />
                        )
                        : null}
                    <DiffNav
                        count={changeCount}
                        focused={nav.focus?.index}
                        onStep={nav.step}
                        spaces={spaces}
                        ignoreSpace={help.ignoreSpace}
                        onIgnoreSpace={help.onIgnoreSpace} />
                    <LayoutSwitch layout={help.layout} onLayout={help.onLayout} />
                    {from && letter !== "D"
                        ? <EditorIconButton icon="open-file" label="Open file" onClick={() => help.onOpen({ kind: "file", path: fullPath(from.root, from.file) }, true)} />
                        : null}
                </>
            )}>
            {asked ? <AskedNote text={asked} actionText="Go to the session" onAction={help.onGoToSession} /> : null}
            <EditorDiff
                diff={diffText}
                path={diff.path}
                layout={help.layout}
                beforeLabel="Before the turn"
                afterLabel={diff.turn ? "After the turn" : "Now"}
                newText={diff.turn ? "A new file - the turn added all of it." : "A new file - the agent made it."}
                noChangeText={diff.turn ? "No change - the turn left the file as it was." : "No change - the file is as it was before the turn."}
                focusChange={nav.focus}
                onFocusChange={nav.pick} />
        </EditorView>
    );
}
