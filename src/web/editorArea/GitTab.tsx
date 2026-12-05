import { ChangeLetter, DiffCounts, EditorDiff, EditorGap, EditorIconButton, EditorView } from "../../view/ui";
import { useDiffCounts, useEditorDiffText } from "../../view/diff/editorDiff";
import { GitAction, GitDiffAsk } from "../../server/protocol";
import { DiffNav, gitBlockActions, LayoutSwitch, useChangeCount, useChangeFocus, useGitRun, useSpaceOnly } from "../diffParts";
import { pathKey } from "../fileMarks";
import { fullPath } from "../gitView";
import { gitLabels, useGitDiff, type TabHelp } from "./shared";
import { PathLine } from "./PathLine";

/**
 * A git diff tab: letter, path, counts, the change arrows, the space-only
 * switch, layout and Open file - and Stage block, Revert block or Unstage
 * block on each change of a Changes or Staged diff.
 */
export function GitTab({ root, ask, help }: { root: string; ask: GitDiffAsk; help: TabHelp }) {

    const { diff, problem, read } = useGitDiff(root, ask);
    const mark = ask.side === "commit" ? undefined : help.marks.get(pathKey(`${root}/${ask.path}`));
    const [beforeLabel, afterLabel] = gitLabels(ask);
    const diffText = useEditorDiffText(diff, { ignoreSpace: help.ignoreSpace });
    const counts = useDiffCounts(diff);
    const changeCount = useChangeCount(diffText);
    const nav = useChangeFocus(changeCount);
    const spaces = useSpaceOnly(diff, help.ignoreSpace);
    const gitRun = useGitRun(root, help.running, help.gitAction, () => void read());
    const blockHow = { off: gitRun.off, run: (action: GitAction) => void gitRun.run(action), confirm: help.confirm };

    // No Open file for a file that is gone: deleted on disk, or deleted by the commit shown.
    const gone = mark?.letter === "D" || (ask.side === "commit" && diff !== undefined && !diff.binary && !diff.tooLarge && diff.after === "" && Boolean(diff.before));

    return (
        <EditorView
            head={(
                <>
                    <ChangeLetter letter={mark?.letter} />
                    <PathLine path={`${root}/${ask.path}`} folders={help.folders} />
                    {counts ? <DiffCounts added={counts.added} removed={counts.removed} /> : null}
                    <EditorGap />
                    <DiffNav
                        count={changeCount}
                        focused={nav.focus?.index}
                        onStep={nav.step}
                        spaces={spaces}
                        ignoreSpace={help.ignoreSpace}
                        onIgnoreSpace={help.onIgnoreSpace} />
                    <LayoutSwitch layout={help.layout} onLayout={help.onLayout} />
                    {gone ? null : <EditorIconButton icon="open-file" label="Open file" onClick={() => help.onOpen({ kind: "file", path: fullPath(root, ask.path) }, true)} />}
                </>
            )}>
            <EditorDiff
                diff={diffText}
                problem={problem}
                path={ask.path}
                layout={help.layout}
                beforeLabel={beforeLabel}
                afterLabel={afterLabel}
                newText="A new file."
                noChangeText="No change in the text."
                blockActions={gitBlockActions(ask, diff, help.ignoreSpace, blockHow)}
                focusChange={nav.focus}
                onFocusChange={nav.pick} />
        </EditorView>
    );
}
