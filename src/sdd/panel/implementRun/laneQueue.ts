import { namesOf, openBefore, stepsOf } from "../../../shared/waveOrder";
import type { DiscoveredSpec } from "../../discovery/discover";
import { isTerminal } from "../../model/style";
import type { HandedTask } from "../../phase/assemble";
import { conflicts, planOrder, wavesOf } from "../../phase/waves";
import { SddCore } from "../../SddCore";
import { Lane, lanesOfWave } from "../lanes";
import type { ImplementRun } from "../implementRun";
import { confirmDuplicate, readPlan } from "./laneEnds";
import { startLane } from "./laneRuns";

/*
 * Handing tasks to lanes and keeping the queue: starting free lanes, the wait between sessions, Stop after current, and ending the run.
 */

/**
 * Hands tasks to agent sessions - one per wave, each in its own chat.
 *
 * The same plugin every drafting phase runs on, so each session
 * lands on whatever `provider:` the implement stage
 * is configured with. Not run *by* the engine even so, and this is
 * the honest shape of that: the style's implement prompt, with one
 * wave's tasks in it, opened in the user's own agent session. Git
 * is the record and the ticked checkbox is the completion signal.
 *
 * What the engine does own is the order. The plan's dependency
 * graph says which tasks share a wave; each wave is a lane, and the
 * lanes run one at a time, in the plan's order, because a later
 * wave builds on the code the earlier ones wrote. Nothing starts
 * while an earlier task is unticked: a ▶ on task 10 with task 1
 * open is refused, and says which tasks are in the way. A lane
 * whose chat stops with a box unticked ends there and takes every
 * lane queued behind it with it; pressing ▶ or Next again resumes
 * from the unticked box, because the checkboxes are the only
 * position there is.
 *
 * A ▶ while a lane runs queues behind it - allowed only when every
 * task before it is ticked or already in a lane ahead. Two presses
 * on the same task are two agents handed the same work, which is
 * never what anybody meant - so the panel asks before adding a
 * chat to work something a chat is already working.
 */
export async function implement(implementRun: ImplementRun, tasks: HandedTask[]): Promise<void> {

    if (!tasks.length)
        return implementRun.owner.note("Nothing to implement - every task is ticked.");

    // A drafting phase, not a lane: its agent is writing the very
    // document these tasks come from.
    if (implementRun.owner.busy && !implementRun.lanes.length)
        return implementRun.owner.note("Already working - the panel takes one thing at a time.");

    // Set before the first await, so a second click that is already
    // in the queue finds it - the guard is against the double press,
    // which happens faster than any of this resolves.
    const first = !implementRun.owner.busy;

    implementRun.owner.busy = true;
    implementRun.owner.cancelRequested = false;

    // ▶ or Next says what runs from here; a plan that stopped
    // earlier is not put back behind it.
    implementRun.strand(all => all.clear());

    // The first chat this press starts is the one the page goes to.
    implementRun.followFirst = true;

    try {

        const found = await implementRun.owner.current();

        if (!found) {

            implementRun.owner.fail(`'${implementRun.owner.specName}' is no longer under the spec root.`);

            return endLanesIfIdle(implementRun);
        }

        const implement = found.spec.state?.stages.find(stage => isTerminal(stage.stage));

        if (!implement) {

            implementRun.owner.fail("This spec's style declares no implementation stage, so there is nothing to hand tasks to.");

            return endLanesIfIdle(implementRun);
        }

        const stageId = implement.stage.id;

        // Already in a lane, running or queued: nothing to add. The
        // rest is checked against the chats on record.
        const held = new Set(implementRun.lanes.flatMap(lane => lane.wave.map(task => task.id)));

        const fresh = tasks.filter(task => !held.has(task.id));

        if (!fresh.length) {

            implementRun.owner.note("Every one of those tasks is already in a lane - running or waiting its turn.", stageId);

            return endLanesIfIdle(implementRun);
        }

        const plan = readPlan(implementRun, found.spec);

        // The plan's order, checked before anything else: a task
        // starts only once every task of the waves its wave waits
        // for is ticked - or is in a lane ahead of it, which will be
        // worked first. A hard stop, not a question: the order is
        // why the plan has waves.
        const before = openBefore(planOrder(plan), fresh.map(task => task.id), held, plan?.waves);

        if (before.length) {

            implementRun.owner.fail(
                `${fresh.length === 1 ? `Task ${fresh[0].id} cannot` : "These tasks cannot"} start yet - `
                + `the plan puts ${namesOf(before)} before ${fresh.length === 1 ? "it" : "them"}, and `
                + `${before.length === 1 ? "that is" : "those are"} not ticked. Nothing started.`,
                stageId);

            return endLanesIfIdle(implementRun);
        }

        if (!await confirmDuplicate(implementRun, fresh, stageId))
            return endLanesIfIdle(implementRun);

        implementRun.owner.busyStage = stageId;
        implementRun.owner.post({ type: "busy", stageId });

        const waves = wavesOf(fresh);

        // The plan's own `Files:` lines, checked before any chat
        // opens: two tasks of one wave naming the same path would
        // be two agents editing one file at once. The tasks phase
        // is told not to build such a wave; this is where the
        // engine stops trusting that it listened. Nothing starts -
        // the fix is a revise of the plan, and the message says
        // which tasks and which path.
        const filesOf = (id: string) => plan?.tasks.find(task => task.id === id)?.files ?? [];

        // Agent tasks only: a `Run:` task is not an agent editing
        // files, so it cannot be one of two agents on one file. And
        // only the plan's own waves: a plan with no graph is one
        // chat working its tasks one after another (see `wavesOf`),
        // and two of them naming one file is just the next task
        // picking up where the last one left off.
        const unsafe = waves
            .filter(wave => wave[0]?.wave !== undefined)
            .map(wave => conflicts(wave.filter(task => !task.run), filesOf))
            .flat();

        if (unsafe.length) {

            implementRun.owner.fail(
                "The plan puts tasks that touch the same file in one wave: "
                + unsafe.map(one => `${one.tasks.join(" and ")} both name '${one.path}'`).join("; ")
                + ". Nothing started - revise the plan so they sit in different waves.",
                stageId);

            return endLanesIfIdle(implementRun);
        }

        for (const wave of waves)
            implementRun.lanes.push(...lanesOfWave(stageId, wave));

        if (first && waves.length > 1)
            implementRun.owner.note(
                `${waves.length} waves handed over - one at a time, each starting once every task of the waves it waits for is ticked.`,
                stageId);

        await startFreeLanes(implementRun, found);

    } catch (error) {

        // Catches what `startLane`'s own try does not: reading the
        // spec, resolving its style. Without it a failure there is
        // an unhandled rejection inside a `void` call - which is
        // exactly the shape of a click that did nothing and said
        // nothing.
        implementRun.owner.fail((error as Error).message);
        endLanes(implementRun);
    }
}

