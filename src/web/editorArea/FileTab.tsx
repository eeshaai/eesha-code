import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AgentMark, ChangeLetter, ChangePeek, CodeDiff, EditorDiff, EditorFile, EditorGap, EditorIconButton, EditorView, type FileLens, type IconName, SegmentSwitch } from "../../view/ui";
import { useEditorDiffText } from "../../view/diff/editorDiff";
import { parseConflicts } from "../../view/diff/conflicts";
import { changedLineMarks, deletedAfter, diffLines } from "../../view/diff/lineDiff";
import { diffStamp } from "../../view/diff/partApply";
import { isMarkdownPath } from "../../view/text/specWords";
import { GitAction, GitDiffAsk, type SpecOfFileView } from "../../server/protocol";
import { agentBlockActions, DiffNav, gitBlockActions, LayoutSwitch, peekActions, useChangeCount, useChangeFocus, useGitRun, useSpaceOnly } from "../diffParts";
import { changeAtLine, conflictLines, fileChanges, peekLine, peekNote, peekSections, repoOf } from "../diffTabs";
import { useFileBlame } from "../fileBlame";
import { type GitMark, pathKey } from "../fileMarks";
import { useAskFirst } from "../openAnyway";
import { useWordWrap } from "../wordWrap";
import { gitLabels, readFile, useGitDiff, type TabHelp } from "./shared";
import { PathLine } from "./PathLine";
import { DocView } from "./DocView";
import { useFileChanged } from "../fileWatch";

export const copy = (text: string) => void navigator.clipboard?.writeText(text);

/** What git says about a file, in a few words. */
export function markText(mark: GitMark): string {

    switch (mark.letter) {

        case "!": return "Conflict in git";
        case "U": return "New file, not in git yet";
        case "A": return "Added in git";
        case "D": return "Deleted in git";
        case "R": return "Renamed in git";
        default: return "Changed in git";
    }
}

export type FileMode = "file" | "doc" | "git" | "agent";

/**
 * A file tab: the path line, the switch, and the file - or its git change,
 * or what the agent changed. A spec's document is the same tab (SpecTab.tsx):
 * `spec` says which spec and stage it is of.
 */
