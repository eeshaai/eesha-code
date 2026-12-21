/*
 * What the SDD run view works out for an implementation phase: the
 * plan's tasks, the chat each task ran in and its lane, the waves and
 * which one is running, what is next, the logs and the sessions pane
 * pick, the open questions and the Run till here choice.
 *
 * Part of SddRunView - see runState.tsx for how the parts fit.
 */

import type { RunState } from "./runState";
import { usePlanChats } from "./implementState/planChats";
import { usePlanActions } from "./implementState/planActions";

export function useImplementState(ctx: RunState) {

    const {
        specStages, saveDocument, gate, startTasks, queuedTasks, position, docStage, artifact, busy, 
        editing, setDrafts, draft, dirty, inlineRows, planStage, tasks, planLabel, units, unitsDone, launched,
        setLaunched, chats, chatFor, openChat, isWorking, waves, implementing, yourTurn, doneIds,
        waveRows, runningWave, waveRowOf, tasksRef, goToRunningWave, pending, openWork, nextUp, nextStep, showChat
    } = usePlanChats({ ctx });
    const {
        boundary, approves, gateApproves, blockedWork, inlineRowAt, unitById, toggleTask, 
        questionBoxes, handed, tillOf, tillFace, tillAsk, setTillAsk, tillPicked, setTillPicked, askTill,
        startUnit, outOfOrder, graphFace
    } = usePlanActions({
        specStages, gate, position, planStage, inlineRows, units, artifact, draft,
        setDrafts, dirty, saveDocument, docStage, editing, waves, isWorking, queuedTasks, busy, startTasks, setLaunched, chatFor
    });

    return {
        planStage, tasks, planLabel, units, unitsDone, launched, setLaunched, chats,
        chatFor, openChat, isWorking, waves, implementing,
        yourTurn, doneIds, waveRows, runningWave, waveRowOf, tasksRef, goToRunningWave, pending,
        openWork, nextUp, nextStep, showChat, 
        boundary, approves,
        gateApproves, blockedWork, inlineRowAt, unitById, toggleTask, 
        questionBoxes, handed, tillOf, tillFace, tillAsk, setTillAsk, tillPicked,
        setTillPicked, askTill, startUnit, outOfOrder, graphFace
    } as const;
}

/** What useImplementState gives the parts after it. */
export type ImplementState = ReturnType<typeof useImplementState>;
