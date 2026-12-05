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
        specStages, saveDocument, gate, startTasks, queuedTasks, logsByTask, position, docStage, artifact, busy, draftingStage, current,
        paneStageOf, editing, setDrafts, draft, dirty, inlineRows, planStage, planText, tasks, planLabel, units, unitsDone, launched,
        setLaunched, chats, chatFor, chatTasksOf, laneName, latestChat, openChat, isWorking, waves, implementing, yourTurn, doneIds,
        waveRows, runningWave, waveRowOf, tasksRef, goToRunningWave, pending, openWork, nextSteps, nextUp, nextStep, gateBehind, lanes,
        pickedLanes, setPickedLanes, setPickedLane, firstLanes, wantedLane, shownLane, logLines, lanePicker, laneOf, showChat, logEntries,
        phaseUsage, listedRuns, talksTo, paneRun, paneLines, paneKey, paneEntries
    } = usePlanChats({ ctx });
    const {
        askingStage, waitingStages, logsLoading, boundary, approves, gateApproves, blockedWork, inlineRowAt, unitById, toggleTask, answers,
        setAnswers, answerOpen, questionBoxes, handed, tillOf, tillFace, tillAsk, setTillAsk, tillPicked, setTillPicked, askTill,
        startUnit, outOfOrder, graphFace
    } = usePlanActions({
        logsByTask, specStages, chats, paneStageOf, draftingStage, current, gate, position, planStage, inlineRows, units, artifact, draft,
        setDrafts, dirty, saveDocument, docStage, editing, waves, isWorking, queuedTasks, busy, startTasks, setLaunched, chatFor
    });

    return {
        planStage, planText, tasks, planLabel, units, unitsDone, launched, setLaunched, chats,
        chatFor, chatTasksOf, laneName, latestChat, openChat, isWorking, waves, implementing,
        yourTurn, doneIds, waveRows, runningWave, waveRowOf, tasksRef, goToRunningWave, pending,
        openWork, nextSteps, nextUp, nextStep, gateBehind, lanes, pickedLanes,
        setPickedLanes, setPickedLane, firstLanes, wantedLane, shownLane, logLines, lanePicker,
        laneOf, showChat, logEntries, phaseUsage, listedRuns, talksTo, paneRun, paneLines, paneKey,
        paneEntries, askingStage, waitingStages, logsLoading, boundary, approves,
        gateApproves, blockedWork, inlineRowAt, unitById, toggleTask, answers, setAnswers,
        answerOpen, questionBoxes, handed, tillOf, tillFace, tillAsk, setTillAsk, tillPicked,
        setTillPicked, askTill, startUnit, outOfOrder, graphFace
    } as const;
}

/** What useImplementState gives the parts after it. */
export type ImplementState = ReturnType<typeof useImplementState>;