export function FileTab({ path, help, spec }: { path: string; help: TabHelp; spec?: SpecOfFileView }) {

    const key = pathKey(path);
    const mark = help.marks.get(key);
    const agent = help.agentFiles.find(one => pathKey(one.path) === key);

    // A Markdown file opens on its Doc view (DocView.tsx): the same view a spec's documents have.
    const markdown = spec !== undefined || isMarkdownPath(path);

    const [mode, setMode] = useState<FileMode>(markdown ? "doc" : "file");

    // Where the Doc view puts its buttons in the top bar.
    const [headOutline, setHeadOutline] = useState<HTMLElement | null>(null);
    const [headEdit, setHeadEdit] = useState<HTMLElement | null>(null);
    const docHead = useMemo(() => ({ outline: headOutline, edit: headEdit }), [headOutline, headEdit]);

    const [findRequest, setFindRequest] = useState(0);
    const [wrap, setWrap] = useWordWrap();

    // The File view is read again when the file changes on disk (useFileWatch in EditorArea.tsx), where it was scrolled to.
    const fileBox = useRef<HTMLDivElement>(null);
    const keepScroll = useRef<number | undefined>(undefined);

    useFileChanged(path, () => {

        keepScroll.current = fileBox.current?.querySelector(".ee-file-viewer__body")?.scrollTop;
        setFileRound(value => value + 1);
    });

    // Git's change for this file: its changed lines, and the Git changes view.
    const ask = useMemo<GitDiffAsk | undefined>(
        () => mark && mark.side !== "conflict" ? { side: mark.side, path: mark.path } : undefined,
        [mark?.side, mark?.path]); // eslint-disable-line react-hooks/exhaustive-deps

    const git = useGitDiff(mark?.root, ask);

    const lineMarks = useMemo(() => {

        const diff = git.diff;

        return diff && !diff.binary && !diff.tooLarge ? changedLineMarks(diff.before ?? "", diff.after) : undefined;

    }, [git.diff]);

    // The same diff line by line: where lines were deleted (a red mark),
    // and each change, for the small diff a click on a mark opens.
    const fileLines = useMemo(() => {

        const diff = git.diff;

        return diff && !diff.binary && !diff.tooLarge ? diffLines(diff.before ?? "", diff.after) : undefined;

    }, [git.diff]);

    const deleted = useMemo(() => git.diff && fileLines ? deletedAfter(git.diff.before ?? "", git.diff.after) : undefined, [git.diff, fileLines]);
    const changes = useMemo(() => fileLines ? fileChanges(fileLines) : [], [fileLines]);

    // The change open under its line. A diff read again with fewer changes closes it.
    const [peekAt, setPeekAt] = useState<number | undefined>();
    const peekChange = peekAt !== undefined ? changes[peekAt] : undefined;
    const peekLines = useMemo(() => peekChange && fileLines ? peekSections(fileLines, peekChange) : undefined, [peekChange, fileLines]);

    // The file view is read again (drawn anew) after a step here wrote the file.
    const [fileRound, setFileRound] = useState(0);
    const [fileText, setFileText] = useState<string | undefined>();

    const { fetch: readOrAsk, question } = useAskFirst(path, readFile);

    const fetchFile = useCallback(async (file: string) => {

        const text = await readOrAsk(file);

        setFileText(text);

        // Read again after a change on disk: back to where it was scrolled, once the lines are drawn.
        const top = keepScroll.current;

        if (top !== undefined) {

            keepScroll.current = undefined;
            requestAnimationFrame(() => requestAnimationFrame(() => {

                const body = fileBox.current?.querySelector(".ee-file-viewer__body");

                if (body)
                    body.scrollTop = top;
            }));
        }

        return text;
    }, [readOrAsk]);

    const gitRun = useGitRun(mark?.root, help.running, help.gitAction, () => void git.read());

    /** Runs a git step from the File view. One that wrote the file reads it again; the open change closes. */
    const act = (action: GitAction) => void gitRun.run(action).then(() => {

        setPeekAt(undefined);

        if (action.kind === "revertPart" || action.kind === "resolveConflicts")
            setFileRound(value => value + 1);
    });

    // A conflict: a row of picks above each one. Each settles only its own conflict, and the file is read again.
    const conflicts = useMemo(() => mark?.side === "conflict" && fileText !== undefined ? parseConflicts(fileText) : undefined, [mark?.side, fileText]);

    const lens: FileLens[] | undefined = conflicts && mark && fileText !== undefined
        ? conflictLines(conflicts).map((line, index) => {

            const settle = (pick: "current" | "incoming" | "both") => act({
                kind: "resolveConflicts",
                path: mark.path,
                picks: Array.from({ length: conflicts.count }, (_, at) => at === index ? pick : null),
                stamp: diffStamp(undefined, fileText)
            });

            const off = gitRun.off !== undefined;

            return {
                line,
                links: [
                    { label: "Accept Current", disabled: off, onSelect: () => settle("current") },
                    { label: "Accept Incoming", disabled: off, onSelect: () => settle("incoming") },
                    { label: "Accept Both", disabled: off, onSelect: () => settle("both") },
                    { label: "Open merge editor", onSelect: () => help.onOpen({ kind: "merge", root: mark.root, path: mark.path }, true) }
                ]
            };
        })
        : undefined;

    // AI changes: asked of the chat each time the view is picked, so it is never old.
    // With blame on, asked too: a line the agent added and nobody committed says so.
    const askAgent = useRef(help.askAgentDiff);
    askAgent.current = help.askAgentDiff;

    useEffect(() => {

        if ((mode === "agent" || (mode === "file" && help.blame)) && agent)
            askAgent.current(agent);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, agent?.path, agent?.before, help.blame]);

    // A switch to a view the file no longer has goes back to the file.
    useEffect(() => {

        if ((mode === "git" && !mark) || (mode === "agent" && !agent) || (mode === "doc" && !markdown))
            setMode("file");

    }, [mode, mark, agent, markdown]);

    const agentDiff = help.agentDiffs[key];
    const gitDiffText = useEditorDiffText(git.diff, { ignoreSpace: help.ignoreSpace });
    const agentDiffText = useEditorDiffText(agentDiff, { ignoreSpace: help.ignoreSpace });
    const turnKey = agent ? `${agent.root}|${agent.after}` : undefined;
    const asked = turnKey ? help.turnMessages[turnKey] : undefined;

    // The diff on show: its changes for the arrows, its space-only lines when hidden.
    const shownSides = mode === "git" ? git.diff : mode === "agent" ? agentDiff : undefined;
    const changeCount = useChangeCount(mode === "git" ? gitDiffText : mode === "agent" ? agentDiffText : undefined);
    const nav = useChangeFocus(changeCount, mode);
    const spaces = useSpaceOnly(shownSides, help.ignoreSpace);

    const blockHow = { off: gitRun.off, run: act, confirm: help.confirm };

    // Who changed each line: git's blame, in the repository that holds the file.
    const blameAt = useMemo(
        () => mark ? { root: mark.root, path: mark.path } : repoOf(help.repos, path),
        [mark?.root, mark?.path, help.repos, path]); // eslint-disable-line react-hooks/exhaustive-deps

    const agentAdded = useMemo(
        () => agentDiff && !agentDiff.binary ? new Set(changedLineMarks(agentDiff.before ?? "", agentDiff.after).keys()) : undefined,
        [agentDiff]);

    const blame = useFileBlame({
        at: blameAt,
        on: help.blame && mode === "file",
        agentAdded,
        again: fileRound,
        onOpenCommit: (root, hash) => help.onOpen({ kind: "changes", root, list: "commit", commit: hash }, true)
    });

    // A click on a change mark: that change, in a small box under its line.
    const onMarkClick = ask && changes.length
        ? (line: number) => {

            const index = changeAtLine(changes, line);

            if (index !== undefined)
                setPeekAt(now => now === index ? undefined : index);
        }
        : undefined;

    const peek = peekChange && peekLines && ask && mark && git.diff
        ? {
            line: peekLine(peekChange),
            node: (
                <ChangePeek
                    title={`Change ${peekChange.index + 1} of ${changes.length}`}
                    note={peekNote(peekChange)}
                    {...(peekChange.index > 0 ? { onPrevious: () => setPeekAt(peekChange.index - 1) } : {})}
                    {...(peekChange.index < changes.length - 1 ? { onNext: () => setPeekAt(peekChange.index + 1) } : {})}
                    actions={peekActions(gitBlockActions(ask, git.diff, false, blockHow), peekChange)}
                    onOpenInTab={() => help.onOpen({ kind: "git", root: mark.root, ask }, false)}
                    onClose={() => setPeekAt(undefined)}>
                    <CodeDiff sections={peekLines} beforeText={git.diff.before} afterText={git.diff.after} path={path} layout="inline" />
                </ChangePeek>
            )
        }
        : undefined;

    const docAway = mode !== "doc" || Boolean(question);

    /** The view switch: an icon per view the file has. The File view is always there; a conflict has no git diff here. */
    const views: { value: FileMode; text: string; icon: IconName; iconClassName?: string; title: string }[] = [
        { value: "file", text: "File", icon: "file", title: "The file" },
        ...(mark && mark.side !== "conflict" ? [{ value: "git" as const, text: "Git diff", icon: "diff" as const, iconClassName: "ee-editor-view__tone-git", title: "Git diff: what git sees changed in this file" }] : []),
        ...(agent ? [{ value: "agent" as const, text: "AI diff", icon: "ai-changes" as const, iconClassName: "ee-editor-view__tone-ai", title: "AI diff: the file before the agent's first change in this chat, and now" }] : []),
        ...(markdown ? [{ value: "doc" as const, text: "Doc", icon: "eye" as const, title: "Doc: the Markdown rendered, with its outline and editing - a spec's document shows with the spec's own view" }] : [])
    ];

    return (
        <EditorView
            head={(
                <>
                    {mode === "doc" ? <span ref={setHeadOutline} className="eesha-doc-head" /> : null}
                    <PathLine path={path} folders={help.folders} />
                    {mark ? <ChangeLetter letter={mark.letter} title={markText(mark)} /> : null}
                    {agent ? <AgentMark title={asked ? `Changed by the agent. First when you asked: ${asked}` : "Changed by the agent in this session"} /> : null}
                    <EditorGap />
                    {mode === "file" && conflicts ? <span>{conflicts.count === 1 ? "1 conflict" : `${conflicts.count} conflicts`}</span> : null}
                    {/* One group, so a narrow bar never puts Edit and the switch on two lines. */}
                    <span className="eesha-doc-head">
                        {mode === "doc" ? <span ref={setHeadEdit} className="eesha-doc-head" /> : null}
                        {views.length > 1 ? <SegmentSwitch<FileMode> label="Show" value={mode} options={views} onChange={setMode} /> : null}
                    </span>
                    {mode === "file"
                        ? (
                            <>
                                {blameAt
                                    ? (
                                        <EditorIconButton
                                            icon="blame"
                                            pressed={help.blame}
                                            label={help.blame ? "Who changed each line: on" : "Show who changed each line"}
                                            onClick={() => help.onBlame(!help.blame)} />
                                    )
                                    : null}
                                <EditorIconButton icon="search" label="Find in file (Ctrl+F)" onClick={() => setFindRequest(value => value + 1)} />
                            </>
                        )
                        : mode === "doc"
                            ? null
                            : (
                                <>
                                    <DiffNav
                                        count={changeCount}
                                        focused={nav.focus?.index}
                                        onStep={nav.step}
                                        spaces={spaces}
                                        ignoreSpace={help.ignoreSpace}
                                        onIgnoreSpace={help.onIgnoreSpace} />
                                    <LayoutSwitch layout={help.layout} onLayout={help.onLayout} />
                                </>
                            )}
                    <EditorIconButton icon="copy" label="Copy path" onClick={() => copy(path)} />
                    <EditorIconButton icon="ai-add" tone="ai" label="Add this file to the message" onClick={() => help.onAddFile(path)} />
                </>
            )}>

            {question}

            {mode === "file" && !question
                ? (
                    <div ref={fileBox} className="eesha-file-box">
                    <EditorFile
                        key={fileRound}
                        path={path}
                        fetchContent={fetchFile}
                        colors
                        lineMarks={lineMarks}
                        deletedAfter={deleted}
                        onMarkClick={onMarkClick}
                        peek={peek}
                        blame={blame}
                        lens={lens}
                        find
                        findRequest={findRequest}
                        status
                        wrap={wrap}
                        onWrap={setWrap}
                        onAddSelection={picked => help.onAddLines(path, picked)}
                        addSelectionLabel={(start, end) => start === end ? `Add line ${start} to context` : `Add lines ${start}–${end} to context`} />
                    </div>
                )
                : null}

            {/* Hidden, not removed, while another view shows: unsaved edits stay, and so do the plan's Start and Stop buttons in the session. */}
            {markdown
                ? (
                    <div className={"eesha-doc-box" + (docAway ? " eesha-doc-box--away" : "")}>
                        <DocView path={path} help={help} head={docHead} away={docAway} known={spec} />
                    </div>
                )
                : null}

            {mode === "git" && ask
                ? (
                    <EditorDiff
                        diff={gitDiffText}
                        problem={git.problem}
                        path={path}
                        layout={help.layout}
                        beforeLabel={gitLabels(ask)[0]}
                        afterLabel={gitLabels(ask)[1]}
                        newText="A new file - git does not have it yet."
                        noChangeText="No change in the text."
                        blockActions={gitBlockActions(ask, git.diff, help.ignoreSpace, blockHow)}
                        focusChange={nav.focus}
                        onFocusChange={nav.pick} />
                )
                : null}

            {mode === "agent"
                ? (
                    <EditorDiff
                        diff={agentDiffText}
                        path={path}
                        layout={help.layout}
                        beforeLabel="Before the agent's turns"
                        afterLabel="Now"
                        newText="A new file - the agent made it."
                        noChangeText="No change - the file is as it was before the agent's turns."
                        blockActions={agentBlockActions(
                            agentDiff,
                            help.running ? "The agent is working: its changes can be reverted when it stops." : undefined,
                            help.confirm,
                            (picked, stamp) => { if (agent) help.undoAgentPart(agent, picked, help.ignoreSpace, stamp); })}
                        focusChange={nav.focus}
                        onFocusChange={nav.pick} />
                )
                : null}
        </EditorView>
    );
}
