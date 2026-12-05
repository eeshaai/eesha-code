import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AgentFile } from "../view/chat/pendingChanges";
import {
    AgentMark, AskedNote, Button, ChangeLetter, ChangePeek, CodeDiff, DiffCounts, EditorAction, EditorDiff, EditorFile, EditorGap, EditorIconButton, EditorNote, EditorPath, EditorTabs, EditorView,
    type FileLens, type FileSelection, type IconName, MergeEditor, type MergePick, SegmentSwitch, UiIcon
} from "../view/ui";
import { diffLineCounts, useDiffCounts, useEditorDiffText } from "../view/diff/editorDiff";
import { parseConflicts } from "../view/diff/conflicts";
import { changedLineMarks, deletedAfter, diffLines } from "../view/diff/lineDiff";
import { diffStamp, type PickedLines } from "../view/diff/partApply";
import MarkdownPreview from "../view/MarkdownPreview";
import { isMarkdownPath, isSpecPath } from "../view/text/specWords";
import { API, GitAction, GitDiff, GitDiffAsk, type GitStatus, type PromptRequest } from "../server/protocol";
import { bridge } from "./bridge";
import ChangesTab from "./ChangesTab";
import { PromptDialog } from "./Dialogs";
import {
    agentBlockActions, ChangeArrows, DiffNav, gitBlockActions, LayoutSwitch, peekActions, useChangeCount, useChangeFocus, useGitRun, useSpaceOnly
} from "./diffParts";
import { changeAtLine, conflictLines, conflictsLeftText, fileChanges, mergeNotes, mergeParts, peekLine, peekNote, peekSections, repoOf, stepChange } from "./diffTabs";
import type { EditorTab, TabsState, TabWhat, TurnDiff } from "./editorTabs";
import { useFileBlame } from "./fileBlame";
// Part of page.js, not loaded later: a part loaded later brings its styles
// in a file of its own, which the page does not load.
import SddEditor from "./SddEditor";
import { type GitMark, pathKey, pathParts } from "./fileMarks";
import { fullPath } from "./gitView";
import { useWordWrap } from "./wordWrap";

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

export type DiffLayout = "inline" | "split";

/** What the tabs need from the page around them. */
export interface EditorHelp {

    /** The chat's folders - a file's path line starts at the one it is in. */
    folders: readonly string[];

    /** Git's letter for each changed file, by `pathKey` of its full path. */
    marks: ReadonlyMap<string, GitMark>;

    /** The files this chat's turns changed. */
    agentFiles: readonly AgentFile[];

    /** What was asked for each turn, by `<root>|<after snapshot>`. */
    turnMessages: Readonly<Record<string, string>>;

    layout: DiffLayout;

    onLayout(layout: DiffLayout): void;

    /** Diffs hide lines that differ only in spaces at their start or end. One setting for every diff tab. */
    ignoreSpace: boolean;

    onIgnoreSpace(on: boolean): void;

    /** File tabs say who last changed the cursor line. One setting for every file tab. */
    blame: boolean;

    onBlame(on: boolean): void;

    /** The repositories as last read - the All changes tab lists their files, and blame finds a file's repository. */
    repos: readonly GitStatus[];

    /** Runs one git action in a repository. A failure is said in a toast. True when it worked. */
    gitAction(root: string, action: GitAction): Promise<boolean>;

    /** Puts some lines of one of the agent's files back as they were before its turns. `stamp`: of the AI diff the tab drew. */
    undoAgentPart(file: AgentFile, picked: PickedLines, ignoreSpace: boolean, stamp: string): void;

    /** Opens a tab: a file, a git diff, an All changes tab or the merge editor. `keep`: an ordinary tab, not the preview tab. */
    onOpen(what: Extract<TabWhat, { kind: "file" | "git" | "changes" | "merge" }>, keep: boolean): void;

    /** "AI changes" in a file tab: the file before the agent's turns and now, by `pathKey`, once asked. */
    agentDiffs: Readonly<Record<string, TurnDiff>>;

    askAgentDiff(file: AgentFile): void;

    onAddFile(path: string): void;

    onAddLines(path: string, picked: FileSelection): void;

    /** A turn's diff: the other comparison, in place of this tab. */
    onCompare(tab: EditorTab, diff: TurnDiff): void;

    onGoToSession(): void;

    /** A question waits for you in the chat beside this spec, and that chat is the spec's. */
    chatWaits(what: { spec: string; folder?: string }): boolean;

