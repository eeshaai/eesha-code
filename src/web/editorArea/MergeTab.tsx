import { useEffect, useMemo, useState } from "react";

import { Button, ChangeLetter, EditorAction, EditorGap, EditorNote, EditorView, MergeEditor, type MergePick, UiIcon } from "../../view/ui";
import { parseConflicts } from "../../view/diff/conflicts";
import { diffStamp } from "../../view/diff/partApply";
import { GitDiffAsk } from "../../server/protocol";
import { ChangeArrows, useGitRun } from "../diffParts";
import { conflictsLeftText, mergeNotes, mergeParts, stepChange } from "../diffTabs";
import type { TabWhat } from "../editorTabs";
import { fullPath } from "../gitView";
import { useGitDiff, type TabHelp } from "./shared";
import { PathLine } from "./PathLine";

export type MergeWhat = Extract<TabWhat, { kind: "merge" }>;

/**
 * A file with conflicts in the merge editor: Incoming and Current side by
 * side, the Result under them. A tick picks a side of each conflict.
 * Complete merge writes the result and stages the file, once every
 * conflict has a pick. The file is read from disk, and again when its
 * repository changes; a new text starts the picks over.
 */
export function MergeTab({ what, help }: { what: MergeWhat; help: TabHelp }) {

    const ask = useMemo<GitDiffAsk>(() => ({ side: "conflict", path: what.path }), [what.path]);
    const { diff, problem, read } = useGitDiff(what.root, ask);
    const text = diff && !diff.binary && !diff.tooLarge ? diff.after : undefined;
    const file = useMemo(() => text !== undefined ? parseConflicts(text) : undefined, [text]);
    const parts = useMemo(() => file ? mergeParts(file) : [], [file]);
    const notes = file ? mergeNotes(file) : undefined;

    const [picks, setPicks] = useState<(MergePick | undefined)[]>([]);
    const [focus, setFocus] = useState<{ index: number; at: number }>();

    useEffect(() => {

        setPicks([]);
        setFocus(undefined);

    }, [text]);

    const gitRun = useGitRun(what.root, help.running, help.gitAction, () => void read());

    const count = file?.count ?? 0;
    const left = Array.from({ length: count }, (_, index) => picks[index]).filter(pick => pick === undefined).length;
    const path = fullPath(what.root, what.path);
    const name = what.path.split("/").pop() ?? what.path;
    const openFile = () => help.onOpen({ kind: "file", path }, true);

    const step = (by: 1 | -1) => {

        const index = stepChange(focus?.index, count, by);

        if (index !== undefined)
            setFocus({ index, at: Date.now() });
    };

    // Why Complete merge is off: the agent works or a step runs, or a conflict has no pick yet.
    const blocked = gitRun.off ?? (left ? "Pick a side for every conflict first." : undefined);

    const complete = () => {

        if (!file || text === undefined)
            return;

        void gitRun.run({
            kind: "resolveConflicts",
            path: what.path,
            picks: Array.from({ length: count }, (_, index) => picks[index] ?? null),
            stage: true,
            stamp: diffStamp(undefined, text)
        });
    };

    const note = problem
        ? problem
        : !diff
            ? "Reading the file..."
            : diff.binary
                ? "Not a text file: the merge editor shows text only."
                : diff.tooLarge
                    ? "The file is too large to show."
                    : undefined;

    return (
        <EditorView
            head={(
                <>
                    <ChangeLetter letter="!" title="Conflict in git" />
                    <PathLine path={path} folders={help.folders} />
                    <EditorGap />
                    {file
                        ? (
                            <>
                                <span>{conflictsLeftText(left, count)}</span>
                                <ChangeArrows count={count} onStep={step} previous="Previous conflict (Shift+Alt+F5)" next="Next conflict (Alt+F5)" />
                                <Button
                                    type="button"
                                    variant="primary"
                                    fill="solid"
                                    size="sm"
                                    className="eesha-merge-complete"
                                    disabled={blocked !== undefined}
                                    title={blocked ?? "Write the result to the file and stage it"}
                                    onClick={complete}>
                                    <UiIcon name="check" size="xs" />
                                    Complete merge
                                </Button>
                            </>
                        )
                        : null}
                </>
            )}>
            {note !== undefined
                ? <div className="eesha-editor-notes"><EditorNote>{note}</EditorNote></div>
                : !file || !notes
                    ? (
                        <div className="eesha-merge-done">
                            <span>No conflict marks left in this file.</span>
                            <EditorAction icon="open-file" variant="secondary" onClick={openFile}>Open file</EditorAction>
                        </div>
                    )
                    : (
                        <div className="eesha-editor-fill">
                            <MergeEditor
                                className="eesha-editor-fill__part"
                                path={what.path}
                                parts={parts}
                                incomingLabel="Incoming"
                                {...(notes.incoming ? { incomingNote: notes.incoming } : {})}
                                currentLabel="Current"
                                currentNote={notes.current}
                                resultNote={`${name} on disk, once you complete the merge`}
                                picks={picks}
                                onPick={(index, pick) => setPicks(now => {

                                    const next = [...now];

                                    next[index] = pick;

                                    return next;
                                })}
                                focus={focus}
                                disabled={help.running} />
                        </div>
                    )}
        </EditorView>
    );
}
