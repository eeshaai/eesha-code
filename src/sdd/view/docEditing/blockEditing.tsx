import React, { useEffect, useMemo, useRef } from "react";
import { Components } from "react-markdown";
import { CommentBox } from "../../../view/ui";
import { chainAt, outlineOf, sectionAt } from "../outline";
import { useScrolledLine } from "../scrolledLine";
import { AnchoredNote, anchorFor } from "../../../view/templates/reviewNotes";
import { anchorId } from "../specRefs";
import { FLASH, keepHereInView, noteId } from "../runViewHelpers";
import type { useDocEditing } from "../docEditing";

/** Editing the document and the prompt: blocks, saving, the prompt's outline, the pin and the notes. */
export function useBlockEditing(p: { ctx: Parameters<typeof useDocEditing>[0] }) {

    const { ctx } = p;

    const {
        specStages, documents, saveDocument, startTasks, runCommand, runningCommands, stopCommand, runWorkflow, workflows,
        queuedTasks, openFile, notes, saveNotes, docStage, artifact, promptPath, shownTab,
        setEditing, closing, setClosing, editorRef, blockRef, typeScale, pinned, setPinned,
        blockEdit, setBlockEdit, outlineOpen, noteEdit, setNoteEdit, setComposing, dropDraft, full,
        setFull, marks, setDrafts, draft, dirty, promptEditing, setPromptEditing, promptClosing,
        setPromptClosing, promptEditorRef, promptBodyRef, promptDraft, promptDirty, offset,
        previewsByArtifact, knownByArtifact, lineAnchors, fileLines, readingRef, inlinePlan,
        followCitation, flashing, setLaunched, chatFor, openChat, isWorking, blockedWork,
        inlineRowAt, unitById, toggleTask, handed, startUnit, outOfOrder
    } = ctx;

    /** The phase whose document is on screen - the half of an anchor id that says which document it belongs to. */
    const anchorScope = docStage?.name ?? "";

    /**
     * What every rendered block carries.
     *
     * `data-line` and `data-end` are the file's own numbering, offset
     * past the frontmatter. They are the whole reading surface: the
     * gutter measures them, hover and the pin select on them, a
     * double-click splices the source lines they name, the change bars
     * test them, and a note anchors to the text on them.
     *
     * The anchor id is kept, so a followed cross-reference lands on
     * the right block.
     */
    const blockProps = (node: { position?: { start: { line: number }; end: { line: number } } } | undefined) => {

        if (!node?.position)
            return {};

        const line = node.position.start.line;
        const anchor = lineAnchors.get(line);
        const file = line + offset;
        const last = node.position.end.line + offset;

        const classes = [
            anchor ? "sdd-ref-target" : "",
            pinned === file ? "sdd-block--pinned" : "",
            flashing.current.has(file) ? FLASH : ""
        ].filter(Boolean).join(" ");

        return {
            "data-line": file,
            "data-end": last,
            ...(anchor ? { id: anchorId(anchorScope, anchor) } : {}),
            ...(classes ? { className: classes } : {})
        };
    };

    /** The block a pointer event happened inside - or nothing, for a click on a control. */
    const blockOf = (target: EventTarget | null): HTMLElement | undefined => {

        const element = target as HTMLElement | null;

        // A reference control, a link or a field owns its own clicks.
        // Pinning the paragraph underneath one would fight the thing
        // that was actually pressed.
        if (!element || element.closest("button, a, input, textarea, select"))
            return undefined;

        return element.closest<HTMLElement>("[data-line]") ?? undefined;
    };

    /** The exact source of one block, ready to be edited. */
    const openBlock = (start: number, end: number) => {

        setBlockEdit({ start, end, text: fileLines.slice(start - 1, end).join("\n") });
    };

    /**
     * The draft with the open block spliced into it - or the draft
     * itself, when no block editor is open.
     *
     * Nothing here renumbers anything. The document re-renders from
     * the new text and react-markdown reports fresh positions, so an
     * edit that adds four lines simply renumbers what is below it.
     *
     * Split out of `commitBlock` because Ctrl+S has to write the block
     * you are typing in, and `setDrafts` cannot help with that: it
     * schedules the new draft rather than returning it, so a save in
     * the same handler would write the text as it was before the edit.
     */
    const withBlock = () => blockEdit
        ? [
            ...fileLines.slice(0, blockEdit.start - 1),
            ...blockEdit.text.split("\n"),
            ...fileLines.slice(blockEdit.end)
        ].join("\n")
        : draft;

    /**
     * The edited block kept.
     *
     * Into `drafts`, the same unsaved-changes channel the full editor
     * writes to - so one Save button covers both, and a block edit is
     * no more committed than a typed one until it is pressed.
     */
    const commitBlock = () => {

        if (!blockEdit || artifact === undefined)
            return setBlockEdit(undefined);

        setDrafts(previous => ({ ...previous, [artifact]: withBlock() }));
        setBlockEdit(undefined);
    };

    /**
     * The document written to disk, wherever the typing happened.
     *
     * An open block editor is committed on the way past, so Ctrl+S in
     * the middle of fixing a paragraph saves that paragraph rather
     * than silently skipping it.
     *
     * `close` is what separates the two keys. Ctrl+S means write this
     * to disk and nothing else - you press it mid-sentence and carry
     * on typing, and an editor that closed under you would be a bug.
     * Ctrl+Enter means done, the same as the Save button and the same
     * as Ctrl+Enter in the block editor.
     */
    const saveNow = (close: boolean) => {

        if (artifact === undefined)
            return;

        const text = withBlock();

        if (blockEdit) {

            setDrafts(previous => ({ ...previous, [artifact]: text }));
            setBlockEdit(undefined);
        }

        saveDocument(artifact, text);

        if (close)
            setEditing(false);
    };

    /** The block element for a file line, when it is on screen. */
    const elementAt = (line: number) =>
        readingRef.current?.querySelector<HTMLElement>(
            ".md-body [data-line=\"" + line + "\"]") ?? undefined;

    /**
     * The prompt written to disk.
     *
     * `close` separates the two keys exactly as it does for the
     * document: Ctrl+S writes and leaves you typing, Ctrl+Enter and the
     * Save button write and close.
     */
    const savePrompt = (close: boolean) => {

        if (promptPath === undefined)
            return;

        saveDocument(promptPath, promptDraft);

        if (close)
            setPromptEditing(false);
    };

    /** The prompt's unsaved changes, dropped - and its editor closed. */
    const discardPrompt = () => {

        if (promptPath === undefined)
            return;

        setDrafts(previous => {

            const { [promptPath]: dropped, ...rest } = previous;

            return rest;
        });

        setPromptEditing(false);
        setPromptClosing(false);
    };

    /** The prompt's headings, read off its text the same way the document's are. */
    const promptOutline = useMemo(() => outlineOf(promptDraft), [promptDraft]);

    /** The line at the top of the prompt pane - only headings carry one there, which is all the outline needs. */
    const promptScroll = useScrolledLine(promptBodyRef, [promptPath, promptDraft, promptEditing, full, typeScale, shownTab]);

    const promptSection = sectionAt(promptOutline, promptScroll.top ?? 0);

    const promptChain = useMemo(() => chainAt(promptOutline, promptScroll.top ?? 0), [promptOutline, promptScroll.top]);

    const promptOutlineBodyRef = useRef<HTMLDivElement>(null);

    useEffect(() => keepHereInView(promptOutlineBodyRef.current), [promptSection?.line, outlineOpen]);

    /**
     * A source line on every rendered heading, so the outline has
     * something to scroll to.
     *
     * Only the headings. The document's own `blockProps` marks every
     * block because the gutter, the pin, the change bars and the notes
     * all select on it; none of that is here, and the outline is the
     * one thing that needs a target.
     *
     * Memoised with no dependencies because react-markdown treats these
     * as component types - a fresh object each render would remount the
     * whole prompt on every keystroke.
     */
    const promptHeadings = useMemo<Components>(() => {

        const heading = (tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6") =>
            ({ node, children, ...rest }: {
                node?: { position?: { start: { line: number } } };
                children?: React.ReactNode;
            }) => React.createElement(
                tag,
                { ...rest, "data-line": node?.position?.start.line },
                children);

        return {
            h1: heading("h1"),
            h2: heading("h2"),
            h3: heading("h3"),
            h4: heading("h4"),
            h5: heading("h5"),
            h6: heading("h6")
        };
    }, []);

    /** Scroll a prompt heading into view - what its outline entry does. */
    const goToPromptLine = (line: number) => {

        promptBodyRef.current
            ?.querySelector<HTMLElement>(".md-body [data-line=\"" + line + "\"]")
            ?.scrollIntoView({ block: "start", behavior: "smooth" });
    };

    /**
     * Unsaved changes, dropped - and the editor closed if it was open.
     *
     * One act, because there is one draft: a block edited in place and
     * a document typed into the editor write to the same `drafts`
     * entry, so "throw away what I have not saved" cannot mean two
     * different things depending on where the typing happened.
     */
    const discardDraft = () => {

        if (artifact === undefined)
            return;

        setDrafts(previous => {

            const { [artifact]: dropped, ...rest } = previous;

            return rest;
        });

        setBlockEdit(undefined);
        setEditing(false);
        setClosing(false);
    };

    /** Move the pin one block, and bring it into view. */
    const stepPin = (direction: 1 | -1) => {

        if (marks.length === 0)
            return;

        const at = marks.findIndex(mark => mark.line === pinned);

        const next = at < 0
            ? marks[direction === 1 ? 0 : marks.length - 1]
            : marks[Math.min(marks.length - 1, Math.max(0, at + direction))];

        setPinned(next.line);
        elementAt(next.line)?.scrollIntoView({ block: "center", behavior: "smooth" });
    };

    /** Scroll a file line into view and pin it - what the outline and a note both do. */
    const goToLine = (line: number) => {

        // A note or a heading can name a line inside a block rather
        // than at its head. The nearest block at or above it is the
        // one that actually holds that text.
        const mark = marks.find(one => one.line === line)
            ?? [...marks].reverse().find(one => one.line <= line);

        setPinned(mark?.line ?? line);

        // Landed at the top of the pane, not its middle. A plan's task
        // group is one block that can be taller than the pane; centred,
        // its first line - the one that was clicked in the outline -
        // sits above the fold.
        if (mark)
            elementAt(mark.line)?.scrollIntoView({ block: "start", behavior: "smooth" });
    };

    /** Put a note against a line. */
    const addNote = (line: number, text: string) => {

        if (artifact === undefined || !text.trim())
            return;

        saveNotes([
            ...notes,
            {
                id: noteId(),
                artifact,
                line,
                anchorText: anchorFor(draft, line),
                body: text.trim(),
                createdAt: new Date().toISOString()
            }
        ]);

        // Saved is not unsaved. Without this the draft outlives the note
        // it became, and the next + on that line offers the text back as
        // though it had never been written.
        dropDraft(line);

        setComposing(undefined);
    };

/**
     * What a note looks like, wherever it is drawn.
     *
     * The rail and the margin are two frames around the same thing, and
     * the actions on it - edit, resolve, delete - belong to the note,
     * not to the frame. Written once so a change to any of them cannot
     * land in one place and not the other.
     */
    const noteContents = (note: AnchoredNote) => {

        const editing = noteEdit?.id === note.id ? noteEdit : undefined;

        return (
            <CommentBox
                where={note.at === undefined ? "orphaned" : "line " + note.at + (note.moved ? " · moved" : "")}
                whereTitle={note.at === undefined
                    ? "The text this was written against is no longer in the document"
                    : note.moved
                        ? "This note followed its text - it was written against line " + note.line
                        : "Go to line " + note.at}
                whereLost={note.at === undefined}
                onWhereClick={() => note.at !== undefined && goToLine(note.at)}
                resolved={note.resolved}
                {...(editing
                    ? {
                        // As everywhere else: Escape closes the field and
                        // does not also drop the pin behind it - the box
                        // keeps the key to itself.
                        value: editing.text,
                        onChange: (text: string) => setNoteEdit({ ...editing, text }),
                        onSubmit: commitNote,
                        onCancel: () => setNoteEdit(undefined),
                        submitLabel: "Save",
                        autoFocus: true
                    }
                    : {
                        body: note.body,
                        actions: [
                            {
                                icon: "edit" as const,
                                label: "Edit this note",
                                title: "Rewrite this note",
                                onClick: () => setNoteEdit({ id: note.id, text: note.body })
                            },
                            {
                                icon: note.resolved ? "undo" as const : "check" as const,
                                label: note.resolved ? "Reopen this note" : "Resolve this note",
                                title: note.resolved ? "Reopen this note" : "Mark it dealt with",
                                onClick: () => setResolved(note.id, !note.resolved)
                            },
                            {
                                icon: "delete" as const,
                                label: "Delete this note",
                                onClick: () => removeNote(note.id)
                            }
                        ]
                    })} />
        );
    };

    /** The rewritten note, kept. Its anchor is untouched - the note still points where it pointed. */
    const commitNote = () => {

        if (!noteEdit?.text.trim())
            return;

        saveNotes(notes.map(note => note.id === noteEdit.id ? { ...note, body: noteEdit.text.trim() } : note));

        setNoteEdit(undefined);
    };

    /** Dealt with. Kept rather than deleted, so a document's review history survives it. */
    const setResolved = (id: string, resolved: boolean) => {

        saveNotes(notes.map(note => note.id === id ? { ...note, resolved } : note));
    };

    const removeNote = (id: string) => {

        saveNotes(notes.filter(note => note.id !== id));
    };

    return { specStages, documents, startTasks, runCommand, runningCommands, stopCommand, runWorkflow, workflows, queuedTasks, openFile, artifact, promptPath, shownTab, setEditing, closing, setClosing, editorRef, blockRef, pinned, setPinned, blockEdit, setFull, marks, dirty, setPromptEditing, promptClosing, setPromptClosing, promptEditorRef, promptDraft, promptDirty, offset, previewsByArtifact, knownByArtifact, fileLines, inlinePlan, followCitation, setLaunched, chatFor, openChat, isWorking, blockedWork, inlineRowAt, unitById, toggleTask, handed, startUnit, outOfOrder, anchorScope, blockProps, blockOf, openBlock, withBlock, commitBlock, saveNow, elementAt, savePrompt, discardPrompt, promptOutline, promptScroll, promptSection, promptChain, promptOutlineBodyRef, promptHeadings, goToPromptLine, discardDraft, stepPin, goToLine, addNote, noteContents, commitNote, setResolved, removeNote };
}