    /** The phase a spec tab shows when it comes to the front. Nothing: the spec's own first phase. */
    specPhase(what: Extract<TabWhat, { kind: "spec" }>): string | undefined;
}

/** What a tab needs besides the page's help: whether the agent works, and a question before a step that loses work. */
export interface TabHelp extends EditorHelp {

    /** The agent is working: every button that changes files is off. */
    running: boolean;

    /** Asks first; `run` runs on yes. */
    confirm(text: string, action: string, run: () => void): void;
}

async function readFile(file: string): Promise<string> {

    const answer = await bridge.request<{ text?: string }>(API.file, bridge.viewBody({ path: file }));

    if (answer.text === undefined)
        throw new Error(answer.problem ?? "Could not read the file.");

    return answer.text;
}

const copy = (text: string) => void navigator.clipboard?.writeText(text);

/**
 * A git diff, read when it shows and again whenever its repository
 * changes. A commit's diff never changes. Nothing: no ask. `read` reads it
 * again now - after a step of this tab changed it.
 */
function useGitDiff(root: string | undefined, ask: GitDiffAsk | undefined): { diff?: GitDiff; problem?: string; read(): Promise<void> } {

    const [diff, setDiff] = useState<GitDiff | undefined>();
    const [problem, setProblem] = useState<string | undefined>();

    const read = useCallback(async () => {

        if (!root || !ask)
            return;

        try {

            const answer = await bridge.request<Partial<GitDiff>>(API.gitDiff, bridge.viewBody({ root, ask }));

            if (answer.problem) {

                setProblem(answer.problem);
                setDiff(undefined);

            } else {

                setProblem(undefined);
                setDiff(answer as GitDiff);
            }

        } catch {

            setProblem("Could not reach the server.");
        }

        // The ask is the same while its parts are the same.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [root, ask?.side, ask?.path, ask?.from, ask?.commit]);

    useEffect(() => {

        setDiff(undefined);
        setProblem(undefined);
        void read();

    }, [read]);

    useEffect(() => bridge.onPage(message => {

        if (!ask || ask.side === "commit")
            return;

        // The server says which repository changed. It is only told while
        // the git panel or the file tree watches.
        if (message.type === "eesha.gitChanged" && message.root === root)
            void read();

        if (message.type === "eesha.hello")
            void read();

    }), [ask, root, read]);

    return { diff, problem, read };
}

/** The path, cut into its folders: eesha-code › src › web › App.tsx. */
function PathLine({ path, folders }: { path: string; folders: readonly string[] }) {

    return <EditorPath parts={pathParts(path, folders)} title={path} />;
}

/** What each side of a git diff is. */
function gitLabels(ask: GitDiffAsk): [string, string] {

    switch (ask.side) {

        case "changes":
            return ["Staged (or the last commit)", "On disk"];

        case "staged":
            return ["Last commit", "Staged"];

        case "commit":
            return ["Before the commit", "The commit"];

        default:
            return ["Before", "After"];
    }
}

/** What git says about a file, in a few words. */
function markText(mark: GitMark): string {

    switch (mark.letter) {

        case "!": return "Conflict in git";
        case "U": return "New file, not in git yet";
        case "A": return "Added in git";
        case "D": return "Deleted in git";
        case "R": return "Renamed in git";
        default: return "Changed in git";
    }
}

type FileMode = "file" | "preview" | "git" | "agent";

/**
 * A Markdown file, rendered. Read when it shows, and again on Reload -
 * the same way the File view reads it.
 */
function PreviewBody({ path, specMode, reload }: { path: string; specMode: boolean; reload: number }) {

    const [text, setText] = useState<string | undefined>();
    const [problem, setProblem] = useState<string | undefined>();

    useEffect(() => {

        let live = true;

        readFile(path).then(
            read => { if (live) { setText(read); setProblem(undefined); } },
            (error: Error) => { if (live) setProblem(error.message); });

        return () => { live = false; };

    }, [path, reload]);

    if (problem)
        return <p className="eesha-md-preview-problem" role="alert">{problem}</p>;

    if (text === undefined)
        return <p className="eesha-md-preview-problem">Reading the file…</p>;

    return (
        <div className="eesha-md-preview-scroll">
            <MarkdownPreview text={text} specMode={specMode} />
        </div>
    );
}

/** A file tab: the path line, the switch, and the file - or its git change, or what the agent changed. */
function FileTab({ path, help }: { path: string; help: TabHelp }) {

    const key = pathKey(path);
    const mark = help.marks.get(key);
    const agent = help.agentFiles.find(one => pathKey(one.path) === key);

    const [mode, setMode] = useState<FileMode>("file");
    const [findRequest, setFindRequest] = useState(0);
    const [wrap, setWrap] = useWordWrap();

    // Preview: a Markdown file only. Spec mode starts on for a file in a
    // `spec` or `specs` folder, and the switch can turn it off.
    const markdown = isMarkdownPath(path);
    const specFolder = isSpecPath(path);
    const [specMode, setSpecMode] = useState(specFolder);
    const [reload, setReload] = useState(0);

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

    const fetchFile = useCallback(async (file: string) => {

        const text = await readFile(file);

        setFileText(text);

        return text;
    }, []);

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

        if ((mode === "git" && !mark) || (mode === "agent" && !agent) || (mode === "preview" && !markdown))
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

    /** The view switch: an icon per view the file has. The File view is always there; a conflict has no git diff here. */
    const views: { value: FileMode; text: string; icon: IconName; iconClassName?: string; title: string }[] = [
        { value: "file", text: "File", icon: "file", title: "The file" },
        ...(mark && mark.side !== "conflict" ? [{ value: "git" as const, text: "Git diff", icon: "diff" as const, iconClassName: "ee-editor-view__tone-git", title: "Git diff: what git sees changed in this file" }] : []),
        ...(agent ? [{ value: "agent" as const, text: "AI diff", icon: "ai-changes" as const, iconClassName: "ee-editor-view__tone-ai", title: "AI diff: the file before the agent's first change in this chat, and now" }] : []),
        ...(markdown ? [{ value: "preview" as const, text: "Preview", icon: "eye" as const, title: "Preview: the Markdown rendered" }] : [])
    ];

    return (
        <EditorView
            head={(
                <>
                    <PathLine path={path} folders={help.folders} />
                    {mark ? <ChangeLetter letter={mark.letter} title={markText(mark)} /> : null}
                    {agent ? <AgentMark title={asked ? `Changed by the agent. First when you asked: ${asked}` : "Changed by the agent in this session"} /> : null}
                    <EditorGap />
                    {mode === "file" && conflicts ? <span>{conflicts.count === 1 ? "1 conflict" : `${conflicts.count} conflicts`}</span> : null}
                    {views.length > 1 ? <SegmentSwitch<FileMode> label="Show" value={mode} options={views} onChange={setMode} /> : null}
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
                        : mode === "preview"
                            ? (
                                <>
                                    {specFolder
                                        ? (
                                            <EditorIconButton
                                                icon="text-color"
                                                label={specMode ? "Spec colours are on: the EARS words (WHEN, IF, SHALL...) and MUST are coloured. Click for plain text" : "Spec colours: colour the EARS words (WHEN, IF, SHALL...) and MUST, as the SDD Doc tab does"}
                                                pressed={specMode}
                                                onClick={() => setSpecMode(on => !on)} />
                                        )
                                        : null}
                                    <EditorIconButton icon="refresh" label="Read the file again" onClick={() => setReload(value => value + 1)} />
                                </>
                            )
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

            {mode === "file"
                ? (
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
                )
                : null}

            {mode === "preview"
                ? <PreviewBody path={path} specMode={specMode} reload={reload} />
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

/**
 * A git diff tab: letter, path, counts, the change arrows, the space-only
 * switch, layout and Open file - and Stage block, Revert block or Unstage
 * block on each change of a Changes or Staged diff.
 */
function GitTab({ root, ask, help }: { root: string; ask: GitDiffAsk; help: TabHelp }) {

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

/** What one turn did to a file, or the file before the turn against now - with what was asked. */
function TurnTab({ tab, diff, help }: { tab: EditorTab; diff: TurnDiff; help: TabHelp }) {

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

/** One whole text of a chat's tool call, read from the file kept beside the chat. `arg`: of its input, only that argument. */
async function readToolText(what: ToolWhat, part: "input" | "output", arg?: string): Promise<string> {

    const answer = await bridge.request<{ text?: string; problem?: string }>(API.toolText, {
        view: bridge.view,
        chatId: what.chatId,
        callId: what.callId,
        part,
        ...(arg !== undefined ? { arg } : {})
    });

    if (answer.text === undefined)
        throw new Error(answer.problem ?? "Could not read the text.");

    return answer.text;
}

type ToolWhat = Extract<TabWhat, { kind: "tool" }>;

/**
 * A tool call's whole text: what it returned or one argument it was
 * given, with Find and line numbers - or an edit's old text against its
 * new one, as a diff. The chat's row shows only the first and last lines.
 */
function ToolTab({ tab, what, help }: { tab: EditorTab; what: ToolWhat; help: TabHelp }) {

    const [findRequest, setFindRequest] = useState(0);
    const ask = what.ask;

    // An edit's two texts, read once when the tab shows.
    const [sides, setSides] = useState<{ before: string; after: string }>();
    const [problem, setProblem] = useState<string>();

    useEffect(() => {

        if (ask.part !== "diff")
            return;

        let live = true;

        Promise.all([readToolText(what, "input", ask.before), readToolText(what, "input", ask.after)]).then(
            ([before, after]) => { if (live) setSides({ before, after }); },
            (error: Error) => { if (live) setProblem(error.message); });

        return () => { live = false; };

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab.id]);

    const diffText = useEditorDiffText(sides, { ignoreSpace: help.ignoreSpace });
    const counts = useDiffCounts(sides);
    const changeCount = useChangeCount(diffText);
    const nav = useChangeFocus(changeCount);
    const spaces = useSpaceOnly(sides, help.ignoreSpace);
    const fetchText = useCallback(() => readToolText(what, ask.part === "input" ? "input" : "output", ask.part === "input" ? ask.arg : undefined), [tab.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const shows = ask.part === "output" ? "Output" : ask.part === "input" ? ask.arg : "Old text against new text";

    return (
        <EditorView
            head={(
                <>
                    <EditorPath parts={[what.subject, shows]} title={tab.tip} />
                    {counts ? <DiffCounts added={counts.added} removed={counts.removed} /> : null}
                    <EditorGap />
                    {ask.part === "diff"
                        ? (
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
                        )
                        : <EditorIconButton icon="search" label="Find (Ctrl+F)" onClick={() => setFindRequest(value => value + 1)} />}
                </>
            )}>
            {ask.part === "diff"
                ? (
                    <EditorDiff
                        diff={diffText}
                        problem={problem}
                        path={what.subject}
                        layout={help.layout}
                        beforeLabel="Old text"
                        afterLabel="New text"
                        newText="No old text - all of it is new."
                        noChangeText="The old and new text are the same."
                        focusChange={nav.focus}
                        onFocusChange={nav.pick} />
                )
                : (
                    <EditorFile
                        // One path per tab, so another tab's text is read
                        // again. ".txt": the status line says plain text.
                        path={`${tab.id}.txt`}
                        fetchContent={fetchText}
                        find
                        findRequest={findRequest}
                        status />
                )}
        </EditorView>
    );
}

type MergeWhat = Extract<TabWhat, { kind: "merge" }>;

/**
 * A file with conflicts in the merge editor: Incoming and Current side by
 * side, the Result under them. A tick picks a side of each conflict.
 * Complete merge writes the result and stages the file, once every
 * conflict has a pick. The file is read from disk, and again when its
 * repository changes; a new text starts the picks over.
 */
function MergeTab({ what, help }: { what: MergeWhat; help: TabHelp }) {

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

function TabBody({ tab, help }: { tab: EditorTab; help: TabHelp }) {

    const what = tab.what;

    if (what.kind === "tool")
        return <ToolTab tab={tab} what={what} help={help} />;

    if (what.kind === "file")
        return <FileTab path={what.path} help={help} />;

    if (what.kind === "git")
        return <GitTab root={what.root} ask={what.ask} help={help} />;

    if (what.kind === "changes")
        return <ChangesTab what={what} help={help} />;

    if (what.kind === "merge")
        return <MergeTab what={what} help={help} />;

    // A spec: its phases, documents and Next. Drawn again each time it comes to the front.
    if (what.kind === "spec")
        return <SddEditor spec={{ workspace: what.workspace, spec: what.spec, ...(what.folder ? { folder: what.folder } : {}) }} phase={help.specPhase(what)} chatWaits={help.chatWaits(what)} onGoToChat={help.onGoToSession} />;

    return <TurnTab tab={tab} diff={what.diff} help={help} />;
}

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
