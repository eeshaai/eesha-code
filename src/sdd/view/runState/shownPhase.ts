import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { RunStatus } from "../../../core/models/run";
import { pluginAppTabs } from "../../../view/templates/PluginAppTab";
import { RunPick, stageOf } from "../sessionRuns";
import { onSddFocus } from "../host";
import { SpecPageContext } from "../specPage";
import { parseWaves } from "../taskList";
import { positionOf, beforeGate, underReview, lensDocOf } from "../runViewHelpers";
import type { useRunState } from "../runState";

/** Which phase, document and tab the spec page shows, and where the sessions pane points. */
export function useShownPhase(p: { props: Parameters<typeof useRunState>[0] }) {

    const { props } = p;

    const { specStages, documents, requestDocument, saveDocument, gate, decide, isRunning, title, startPhase, startTasks, runCommand, runWorkflow, workflows, queuedTasks, waitingTasks, markDone, openSession, taskSessions, openFile, logsByTask, taskStatuses, stopPhase, sessionCost, stopAfterCurrent, setStopAfterCurrent, nextSessionAt, runningCommands, stopCommand } = props;

    /** Seconds left before the next implementation session starts, during the wait between two. */
    const [nextSessionIn, setNextSessionIn] = useState<number | undefined>();

    useEffect(() => {

        if (nextSessionAt === undefined)
            return setNextSessionIn(undefined);

        const tick = () => setNextSessionIn(Math.max(0, Math.ceil((nextSessionAt - Date.now()) / 1000)));

        tick();

        const timer = setInterval(tick, 250);

        return () => clearInterval(timer);
    }, [nextSessionAt]);

    const {
        notes, saveNotes, baselines, requestBaseline, problems, notesToChat
    } = props;

    const { pluginApps, pluginSandboxed, pluginBridge } = props;

    const { sessionRuns, sessionLines, requestSessionLines, widths, saveWidths } = props;

    const position = positionOf(specStages);

    /** The page's say: which stage's file this tab is. Then the stage never changes here - another one opens its own tab. */
    const page = useContext(SpecPageContext);

    /** The stage picked here, when the page names none. */
    const [pickedName, setPickedName] = useState<string | undefined>(undefined);

    /** Which stage's document is on screen - selection, not a state. */
    const selectedName = page.phase ?? pickedName;

    const setSelectedName = (name: string) => {

        if (page.phase === undefined)
            setPickedName(name);
        else if (name !== page.phase)
            page.onStage?.(name);
    };

    const chosen = specStages.find(stage => stage.name === selectedName);

    // An execution stage has no document of its own; its lens reads the
    // last existing document before it (implement reads tasks.md).
    const executionLens = chosen && !chosen.artifact
        ? lensDocOf(specStages, chosen.name)
        : undefined;

    /**
     * The phase on screen: whatever was picked, always. A phase with no
     * document still has its log and its prompt.
     *
     * The fallback chain is only for before anyone has picked: the
     * document at a parked gate (advancing approves it), then - while
     * nothing runs - the last document written, then the position, then
     * anything that exists. The last document comes before the position:
     * a phase not started yet has only its prompt to show, and the
     * reader should first read what the next phase works from (a new
     * spec opens on its idea, not on the Requirements prompt).
     */
    const landed = chosen
        ?? (gate ? underReview(specStages) : undefined)
        ?? (!isRunning ? underReview(specStages) : undefined)
        ?? specStages.find(stage => stage.name === position?.name)
        ?? underReview(specStages);

    // A hidden gate is nobody's phase: what it runs is started from the
    // actionable stage before it, and that is where its lines show.
    const selected = landed?.hidden ? beforeGate(specStages, landed.name) ?? landed : landed;

    // The first phase shown is kept as if it had been picked. Without
    // this the fallback above keeps working out the phase again, so a
    // document landing would move the screen on to the next phase by itself.
    // The panel never changes phase on its own - only the reader does.
    useEffect(() => {

        if (selectedName === undefined && selected)
            setSelectedName(selected.name);

    }, [selectedName, selected?.name]);

    /** The stage whose artifact is on screen - the selection itself, or the execution lens's source. */
    const docStage = executionLens ?? selected;

    const artifact = docStage?.artifact;
    const content = artifact ? documents[artifact] : undefined;

    /**
     * Actually working. A run parked at a gate is still `running` but
     * nothing is drafting, so chips must not pulse and the compose
     * box's fresh-start fallback must not hide.
     */
    const busy = isRunning && !gate;

    /**
     * The stage whose task is executing now, read from the task ids
     * (`stage/job/index`), not from the position: a revise reworks a
     * phase whose document exists, so the position would be wrong.
     */
    const draftingStage = busy
        ? Object.entries(taskStatuses)
            .find(([, status]) => status === RunStatus.Running)?.[0]
            .split("/")[0]
        : undefined;

    /** The phase whose tabs are on the right - the selection, whichever kind of phase it is. */
    const current = selected;

    /** The fixed instruction the current phase runs on, when the style names one. */
    const promptPath = current?.prompt;

    /** Its text, once the host has answered - `""` for a file that is not there. */
    const promptText = promptPath ? documents[promptPath] : undefined;

    /**
     * The open tab: the one a phase opened on, until the reader picks
     * another. Set when the phase is opened, and moved to the document
     * when that is written or its phase ends - see the effects on
     * `current` and `drafting` in documentState.ts.
     */
    const [tabPicked, setTab] = useState<string | undefined>(undefined);

    /** The page names the stage: it names the view too, or it is the stage's file. */
    const tab = page.phase !== undefined ? page.view : tabPicked;

    /** A tab asked for while the phase is changing - see `pointPane`. */
    const nextTab = useRef<string | undefined>(undefined);

    /**
     * What the sessions pane shows, as last picked or followed. Without
     * an iteration it follows that owner's newest run, so a phase run
     * again moves the pane on to the new run. See `paneRun`.
     */
    const [panePick, setPanePick] = useState<RunPick | undefined>(undefined);

    /**
     * The phase on the left that a run belongs to. A hidden gate's run
     * belongs to the phase before it - the gate is never selected.
     */
    const paneStageOf = (ownerId: string): string => {

        const name = stageOf(ownerId);

        const stage = specStages.find(one => one.name === name);

        return stage?.hidden ? beforeGate(specStages, name)?.name ?? name : name;
    };

    /**
     * Points the sessions pane at a run, and the left side at its phase.
     *
     * The two always match: the pane only ever shows the selected
     * phase's sessions (see `paneRun`), so moving it to another phase's
     * session means selecting that phase too.
     */
    const pointPane = (pick: RunPick) => {

        setPanePick(pick);
        setSelectedName(paneStageOf(pick.ownerId));
    };

    /**
     * Moves the view to the phase a Next button is starting, so the
     * chat that starts is the one on screen. Pressing Next is the
     * reader's own act, so this does not break "the panel never changes
     * phase on its own". The conversation itself is the phase chat,
     * which the page goes to once the phase starts in it.
     */
    const followNext = (stageName: string) => {

        setPanePick(undefined);
        setSelectedName(paneStageOf(stageName));
    };

    // The page points the view at a phase, or at one session of
    // it. Through a ref, so the one listener always reads this draw's
    // stages.
    const focusRef = useRef<(focus: { phase?: string; ownerId?: string; iteration?: number }) => void>(() => undefined);

    focusRef.current = focus => {

        if (focus.ownerId)
            pointPane(focus.iteration !== undefined ? { ownerId: focus.ownerId, iteration: focus.iteration } : { ownerId: focus.ownerId });
        else if (focus.phase)
            setSelectedName(focus.phase);
    };

    useEffect(() => onSddFocus(focus => focusRef.current(focus)), []);

    /** Whether the plan on screen has a dependency graph - what the Wave graph tab needs to draw anything. */
    const lensHasWaves = useMemo(
        () => executionLens !== undefined && parseWaves(content).length > 0,
        [executionLens, content]);

    /**
     * Which tabs this phase gets, in screen order. A document phase
     * edits and reviews; an execution phase has tasks; a document not
     * yet written has only its prompt. The conversation is not a tab: it
     * is the phase chat, a normal session beside the spec. The log is
     * not one either: the drawer's Logs tab has it (see specLog.ts).
     */
    const tabIds = [
        ...(executionLens ? ["tasks"] : []),
        // With no prompt either, the Doc tab says it is not written yet.
        ...(!executionLens && (docStage?.exists || !promptPath || page.phase !== undefined) ? ["doc"] : []),
        ...(promptPath ? ["prompt"] : []),

        // The execution phase only, beside its prompt, and only when the
        // plan has a graph to draw.
        ...(lensHasWaves ? ["waves"] : []),

        // Last, and only when somebody is validating this spec. It is
        // about the whole spec, so it does not change with the phase.
        ...(problems ? ["problems"] : [])
    ];

    /*
     * After the phase's own tabs, whatever the phase: every plugin that
     * ships an app. Each page is told the spec as this panel knows it.
     */
    const pluginTabs = pluginAppTabs({
        apps: pluginApps,
        on: "spec",
        sandboxed: pluginSandboxed,
        bridge: pluginBridge,
        state: {
            surface: "spec",
            running: isRunning,
            spec: title,
            stages: specStages.map(stage => ({
                name: stage.name,
                label: stage.label,
                artifact: stage.artifact,
                exists: stage.exists,
                sessionId: stage.sessionId,
                openQuestions: stage.openQuestions?.length ?? 0
            })),
            taskStatuses: Object.fromEntries(
                Object.entries(taskStatuses).map(([id, status]) => [id, RunStatus[status]])),
            gate: gate ? { taskId: gate.taskId, name: gate.name, stage: gate.stage } : undefined
        }
    });

    /**
     * The tab a phase opens on: tasks for a plan, the document for a
     * written phase, and for a phase still to be written what it will be
     * told (its prompt).
     */
    const firstTab = executionLens ? "tasks"
        : docStage?.exists || !promptPath || page.phase !== undefined ? "doc" : "prompt";

    /** The tab actually open: the pick, when this phase offers it; otherwise {@link firstTab}. */
    const shownTab = tab !== undefined && (tabIds.includes(tab) || pluginTabs.some(plugin => plugin.id === tab))
        ? tab
        : firstTab;

    return { specStages, documents, requestDocument, saveDocument, gate, decide, isRunning, title, startPhase, startTasks, runCommand, runWorkflow, workflows, queuedTasks, waitingTasks, markDone, openSession, taskSessions, openFile, logsByTask, taskStatuses, stopPhase, sessionCost, stopAfterCurrent, setStopAfterCurrent, nextSessionAt, runningCommands, stopCommand, nextSessionIn, notes, saveNotes, baselines, requestBaseline, problems, notesToChat, pluginApps, pluginSandboxed, pluginBridge, sessionRuns, sessionLines, requestSessionLines, widths, saveWidths, position, setSelectedName, executionLens, selected, docStage, artifact, content, busy, draftingStage, current, promptPath, promptText, tab, setTab, nextTab, panePick, paneStageOf, pointPane, followNext, tabIds, pluginTabs, firstTab, shownTab };
}
