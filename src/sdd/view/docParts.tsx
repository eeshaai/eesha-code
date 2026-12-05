/*
 * Pieces the SDD run view's tabs are built from: the Markdown
 * renderers, the outline and notes rails, the phase rail's items and
 * card, the Start and Next button, the tool rows above the Doc and
 * Prompt tabs, and the task rows of a plan with their run buttons.
 *
 * Part of SddRunView - see runState.tsx for how the parts fit.
 */

import type { RunState } from "./runState";
import type { ImplementState } from "./implementState";
import type { DocEditing } from "./docEditing";
import { useDocRenderers } from "./docParts/renderers";
import { useDocHeader } from "./docParts/header";
import { useDocTools } from "./docParts/docTools";
import { useTaskRows } from "./docParts/taskRows";

/**
 * The task ids on the Next button. A big first wave would stretch the
 * button across the panel, so only the first three are written out
 * and the rest are a count - "1, 2.1, 2.2 +17 more". The button's
 * tooltip still lists every task with its name.
 */
export function idsOnButton(ids: string[]) {

    const shown = 3;

    return ids.length > shown
        ? `${ids.slice(0, shown).join(", ")} +${ids.length - shown} more`
        : ids.join(", ");
}

export function useDocParts(ctx: RunState & ImplementState & DocEditing) {

    const {
        page, specStages, requestDocument, saveDocument, gate, decide, isRunning, startPhase, startTasks, runCommand, runningCommands,
        stopCommand, runWorkflow, workflows, queuedTasks, markDone, openFile, stopPhase, docDiff, stopAfterCurrent, setStopAfterCurrent,
        nextSessionIn, position, executionLens, artifact, busy, draftingStage, promptPath, followNext, shownTab, editing, setEditing,
        diffing, setDiffing, typeStep, setTypeStep, typeScale, blockEdit, outlineOpen, setOutlineOpen, closedIn, toggleOutlineItem,
        notesOpen, setNotesOpen, full, setFull, draft, dirty, promptEditing, setPromptEditing, promptDirty, meta, openNotes, changedBlocks,
        planStage, planLabel, setLaunched, chatFor, isWorking, waves, implementing, yourTurn, runningWave, waveRowOf, openWork, nextUp,
        nextStep, showChat, boundary, gateApproves, blockedWork, toggleTask, handed, tillFace, askTill, outOfOrder, savePrompt,
        discardPrompt, promptOutline, promptSection, promptOutlineBodyRef, goToPromptLine, discardDraft, renderers, renderRevision,
        detailComponents, markdownComponents, railsAllowed, outlineRail, notesRail, items, card, currentLabel, nameOf
    } = useDocRenderers({ ctx });
    const { startAll, blockedNext, primary, pathLine, metaChip, actions, outlineToggle } = useDocHeader({
        planStage, position, openWork, specStages, boundary, gate, gateApproves, followNext, decide, isRunning, yourTurn, markDone,
        nextSessionIn, implementing, runningWave, draftingStage, setStopAfterCurrent, stopAfterCurrent, stopPhase, page, startPhase,
        blockedWork, nextStep, startTasks, handed, setLaunched, nextUp, planLabel, openFile, shownTab, executionLens, meta, outlineOpen,
        setOutlineOpen
    });
    const { docTools, docInfo, promptTools, promptOutlineRail } = useDocTools({
        artifact, docDiff, editing, changedBlocks, diffing, setDiffing, dirty, setEditing, discardDraft, saveDocument, draft, typeStep,
        setTypeStep, typeScale, notesOpen, openNotes, setNotesOpen, requestDocument, full, setFull, outlineToggle, pathLine, promptPath,
        promptDirty, promptEditing, setPromptEditing, discardPrompt, savePrompt, outlineOpen, promptOutlineBodyRef, promptOutline,
        promptSection, closedIn, toggleOutlineItem, goToPromptLine
    });
    const {
        openTasks, setOpenTasks, toggleOpen, detailsToggle, taskDetails, runControl, taskBox, groupRow, taskTree, unitRow
    } = useTaskRows({
        detailComponents, renderRevision, outOfOrder, stopCommand, runningCommands, runCommand, workflows, runWorkflow, blockEdit,
        toggleTask, isWorking, queuedTasks, busy, blockedWork, startTasks, handed, setLaunched, waveRowOf, waves, tillFace, askTill,
        chatFor, showChat
    });

    return {
        renderers, renderRevision, detailComponents, markdownComponents, railsAllowed, outlineRail,
        notesRail, items, card, currentLabel, nameOf, startAll, blockedNext, primary, pathLine,
        metaChip, actions, outlineToggle, docTools, docInfo, promptTools, promptOutlineRail, openTasks,
        setOpenTasks, toggleOpen, detailsToggle, taskDetails, runControl, taskBox, groupRow,
        taskTree, unitRow
    } as const;
}

/** What useDocParts gives the parts after it. */
export type DocParts = ReturnType<typeof useDocParts>;
