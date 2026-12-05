/*
 * Editing on the SDD run view's Doc and Prompt tabs: opening a block
 * for edit and saving it, saving or dropping the prompt, the prompt's
 * outline, going to a line, adding, resolving and removing review
 * notes, and how links and plan rows are drawn inside a document.
 *
 * Part of SddRunView - see runState.tsx for how the parts fit.
 */

import type { RunState } from "./runState";
import type { ImplementState } from "./implementState";
import { useBlockEditing } from "./docEditing/blockEditing";
import { useDocKeyboard } from "./docEditing/docKeyboard";
import { useCitationRenderers } from "./docEditing/citationRenderers";

export function useDocEditing(ctx: RunState & ImplementState) {

    const {
        specStages, documents, startTasks, runCommand, runningCommands, stopCommand, runWorkflow, workflows, queuedTasks, openFile,
        artifact, promptPath, shownTab, setEditing, closing, setClosing, editorRef, blockRef, pinned, setPinned, blockEdit, setFull, marks,
        dirty, setPromptEditing, promptClosing, setPromptClosing, promptEditorRef, promptDraft, promptDirty, offset, previewsByArtifact,
        knownByArtifact, fileLines, inlinePlan, followCitation, setLaunched, chatFor, openChat, isWorking, blockedWork, inlineRowAt,
        unitById, toggleTask, handed, startUnit, outOfOrder, anchorScope, blockProps, blockOf, openBlock, withBlock, commitBlock, saveNow,
        elementAt, savePrompt, discardPrompt, promptOutline, promptScroll, promptSection, promptChain, promptOutlineBodyRef,
        promptHeadings, goToPromptLine, discardDraft, stepPin, goToLine, addNote, noteContents, commitNote, setResolved, removeNote
    } = useBlockEditing({ ctx });
    useDocKeyboard({
        editorRef, blockRef, promptEditorRef, shownTab, promptPath, promptClosing, setPromptClosing, savePrompt, promptDirty,
        setPromptEditing, artifact, closing, setClosing, saveNow, dirty, blockEdit, setEditing, pinned, setPinned, setFull, marks,
        openBlock, stepPin, fileLines, promptDraft
    });
    const { citation, legacyCitation, control, planRow } = useCitationRenderers({
        artifact, openFile, specStages, documents, knownByArtifact, previewsByArtifact, followCitation, inlinePlan, offset, inlineRowAt,
        unitById, isWorking, queuedTasks, outOfOrder, blockEdit, toggleTask, blockedWork, startTasks, handed, setLaunched, stopCommand,
        runningCommands, runCommand, workflows, runWorkflow, chatFor, startUnit, openChat
    });

    return {
        anchorScope, blockProps, blockOf, openBlock, withBlock, commitBlock, saveNow, elementAt,
        savePrompt, discardPrompt, promptOutline, promptScroll, promptSection, promptChain,
        promptOutlineBodyRef, promptHeadings, goToPromptLine, discardDraft, stepPin, goToLine,
        addNote, noteContents, commitNote, setResolved, removeNote, citation, legacyCitation,
        control, planRow
    } as const;
}

/** What useDocEditing gives the parts after it. */
export type DocEditing = ReturnType<typeof useDocEditing>;