/**
 * Starts the next queued lane when none is running: the one earliest
 * in the plan, and only once every task before it is ticked on disk.
 * If one is not, nothing queued can start - they are all later - so
 * the queue is dropped and the note names what is in the way.
 * Called when lanes are added and when one ends.
 */
export async function startFreeLanes(implementRun: ImplementRun, found: { core: SddCore; spec: DiscoveredSpec }): Promise<void> {

    // A ▶ pressed during the wait between sessions starts the next
    // one now; the timer would only find it already running.
    cancelNextLaneTimer(implementRun);

    while (!implementRun.lanes.some(lane => lane.state !== "queued")) {

        const queued = implementRun.lanes.filter(lane => lane.state === "queued");

        if (!queued.length)
            break;

        // Read now, not when the lanes were queued: the chat before
        // this one has been ticking boxes since.
        const plan = readPlan(implementRun, found.spec);

        const order = planOrder(plan);

        const steps = stepsOf(order);

        const stepOf = (lane: Lane) =>
            Math.min(...lane.wave.map(task => steps.get(task.id) ?? Number.MAX_SAFE_INTEGER));

        // Stable, so lanes the plan cannot place keep the order they came in.
        const sorted = [...queued].sort((left, right) => stepOf(left) - stepOf(right));

        const blockers = (lane: Lane) => openBefore(order, lane.wave.map(task => task.id), new Set(), plan?.waves);

        // The earliest lane that may start. With every wave waiting
        // for the one before it, that is the earliest lane or none;
        // with branches, a lane on one branch is not held back by an
        // unticked task on another.
        const next = sorted.find(lane => !blockers(lane).length) ?? sorted[0];

        const before = blockers(next);

        if (before.length) {

            implementRun.lanes = implementRun.lanes.filter(lane => lane.state !== "queued");

            implementRun.owner.note(
                `${namesOf(queued.flatMap(lane => lane.wave.map(task => task.id)))} will not start - `
                + `${namesOf(before)} ${before.length === 1 ? "is" : "are"} not ticked, and the plan puts `
                + `${before.length === 1 ? "it" : "them"} first. Press ▶ or Next again once ${before.length === 1 ? "it is" : "they are"} done.`,
                next.stageId);

            break;
        }

        next.state = "starting";

        await startLane(implementRun, found, next);
    }

    postLanes(implementRun);
    endLanesIfIdle(implementRun);
}

