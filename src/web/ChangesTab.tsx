import React, { useEffect, useMemo, useRef, useState } from "react";

import DocDiffView from "../sdd/view/DocDiffView";
import { codeDiffChanges, DiffCounts, type EditorDiffText, EditorGap, EditorIconButton, EditorNote, EditorView, MultiFileDiff, type MultiFileDiffAction, type MultiFileDiffFile } from "../view/ui";
import { diffLineCounts, editorDiffText } from "../view/diff/editorDiff";
import { spaceOnlyLines } from "../view/diff/lineDiff";
import { isMarkdownPath } from "../view/text/specWords";
import { API, type GitAction, type GitCommitDetails, type GitDiff, type GitDiffAsk, type GitStatus } from "../server/protocol";
import { bridge } from "./bridge";
import { ChangeArrows, gitBlockActions, LayoutSwitch, SpaceSwitch, useGitRun } from "./diffParts";
import { changeCountText, changesFiles, changesHeadText, commitFiles, type ListedFile, listedName, spaceOnlyText, stepChange } from "./diffTabs";
import type { TabHelp } from "./EditorArea";
import type { TabWhat } from "./editorTabs";
import { pathKey } from "./fileMarks";
import { discardQuestion, fullPath } from "./gitView";

/*
 * The All changes tab: every file of a repository's Changes or Staged
 * Changes, or every file of one commit, in one tab that scrolls. Each file
 * is a fold with its own diff, read when it opens and again when the
 * repository changes (a commit's never change). Its head has Open file,
 * and Discard and Stage (or Unstage) for the lists; its diff has the same
 * block buttons as a diff tab. A Markdown file can show as the rendered
 * page. The tab's head counts the files and lines, moves through the
 * changes of every open file, and opens or closes them all.
 */

type ChangesWhat = Extract<TabWhat, { kind: "changes" }>;

/** A file's diff as read, or why it could not be. */
interface DiffRead {

    diff?: GitDiff;

    problem?: string;
}

/** A change in one of the open files: the arrows go through these, file by file. */
interface FileFocus {

    key: string;

    index: number;

    at: number;
}

/** Past this many files they all start closed; up to it they all start open. */
const OPEN_AT_FIRST = 10;

