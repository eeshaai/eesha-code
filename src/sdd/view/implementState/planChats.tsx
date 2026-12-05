import { useEffect, useMemo, useRef, useState } from "react";
import { LogLine } from "../../../core/models/run";
import { SpecStage, TaskSession } from "../../../shared/runMessages";
import { stepsOf } from "../../../shared/waveOrder";
import { splitWave, wavesOf } from "../../phase/waves";
import { Select } from "../../../view/ui";
import { entryFromLine } from "../../../view/templates/logEntry";
import { PaneRun, paneRuns, pickedRun, runDetail, runKey, withNextRun } from "../sessionRuns";
import { phaseLines } from "../../../view/usageTable";
import { isAgentTask, isTaskDone, parseTasks, parseWaves, pendingWork, waveOf, workUnits } from "../taskList";
import { COMMON, hiddenGateAfter, lensDocOf, WaveRow } from "../runViewHelpers";
import type { useImplementState } from "../implementState";

/** The plan and its chats: units of work, waves, what Next starts, the lanes, the logs and the sessions pane. */
export function usePlanChats(p: { ctx: Parameters<typeof useImplementState>[0] }) {

    const { ctx } = p;

    const {
        specStages, documents, saveDocument, gate, startTasks, queuedTasks, waitingTasks,
        openSession, taskSessions, logsByTask, sessionRuns, sessionLines, requestSessionLines,
        position, selected, docStage, artifact, busy, draftingStage, current, setTab, panePick,
        paneStageOf, pointPane, editing, setDrafts, draft, dirty, inlineRows
    } = ctx;

    /**
     * The execution phase and the plan it reads, found whether or not
     * that phase is selected - the header's Next: Implementation needs
     * them from any phase, which is the point of putting it there.
     */
    const planStage = specStages.find(stage => !stage.artifact && lensDocOf(specStages, stage.name));

    const planText = planStage ? documents[lensDocOf(specStages, planStage.name)!.artifact!] : undefined;

    const tasks = useMemo(() => parseTasks(planText), [planText]);

    /** What the button that starts the plan says - the phase's own word for itself. */
    const planLabel = planStage ? planStage.label ?? planStage.name : "tasks";

    /**
     * The units of work - sub-tasks, and tasks that have none. What a
     * row's ▶ starts, what the counts count, and what the plan's
     * dependency graph names. A group with sub-tasks is a heading here,
     * the way the tasks phase describes it: a container, not work.
     */
    const units = useMemo(() => workUnits(tasks), [tasks]);

    const unitsDone = units.filter(isTaskDone).length;


    /**
     * The task a single ▶ launched a chat for, still unticked - shown
     * as "in chat…". Display only: completion truth is the checkbox on
     * disk, which the folder watcher streams back in.
     */
    const [launched, setLaunched] = useState<string | undefined>(undefined);

    /**
     * The implementation chats, newest first - the order every lookup
     * below wants, because a task started twice has two chats and the
     * newer one is the live conversation.
     */
    const chats = useMemo(() => [...taskSessions].reverse(), [taskSessions]);

    /**
     * The chat working this row, if there is one: the row's own ▶
     * opened it, or it is the wave's chat and this task is on the list
     * it was handed. A record whose task is `*` (one chat for the whole remaining
     * list) is not matched here - it belongs to no row in particular.
     */
    const chatFor = (taskId: string | undefined) =>
        taskId ? chats.find(entry => entry.task === taskId || entry.tasks?.includes(taskId)) : undefined;

    /**
     * The task ids an implementation chat was handed, from its record -
     * so the picker and the sessions pane can name all of them, not only
     * the first task or the wave. `at` picks the record of an earlier run
     * of the same chat: the newest one opened by then.
     */
    const chatTasksOf = (ownerId: string, at?: number): string[] | undefined => {

        const sign = ownerId.indexOf("@");

        if (sign < 0)
            return undefined;

        const own = chats.filter(entry => entry.task === ownerId.slice(sign + 1));

        return ((at !== undefined ? own.find(entry => entry.at <= at) : undefined) ?? own[0])?.tasks;
    };

    /** A chat's row in the lane picker: `wave:2 · 2.1, 2.2`, or `1.1, 1.2, 1.3` for a chat of a plan with no graph. */
    const laneName = (lane: string): string => {

        const key = lane.slice(lane.indexOf("@") + 1);
        const ids = chatTasksOf(lane);

        if (key.startsWith("wave:"))
            return ids?.length ? `${key} · ${ids.join(", ")}` : key;

        return ids && ids.length > 1 ? ids.join(", ") : key;
    };

    /** The most recent implementation chat of any kind - what the lens's View session opens. */
    const latestChat = chats[0];

    /** Opens a chat: its phase chat, else by its runtime's id. */
    const openChat = (chat: TaskSession) => openSession(chat);

    /**
     * Whether an agent is working this row right now.
     *
     * `launched` covers the moment between the click and the panel
     * writing the chat down; the record covers everything after,
     * including across a reload. A chat the engine has reported idle is
     * neither - it is a conversation to reopen, not work in progress.
     */
    const isWorking = (taskId: string | undefined) => {

        const chat = chatFor(taskId);

        return chat ? !chat.ended : launched === taskId;
    };

    /**
     * The plan's dependency graph, when it declared one. Advisory: a
     * plan without it (or with a malformed one) simply has no waves, and
     * everything below falls back to strict document order.
     */
    const waves = useMemo(() => parseWaves(planText), [planText]);

    /** The execution phase is what is busy - a wave's chat is open, or is being opened. */
    const implementing = draftingStage !== undefined && draftingStage === planStage?.name;

    // The `Run:` task the plan waits on you for. Nothing runs while it
    // waits, so the bar says so instead of "implementing…".
    const yourTurn = implementing ? waitingTasks?.[0] : undefined;

    const doneIds = useMemo(() => new Set(units.filter(isTaskDone).map(unit => unit.id)), [units]);

    /**
     * Every wave of the plan with how far it has got - what each row's
     * wave badge shows. Progress is the checkboxes on disk: a
     * wave is done when every task in it is ticked, running when the
     * execution phase is busy and a chat is working one of its tasks,
     * and waiting otherwise. With branches the first wave not done is
     * not always the one being worked, so the chats say which is.
     */
    const waveRows = useMemo(() => waves.map((wave): WaveRow => {

        const done = wave.tasks.filter(id => doneIds.has(id)).length;
        const finished = done === wave.tasks.length;
        const running = !finished && implementing && wave.tasks.some(isWorking);

        return {
            id: wave.id,
            done,
            total: wave.tasks.length,
            state: finished ? "done" : running ? "running" : "pending"
        };

    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [waves, doneIds, implementing, chats, launched]);

    const runningWave = waveRows.find(row => row.state === "running")?.id;

    /** The wave a task id sits in, as a row, when the plan has waves. */
    const waveRowOf = (taskId: string) => {

        const id = waveOf(taskId, waves);

        return id === undefined ? undefined : waveRows.find(row => row.id === id);
    };

    /** The rows of the plan, so the running-wave line can scroll to one. */
    const tasksRef = useRef<HTMLDivElement>(null);

    /**
     * Scrolls the first task of the running wave into view - what the
     * line above the rows does when pressed. The wave's tasks are ids;
     * each row carries its own, so the first one on the list is the
     * one to land on.
     */
    const goToRunningWave = () => {

        const first = waves.find(wave => wave.id === runningWave)?.tasks[0];

        if (first === undefined)
            return;

        tasksRef.current
            ?.querySelector<HTMLElement>(`[data-task-id="${first}"]`)
            ?.scrollIntoView({ block: "center", behavior: "smooth" });
    };

    /**
     * The agent's units of work still open - what the Tasks tab counts.
     *
     * The units are sub-tasks where a group has them, because that is
     * what an agent is handed and what the dependency graph names.
     */
    const pending = pendingWork(tasks).filter(isAgentTask);

    /**
     * What Next: Implementation hands over - every open unit of work,
     * `Run:` tasks included. The host walks them wave by wave, one
     * after another in the plan's order: agent tasks in a chat, a
     * command in a shell, a workflow in the run panel, and a task
     * done by hand waits for its tick. Each carries its wave, which is
     * what the host groups by.
     */
    const openWork = pendingWork(tasks);

    /**
     * The task Next starts first - the open one earliest in the plan's
     * order, waves first, the same order the host works them in. Shown
     * on the button so nobody has to guess where it picks up.
     */
    const nextSteps = stepsOf(openWork.map(unit => ({ id: unit.id, wave: waveOf(unit.id, waves) })));

    // Stable, so tasks of one wave keep the plan's order.
    const nextUp = [...openWork].sort((left, right) => nextSteps.get(left.id)! - nextSteps.get(right.id)!)[0];

    /**
     * Everything Next hands over first: the first task, and every agent
     * task after it in the same wave up to the first `Run:` or by-hand
     * task - one chat's work, cut the way the host cuts it (`wavesOf`,
     * then `splitWave`). A `Run:` task first is a step of its own. Named
     * in full on the button, so the reader sees every task the chat will
     * be given, not just the one it starts with.
     */
    const nextStep = useMemo(
        () => wavesOf(openWork.map(unit => ({ ...unit, wave: waveOf(unit.id, waves) })))
            .flatMap(wave => splitWave(wave))
            .find(step => step.some(unit => unit.id === nextUp?.id)) ?? [],
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [openWork.map(unit => unit.id).join(" "), waves, nextUp?.id]);

    /**
     * The chats an execution phase has open or on record in this
     * panel, one bucket each - `implement@wave:2`, `implement@1.4` -
     * newest last, the order they were opened. Several stay on record
     * (one per wave, each kept open to answer), so the Logs and AI
     * Session tabs show one at a time and a picker says which. A
     * document phase has none.
     */
    /**
     * The hidden gate behind the selected stage, when it is the
     * actionable one: its chats and notes are shown here, since it has
     * no tabs of its own.
     */
    const gateBehind = selected?.actionable ? hiddenGateAfter(specStages, selected.name) : undefined;

    const lanes = useMemo(
        () => {

            const owners = [selected?.name, gateBehind?.name].filter((name): name is string => name !== undefined);

            return Object.keys(logsByTask).filter(key => owners.some(name => key.startsWith(`${name}@`)));
        },
        [logsByTask, selected, gateBehind]);

    /** The lane picked by hand, per phase - `COMMON` for the phase's own lines. */
    const [pickedLanes, setPickedLanes] = useState<Record<string, string>>({});

    /** Picks a lane on the page of the phase it belongs to. */
    const setPickedLane = (lane: string) =>
        setPickedLanes(picks => ({ ...picks, [lane === COMMON ? selected?.name ?? "" : paneStageOf(lane)]: lane }));

    /**
     * What each phase showed the first time it was on screen: its newest
     * chat when it already had some, else its own lines.
     *
     * Written once per phase and never again. The picker does not work out "the newest chat" on every render: a chat that appeared later - a wave starting, or an old chat loaded after a revise - would take the screen over by itself. Only the reader changes the chat on screen.
     */
    const firstLanes = useRef<Record<string, string>>({});

    if (selected && firstLanes.current[selected.name] === undefined)
        firstLanes.current[selected.name] = lanes[lanes.length - 1] ?? COMMON;

    const wantedLane = selected ? pickedLanes[selected.name] ?? firstLanes.current[selected.name] : undefined;

    // `common` is the phase's own bucket. A lane that has gone - its
    // lines cleared - falls back to it rather than to another chat.
    const shownLane = wantedLane !== undefined && wantedLane !== COMMON && lanes.includes(wantedLane)
        ? wantedLane
        : undefined;

    const logLines = useMemo(
        () => {

            if (shownLane !== undefined)
                return logsByTask[shownLane]?.lines ?? [];

            // The gate's own notes - what started, what stopped short -
            // follow its drafting lines, in the order they arrived.
            const own = selected
                ? [...(logsByTask[selected.name]?.lines ?? []), ...(gateBehind ? logsByTask[gateBehind.name]?.lines ?? [] : [])]
                : [];

            if (own.length || (selected && logsByTask[selected.name]))
                return own;

            return Object.keys(logsByTask).some(key => specStages.some(stage => stage.name === key))
                ? []
                : Object.values(logsByTask).flatMap(task => task.lines);
        },
        [logsByTask, selected, specStages, shownLane, gateBehind]);

    /**
     * The picker over the lanes, for the two tabs that read them. The
     * panel's own lines - what started, what stopped short - stay under
     * the phase's plain name and are the first row, `common`.
     */
    const lanePicker = lanes.length > 0 && selected
        ? (
            <Select
                className="sdd-lanes"
                aria-label="Which chat these lines are from"
                sort={false}
                hideSearch={lanes.length < 8}
                items={[
                    { lane: COMMON, label: "common" },
                    ...lanes.map(lane => ({ lane, label: laneName(lane) }))
                ]}
                labelKey="label"
                valueKey="lane"
                value={shownLane ?? COMMON}
                onChange={lane => setPickedLane(String(lane))} />
        )
        : undefined;


    /**
     * The picker row a chat on record is, when this panel has its
     * lines - `implement@wave:2` for the chat filed under `wave:2`.
     */
    const laneOf = (chat: TaskSession) =>
        lanes.find(lane => lane.slice(lane.indexOf("@") + 1) === chat.task);

    /**
     * A chat, opened - what the session buttons on the task rows do. A
     * wave's chat is a normal session, and the page goes to it, with
     * the spec beside it.
     */
    const showChat = (chat: TaskSession) => openChat(chat);

    const logEntries = useMemo(
        () => logLines.map((line, index) => entryFromLine(line, index, selected?.name ?? "engine")),
        [logLines, selected]);

    /**
     * What each phase of this spec has charged, with each phase's chats
     * under it - the usage card's Totals table. See `phaseLines`.
     *
     * Worked out here rather than sent by the host because this is the
     * one place that holds every owner's lines at once - and because a
     * figure sent from the host would be whatever was on disk when it
     * was sent, while this one includes the turn that is billing right
     * now.
     */
    const phaseUsage = useMemo(
        () => phaseLines(
            specStages,
            logsByTask,
            owner => runDetail({ ownerId: owner, iteration: 0, current: false, at: 0 })),
        [logsByTask, specStages]);

    /**
     * The runs the sessions pane lists, in its order - see `paneRuns` -
     * and, for a phase whose conversation was cut, the one it would
     * start next.
     *
     * That last row is the whole reason this is not just `paneRuns`.
     * After New Session a phase has runs but no current one, and its
     * next conversation exists only as an empty compose box. Without a
     * row for it, opening an earlier run would be a one-way trip: the live
     * thread would have nothing to click back to.
     */
    const listedRuns = useMemo(
        () => withNextRun(
            paneRuns(sessionRuns ?? [], specStages),
            specStages,
            ownerId => logsByTask[ownerId]?.lines[0]?.at),
        [sessionRuns, specStages, logsByTask]);

    /**
     * A document phase whose conversation takes a typed message. Not the
     * execution phase (it has no thread of its own) and not a hidden
     * gate (nobody visits it).
     */
    const talksTo = (ownerId: string): SpecStage | undefined => {

        const stage = specStages.find(one => one.name === ownerId);

        return stage?.artifact && !stage.hidden ? stage : undefined;
    };

    /**
     * The run the sessions pane shows.
     *
     * A pick naming a run is that run; a pick naming only an owner is
     * that owner's live conversation, which `listedRuns` always has
     * a row for. Nothing picked yet: the phase drafting now, else the
     * newest run.
     */
    const paneRun = useMemo((): PaneRun | undefined => {

        if (!current)
            return undefined;

        // Always the phase selected on the left - never another one, so
        // New Session there can only start the phase you are looking at.
        // A pick for another phase is stale: picks move the left side
        // along with them (see `pointPane`), so it is left over from
        // before the selection changed.
        const picked = panePick && paneStageOf(panePick.ownerId) === current.name
            ? pickedRun(listedRuns, panePick)
            : undefined;

        const own = picked ?? pickedRun(listedRuns, { ownerId: current.name });

        if (own)
            return own;

        // A document phase nobody has run yet: an empty conversation to
        // type into. Anything
        // else with no session shows none.
        return talksTo(current.name)
            ? { ownerId: current.name, iteration: 1, current: true, at: Date.now(), note: "New session", pending: true }
            : undefined;

    }, [panePick, listedRuns, current?.name, specStages]);

    /**
     * Its lines: the panel's own log for a run it still holds, the
     * host's answer for an earlier one. Undefined while that answer is
     * on its way.
     */
    const paneLines: LogLine[] | undefined = !paneRun
        ? []
        : paneRun.current
            ? logsByTask[paneRun.ownerId]?.lines ?? []
            : sessionLines?.[runKey(paneRun)];

    const paneKey = paneRun ? runKey(paneRun) : undefined;

    // An earlier run is asked for once, when it is first shown. Its
    // lines never change, so the answer is kept for as long as the
    // panel is open.
    useEffect(() => {

        if (paneRun && !paneRun.current && sessionLines?.[runKey(paneRun)] === undefined)
            requestSessionLines?.(paneRun.ownerId, paneRun.iteration);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paneKey, paneRun?.current]);

    const paneEntries = useMemo(
        () => (paneLines ?? []).map((line, index) => entryFromLine(line, index, paneRun?.ownerId ?? "engine")),
        [paneLines, paneRun?.ownerId]);

    return { specStages, saveDocument, gate, startTasks, queuedTasks, logsByTask, position, docStage, artifact, busy, draftingStage, current, paneStageOf, editing, setDrafts, draft, dirty, inlineRows, planStage, planText, tasks, planLabel, units, unitsDone, launched, setLaunched, chats, chatFor, chatTasksOf, laneName, latestChat, openChat, isWorking, waves, implementing, yourTurn, doneIds, waveRows, runningWave, waveRowOf, tasksRef, goToRunningWave, pending, openWork, nextSteps, nextUp, nextStep, gateBehind, lanes, pickedLanes, setPickedLanes, setPickedLane, firstLanes, wantedLane, shownLane, logLines, lanePicker, laneOf, showChat, logEntries, phaseUsage, listedRuns, talksTo, paneRun, paneLines, paneKey, paneEntries };
}