/** Which tasks are waiting their turn, for the rows to say so. */
export function postLanes(implementRun: ImplementRun): void {

    implementRun.owner.post({
        type: "lanes",
        queued: implementRun.lanes.filter(lane => lane.state === "queued").flatMap(lane => lane.wave.map(task => task.id)),
        waiting: implementRun.lanes.filter(lane => lane.waitsForTick).map(lane => lane.wave[0].id),
        stopAfterCurrent: implementRun.stopAfterCurrent,
        ...(implementRun.nextLaneAt !== undefined
            ? { nextStartsIn: Math.max(0, Math.ceil((implementRun.nextLaneAt - Date.now()) / 1000)) }
            : {})
    });
}

/** The "Stop after current session" switch, from the view. Only means something while lanes run. */
export function setStopAfterCurrent(implementRun: ImplementRun, on: boolean): void {

    implementRun.stopAfterCurrent = on && implementRun.lanes.length > 0;

    // Pressed during the wait between sessions: the wait is the
    // gap the switch is about, so nothing more starts.
    if (implementRun.stopAfterCurrent && implementRun.nextLaneTimer !== undefined)
        return stopBeforeNextLane(implementRun);

    postLanes(implementRun);
}

/**
 * The wait between one session and the next - `seconds` is
 * `sdd.nextSessionDelaySeconds` from settings.json. Stop during it
 * ends the lanes, which clears the timer; when it runs out the next
 * queued lane starts.
 */
export function startNextLaneTimer(implementRun: ImplementRun, seconds: number): void {

    cancelNextLaneTimer(implementRun);

    implementRun.nextLaneAt = Date.now() + seconds * 1000;

    const next = implementRun.lanes.filter(lane => lane.state === "queued").flatMap(lane => lane.wave.map(task => task.id));

    implementRun.owner.note(
        `Next session (${namesOf(next)}) starts in ${seconds} seconds - press Stop to keep it from starting.`,
        implementRun.lanes[0]?.stageId);

    implementRun.nextLaneTimer = setTimeout(() => {

        implementRun.nextLaneTimer = undefined;
        implementRun.nextLaneAt = undefined;

        void (async () => {

            try {

                // Stop pressed, or the panel let go, while it waited.
                if (!implementRun.lanes.length)
                    return;

                const found = await implementRun.owner.current();

                if (!found) {

                    implementRun.owner.fail(`'${implementRun.owner.specName}' is no longer under the spec root.`);

                    return endLanes(implementRun);
                }

                await startFreeLanes(implementRun, found);

            } catch (error) {

                implementRun.owner.fail((error as Error).message, implementRun.lanes[0]?.stageId);
                endLanes(implementRun);
            }
        })();
    }, seconds * 1000);

    postLanes(implementRun);
}

export function cancelNextLaneTimer(implementRun: ImplementRun): void {

    if (implementRun.nextLaneTimer !== undefined)
        clearTimeout(implementRun.nextLaneTimer);

    implementRun.nextLaneTimer = undefined;
    implementRun.nextLaneAt = undefined;
}

/** "Stop after current session" took effect: the queued lanes are dropped, and the note says which. */
export function stopBeforeNextLane(implementRun: ImplementRun): void {

    cancelNextLaneTimer(implementRun);

    const queued = implementRun.lanes.filter(lane => lane.state === "queued");

    implementRun.lanes = implementRun.lanes.filter(lane => !queued.includes(lane));

    if (queued.length)
        implementRun.owner.note(
            `Stopped after the current session - ${namesOf(queued.flatMap(lane => lane.wave.map(task => task.id)))} `
            + "did not start. Press ▶ or Next again to carry on.",
            queued[0].stageId);

    postLanes(implementRun);
    endLanesIfIdle(implementRun);
}

/**
 * Every lane is gone - ticked through, stopped short, or Stop
 * pressed. Lets go of the busy state the lanes held, and redraws
 * for whoever is looking. Safe to call twice.
 */
export function endLanes(implementRun: ImplementRun): void {

    implementRun.lanes = [];
    cancelNextLaneTimer(implementRun);
    implementRun.stopAfterCurrent = false;
    implementRun.owner.busy = false;
    implementRun.owner.busyStage = undefined;
    implementRun.owner.phaseStops.clear();
    implementRun.owner.post({ type: "busy" });
    postLanes(implementRun);

    // Attached: redraw for whoever is looking at it. Not: the tab
    // that was here closed mid-lane (see `SddController.detach`), which
    // held this instance open only for this - now that the lanes
    // are done, there is nothing left to watch.
    if (implementRun.owner.attached)
        void implementRun.owner.send();
    else
        implementRun.owner.teardown();
}

/** `endLanes`, but only when nothing is running or waiting any more. */
export function endLanesIfIdle(implementRun: ImplementRun): void {

    if (!implementRun.lanes.length)
        endLanes(implementRun);
}