export default function ChangesTab({ what, help }: { what: ChangesWhat; help: TabHelp }) {

    const { root, list } = what;

    const [commit, setCommit] = useState<{ files: ListedFile[]; subject: string } | { problem: string } | undefined>();
    const [opened, setOpened] = useState<Record<string, boolean>>({});
    const [reads, setReads] = useState<Record<string, DiffRead>>({});
    const [views, setViews] = useState<Record<string, "text" | "rendered">>({});
    const [focus, setFocus] = useState<FileFocus | undefined>();

    /** A new round reads every open file's diff again. */
    const [round, setRound] = useState(0);

    // A commit: its files and first line, read once.
    useEffect(() => {

        if (list !== "commit" || !what.commit)
            return;

        let live = true;

        bridge.request<Partial<GitCommitDetails>>(API.gitCommitFiles, bridge.viewBody({ root, hash: what.commit }))
            .then(answer => {

                if (live)
                    setCommit(answer.files
                        ? { files: commitFiles(answer.files), subject: (answer.message ?? "").split(/\r?\n/)[0] }
                        : { problem: answer.problem ?? "Could not read the commit." });
            })
            .catch(() => { if (live) setCommit({ problem: "Could not reach the server." }); });

        return () => { live = false; };

    }, [root, list, what.commit]);

    // The lists: read again when the repository changes, or the server is back.
    useEffect(() => bridge.onPage(message => {

        if (list === "commit")
            return;

        if ((message.type === "eesha.gitChanged" && message.root === root) || message.type === "eesha.hello")
            setRound(value => value + 1);

    }), [root, list]);

    // The lists' files: the repository read again each round, so they are
    // right with the Git and Files views closed too. Until then, the
    // repositories as the page last read them.
    const [status, setStatus] = useState<GitStatus | undefined>();

    useEffect(() => {

        if (list === "commit")
            return;

        let live = true;

        bridge.request<{ repos?: GitStatus[] }>(API.gitStatus, bridge.viewBody())
            .then(answer => {

                const found = answer.repos?.find(one => pathKey(one.root) === pathKey(root));

                if (live && found)
                    setStatus(found);
            })
            .catch(() => undefined);

        return () => { live = false; };

    }, [root, list, round]);

    const repo = list === "commit" ? undefined : status ?? help.repos.find(one => pathKey(one.root) === pathKey(root));

    const listed = useMemo<ListedFile[] | undefined>(() => {

        if (list === "commit")
            return commit && "files" in commit ? commit.files : undefined;

        return repo ? changesFiles(repo, list) : undefined;

    }, [list, commit, repo]);

    // All open at first for a few files, all closed for many - decided once, when the files are first known.
    const openAtFirst = useRef<boolean | undefined>(undefined);

    if (listed && openAtFirst.current === undefined)
        openAtFirst.current = listed.length <= OPEN_AT_FIRST;

    const isOpen = (key: string) => opened[key] ?? openAtFirst.current ?? true;

    const askOf = (file: ListedFile): GitDiffAsk => ({
        side: list,
        path: file.path,
        ...(file.from ? { from: file.from } : {}),
        ...(list === "commit" && what.commit ? { commit: what.commit } : {})
    });

    /** The round each file's diff was last asked in, and the newest ask of each - an older answer that comes later is dropped. */
    const asked = useRef(new Map<string, { round: number; id: number }>());
    const lastId = useRef(0);

    // Each open file's diff, read when it opens and again each round.
    useEffect(() => {

        for (const file of listed ?? []) {

            const key = file.path;

            if (!isOpen(key) || asked.current.get(key)?.round === round)
                continue;

            const id = ++lastId.current;

            asked.current.set(key, { round, id });

            const answer = (read: DiffRead) => {

                if (asked.current.get(key)?.id === id)
                    setReads(now => ({ ...now, [key]: read }));
            };

            bridge.request<Partial<GitDiff>>(API.gitDiff, bridge.viewBody({ root, ask: askOf(file) }))
                .then(read => answer(read.problem ? { problem: read.problem } : { diff: read as GitDiff }))
                .catch(() => answer({ problem: "Could not reach the server." }));
        }

        // `askOf` and `isOpen` read only what is listed here.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [listed, opened, round, root]);

    // After a step: the files and their diffs are read again.
    const gitRun = useGitRun(root, help.running, help.gitAction, () => setRound(value => value + 1));
    const act = (action: GitAction) => void gitRun.run(action);
    const off = gitRun.off ? { disabled: true, title: gitRun.off } : {};

    // What each diff draws, worked out once per diff read.
    const texts = useRef(new WeakMap<GitDiff, { ignoreSpace: boolean; text: EditorDiffText; changes: number; spaces: number }>());
    const counts = useRef(new WeakMap<GitDiff, { added: number; removed: number }>());

    const drawn = (diff: GitDiff) => {

        let one = texts.current.get(diff);

        if (!one || one.ignoreSpace !== help.ignoreSpace) {

            const text = editorDiffText(diff, { ignoreSpace: help.ignoreSpace });

            one = {
                ignoreSpace: help.ignoreSpace,
                text,
                changes: diff.binary || diff.tooLarge ? 0 : codeDiffChanges(text.sections).length,
                spaces: help.ignoreSpace && !diff.binary && !diff.tooLarge ? spaceOnlyLines(diff.before ?? "", diff.after) : 0
            };

            texts.current.set(diff, one);
        }

        return one;
    };

    const countsOf = (diff: GitDiff) => {

        let one = counts.current.get(diff);

        if (!one) {

            one = diffLineCounts(diff.before, diff.after);
            counts.current.set(diff, one);
        }

        return one;
    };

    const agentKeys = useMemo(() => new Set(help.agentFiles.map(one => pathKey(one.path))), [help.agentFiles]);

    const headActions = (file: ListedFile): MultiFileDiffAction[] => [
        ...(file.letter !== "D"
            ? [{ id: "open", label: "Open file", icon: "open-file" as const, onSelect: () => help.onOpen({ kind: "file", path: fullPath(root, file.path) }, true) }]
            : []),
        ...(list === "changes"
            ? [
                {
                    id: "discard", label: "Discard changes", icon: "undo" as const, ...off,
                    onSelect: () => help.confirm(discardQuestion([{ file: { path: file.path }, letter: file.letter }]), "Discard", () => act({ kind: "discard", paths: [file.path] }))
                },
                { id: "stage", label: "Stage changes", icon: "add" as const, ...off, onSelect: () => act({ kind: "stage", paths: [file.path] }) }
            ]
            : list === "staged"
                ? [{ id: "unstage", label: "Unstage changes", icon: "remove" as const, ...off, onSelect: () => act({ kind: "unstage", paths: [file.path] }) }]
                : [])
    ];

    let spaces = 0;
    const totals = { added: 0, removed: 0, known: false };

    /** The changes the arrows go through: each open file's, in order. */
    const changes: { key: string; index: number }[] = [];

    const files: MultiFileDiffFile[] = (listed ?? []).map(file => {

        const key = file.path;
        const read = reads[key];
        const diff = read?.diff;
        const text = diff && !diff.binary && !diff.tooLarge ? diff : undefined;
        const shown = diff ? drawn(diff) : undefined;
        const count = text ? countsOf(text) : file.added !== undefined ? { added: file.added, removed: file.removed ?? 0 } : undefined;
        const open = isOpen(key);
        const markdown = text !== undefined && isMarkdownPath(file.path);
        const view = markdown ? views[key] ?? "text" : "text";

        if (count) {

            totals.added += count.added;
            totals.removed += count.removed;
            totals.known = true;
        }

        if (open && shown) {

            spaces += shown.spaces;

            if (view === "text")
                for (let index = 0; index < shown.changes; index++)
                    changes.push({ key, index });
        }

        const blockActions = gitBlockActions(askOf(file), diff, help.ignoreSpace, { off: gitRun.off, run: act, confirm: help.confirm });

        return {
            key,
            ...listedName(file),
            path: file.path,
            letter: file.letter,
            byAgent: agentKeys.has(pathKey(fullPath(root, file.path))),
            ...(count ? count : {}),
            open,
            ...(shown ? { diff: shown.text } : {}),
            ...(read?.problem ? { problem: read.problem } : {}),
            actions: headActions(file),
            ...(blockActions ? { blockActions } : {}),
            ...(markdown
                ? {
                    view,
                    onView: (next: "text" | "rendered") => setViews(now => ({ ...now, [key]: next })),
                    ...(view === "rendered" ? { rendered: <DocDiffView baseline={text.before ?? ""} current={text.after} /> } : {})
                }
                : {})
        };
    });

    const at = focus ? changes.findIndex(one => one.key === focus.key && one.index === focus.index) : -1;
    const focused = at >= 0 ? at : undefined;

    const step = (by: 1 | -1) => {

        const next = stepChange(focused, changes.length, by);

        if (next !== undefined)
            setFocus({ ...changes[next], at: Date.now() });
    };

    const anyOpen = files.some(file => file.open);
    const problem = commit && "problem" in commit ? commit.problem : undefined;
    const subject = commit && "subject" in commit ? commit.subject : undefined;

    return (
        <EditorView
            head={(
                <>
                    <span>{changesHeadText(list, what.commit, subject)}</span>
                    {listed ? <span>{listed.length === 1 ? "1 file" : `${listed.length} files`}</span> : null}
                    {totals.known ? <DiffCounts added={totals.added} removed={totals.removed} /> : null}
                    <EditorGap />
                    {help.ignoreSpace && spaces ? <span>{spaceOnlyText(spaces)}</span> : null}
                    {changes.length
                        ? (
                            // The words before the arrows, so the arrows do not move when the words change length.
                            <>
                                <span>{changeCountText(focused, changes.length)}</span>
                                <ChangeArrows count={changes.length} onStep={step} />
                            </>
                        )
                        : null}
                    {files.length
                        ? (
                            <EditorIconButton
                                icon={anyOpen ? "collapse" : "expand"}
                                label={anyOpen ? "Collapse all files" : "Expand all files"}
                                onClick={() => setOpened(Object.fromEntries(files.map(file => [file.key, !anyOpen])))} />
                        )
                        : null}
                    <SpaceSwitch on={help.ignoreSpace} onChange={help.onIgnoreSpace} />
                    <LayoutSwitch layout={help.layout} onLayout={help.onLayout} />
                </>
            )}>

            {problem ? <div className="eesha-editor-notes"><EditorNote>{problem}</EditorNote></div> : null}

            {!listed && !problem ? <div className="eesha-editor-notes"><EditorNote>Reading...</EditorNote></div> : null}

            {listed
                ? (
                    <div className="eesha-editor-fill">
                        <MultiFileDiff
                            className="eesha-editor-fill__part"
                            files={files}
                            layout={help.layout}
                            onToggle={(key, open) => setOpened(now => ({ ...now, [key]: open }))}
                            {...(focus ? { focus } : {})}
                            onFocus={(key, index) => setFocus(now => ({ key, index, at: now?.at ?? 0 }))}
                            emptyText={list === "commit" ? "This commit changed no file." : list === "staged" ? "No staged changes." : "No changes."} />
                    </div>
                )
                : null}
        </EditorView>
    );
}
