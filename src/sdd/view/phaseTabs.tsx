/*
 * The SDD run view's tabs, each drawn: Doc, Tasks, Wave graph, Prompt,
 * Logs and the others a phase can have; and the Run till here dialog.
 * The phase's conversation is not here: it is the phase chat, a normal
 * session beside the spec.
 *
 * Part of SddRunView - see runState.tsx for how the parts fit.
 */

import type { RunState } from "./runState";
import type { ImplementState } from "./implementState";
import type { DocEditing } from "./docEditing";
import type { DocParts } from "./docParts";
import { useAllTabs } from "./phaseTabs/allTabs";
import { useTillDialog } from "./phaseTabs/tillDialog";

export function usePhaseTabs(ctx: RunState & ImplementState & DocEditing & DocParts) {

    const {
        startTasks, queuedTasks, units, setLaunched, isWorking, waves, unitById, handed, tillOf, tillFace, tillAsk, setTillAsk, tillPicked,
        setTillPicked, allTabs, tabs
    } = useAllTabs({ ctx });
    const { tillPath, tillRun, tillSteps, tillChats, tillLeft, tillTarget, tillWhy, tillDialog } = useTillDialog({
        tillAsk, tillOf, units, tillPicked, waves, isWorking, queuedTasks, unitById, tillFace, setTillAsk, setTillPicked, startTasks,
        handed, setLaunched
    });

    return {
        allTabs, tabs, tillPath, tillRun, tillSteps, tillChats, tillLeft, tillTarget,
        tillWhy, tillDialog
    } as const;
}

/** What usePhaseTabs gives the parts after it. */
export type PhaseTabs = ReturnType<typeof usePhaseTabs>;
