/*
 * What the SDD run view keeps for the phase on screen: the props it was
 * given, the phase picked in the rail, the open tab, the Doc tab's edit
 * and diff modes, the outline, the review notes and their drafts, the
 * prompt editor, and the links between the spec's documents.
 *
 * Part of SddRunView. SddRunView.tsx calls the use... function of each
 * part one after another, always in the same order, so React sees the
 * same hooks in the same order on every render. Each part hands
 * everything it made to the parts after it.
 */

import { SddViewProps } from "../../view/templates/TemplateRunView";
import { useShownPhase } from "./runState/shownPhase";
import { useEditorState } from "./runState/editorState";
import { useDocumentState } from "./runState/documentState";
import { useReadingState } from "./runState/readingState";

export function useRunState(props: SddViewProps) {

    const {
        specStages, documents, requestDocument, saveDocument, gate, decide, isRunning, title, startPhase, startTasks, runCommand,
        runWorkflow, workflows, queuedTasks, waitingTasks, markDone, openSession, taskSessions, openFile, logsByTask, taskStatuses,
        stopPhase, sessionCost, docDiff, stopAfterCurrent, setStopAfterCurrent, nextSessionAt, runningCommands, stopCommand, nextSessionIn,
        setNextSessionIn, notes, saveNotes, baselines, requestBaseline, problems, notesToChat, pluginApps, pluginSandboxed, pluginBridge,
        sessionRuns, sessionLines, requestSessionLines, widths, saveWidths, position, selectedName, setSelectedName, chosen, executionLens,
        landed, selected, docStage, artifact, content, busy, draftingStage, current, promptPath, promptText, tab, setTab, nextTab,
        panePick, setPanePick, paneStageOf, pointPane, followNext, lensHasWaves, tabIds, pluginTabs, firstTab, shownTab
    } = useShownPhase({ props });
    const {
        editing, setEditing, diffing, setDiffing, closing, setClosing, editorRef, blockRef, typeStep, setTypeStep, typeScale, hoverLine,
        setHoverLine, pinned, setPinned, blockEdit, setBlockEdit, outlineOpen, setOutlineOpen, outlineClosed, setOutlineClosed, closedIn,
        toggleOutlineItem, notesOpen, setNotesOpen, folded, setFolded, fold, noteEdit, setNoteEdit, composing, setComposing, noteDrafts,
        setNoteDrafts, draftKey, notesAt, setNotesAt, notesJumps, notesBodyRef, noteFlashTimer, showNotes, openComposer, closeComposer,
        dropDraft, cancelComposer
    } = useEditorState({ artifact, props });
    const {
        full, setFull, marks, setMarks, margin, setMargin, drafts, setDrafts, draft, dirty, arrived, promptEditing, setPromptEditing,
        promptClosing, setPromptClosing, promptEditorRef, promptBodyRef, promptDraft, promptDirty, settled, meta, body, offset, bodyRef,
        scrollTops, flashTimer, cited, unread, prefixByArtifact, previewsByArtifact, knownByArtifact, lineAnchors, fileLines, gutterChars,
        readingRef, baselineBody, blockChanges, planArtifact, inlinePlan, inlineRows, citingTasks
    } = useDocumentState({
        props, artifact, content, promptPath, promptText, docStage, requestDocument, setTab, nextTab, firstTab, current, pointPane,
        documents, setBlockEdit, specStages, noteDrafts, blockEdit, noteEdit, editing, executionLens, typeScale, shownTab, baselines,
        requestBaseline
    });
    const {
        outline, docScroll, docHere, docSection, docChain, outlineBodyRef, anchored, notesHere, orphans, openNotes, marginLeft, marginRoom,
        notesInline, marginRef, changedBlocks, jump, setJump, jumps, followCitation, followTask, flashing
    } = useReadingState({
        inlinePlan, body, offset, inlineRows, bodyRef, artifact, editing, full, typeScale, shownTab, executionLens, pinned, outlineOpen,
        notes, settled, margin, blockChanges, openFile, setSelectedName, planArtifact, specStages, content, scrollTops, draft, setPinned,
        flashTimer, composing, closeComposer, notesAt, notesOpen, notesBodyRef, setNotesAt, noteFlashTimer
    });

    return {
        props, specStages, documents, requestDocument, saveDocument, gate, decide, isRunning, title,
        startPhase, startTasks, runCommand, runWorkflow, workflows, queuedTasks, waitingTasks,
        markDone, openSession, taskSessions, openFile, logsByTask, taskStatuses, stopPhase,
        sessionCost, docDiff, stopAfterCurrent, setStopAfterCurrent, nextSessionAt, runningCommands, stopCommand,
        nextSessionIn, setNextSessionIn, notes, saveNotes,
        baselines, requestBaseline, notesToChat,
        problems, pluginApps, pluginSandboxed, pluginBridge,
        sessionRuns, sessionLines, requestSessionLines, widths, saveWidths, position, selectedName,
        setSelectedName, chosen, executionLens, landed, selected, docStage, artifact, content, busy,
        draftingStage, current, promptPath, promptText, tab, setTab, nextTab, panePick, setPanePick,
        paneStageOf, pointPane, followNext,
        lensHasWaves, tabIds, pluginTabs, firstTab, shownTab, editing, setEditing, diffing, setDiffing,
        closing, setClosing, editorRef, blockRef, typeStep, setTypeStep, typeScale, hoverLine,
        setHoverLine, pinned, setPinned, blockEdit, setBlockEdit, outlineOpen, setOutlineOpen,
        outlineClosed, setOutlineClosed, closedIn, toggleOutlineItem, notesOpen, setNotesOpen,
        folded, setFolded, fold, noteEdit, setNoteEdit, composing, setComposing, noteDrafts,
        setNoteDrafts, draftKey, notesAt, setNotesAt, notesJumps, notesBodyRef, noteFlashTimer,
        showNotes, openComposer, closeComposer, dropDraft, cancelComposer, full, setFull, marks,
        setMarks, margin, setMargin, drafts, setDrafts, draft, dirty, arrived, promptEditing,
        setPromptEditing, promptClosing, setPromptClosing, promptEditorRef, promptBodyRef,
        promptDraft, promptDirty, settled, meta, body, offset, bodyRef, scrollTops, flashTimer,
        cited, unread, prefixByArtifact, previewsByArtifact, knownByArtifact, lineAnchors, fileLines,
        gutterChars, readingRef, baselineBody, blockChanges, planArtifact, inlinePlan, inlineRows, citingTasks,
        outline, docScroll, docHere, docSection, docChain, outlineBodyRef, anchored, notesHere,
        orphans, openNotes, marginLeft, marginRoom, notesInline, marginRef,
        changedBlocks, jump, setJump, jumps, followCitation, followTask, flashing
    } as const;
}

/** What useRunState gives the parts after it. */
export type RunState = ReturnType<typeof useRunState>;
