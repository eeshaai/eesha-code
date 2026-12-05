import { markTaskDone } from "../../../core/agent/providers/planTools";
import { sessionRuns } from "../../../core/events/runEvents";
import { WORKFLOWS_SUBDIR } from "../../../core/loader/constants";
import type { TaskRun } from "../../../shared/taskRun";
import type { DiscoveredSpec } from "../../discovery/discover";
import type { HandedTask } from "../../phase/assemble";
import { runPhase } from "../../phase/runPhase";
import { SddCore, WORKFLOWS_DIR } from "../../SddCore";
import { providerOf } from "../aiArgs";
import { filesOfWave, Lane, laneBucket, laneRun, laneTask, portable } from "../lanes";
import type { PhaseChat } from "../sddHost";
import { endChatTask, rememberTaskSession } from "../taskSessions";
import { stageOf } from "../../view/sessionRuns";
import { laneLabel, type ImplementRun } from "../implementRun";
import { dropLane, laneEnded, readPlan, findPlanPath, tickedByHand } from "./laneEnds";
import { postLanes } from "./laneQueue";

/*
 * Running one lane: its chat and turn, or a `Run:` task's command or workflow, and what happens when that ends.
 */

/**
 * Opens the chat for one lane and records it: the phase's one
 * Implementation chat - a normal session - made by the first wave
 * and used again by every later one. Returns once the chat
 * is made and its turn handed to it; the turn's end is the lane's
 * end - see `runLaneTurn`.
 */
export async function startLane(implementRun: ImplementRun, found: { core: SddCore; spec: DiscoveredSpec }, lane: Lane): Promise<void> {

    if (laneRun(lane))
        return startRunLane(implementRun, found, lane);

    const { stageId, wave } = lane;

    // The run's name in the spec's record - `implement@wave:2`,
    // `implement@1.4` - and the phase the chat was made for.
    const bucket = laneBucket(lane);

    try {

        // The tasks go in with the request and come out inside the
        // prompt, where the style's own `prompts/implement.md` puts
        // them. Nothing is glued on here: every sentence the agent
        // reads is in a file somebody can reword.
        const request = await found.core.phase(found.spec, stageId, undefined, wave);

        // One chat for the whole phase: a later wave goes on in the
        // chat the earlier ones ran in, so the phase is one
        // conversation. A new chat only for the first wave, or when
        // that chat is gone or busy.
        const chat = phaseChat(implementRun, stageId) ?? await implementRun.owner.newChat(bucket, request.stage.label);

        if (!chat) {

            implementRun.owner.fail(`The session for ${laneLabel(lane).toLowerCase()} could not be made.`, stageId);

            return dropLane(implementRun, lane);
        }

        lane.chatId = chat.chatId;

        // A new chat for this work is a new run of the bucket: the run
        // before it is cut off, and the start names the chat, which the
        // spec's sessions and the spec's ⋯ menu read.
        implementRun.owner.events.control("restart", bucket);
        implementRun.owner.events.control("start", bucket, { chatId: chat.chatId });
        implementRun.owner.postSessionRuns();

        // Filed against the work it was handed, which is what lets
        // the lens offer the chat from each row and from the wave
        // strip, and what the duplicate check reads next time. One
        // task is filed under its own id; a wave under the wave's
        // name, with every task in it listed. The runtime's
        // conversation is added when the turn ends.
        await rememberTaskSession(implementRun.owner.host.store, implementRun.owner.specName, {
            task: laneTask(lane),
            tasks: wave.map(task => task.id),
            chatId: chat.chatId,
            provider: providerOf(request.ai.args),
            at: Date.now()
        });

        // Stop pressed while the chat was being made. The chat is
        // real and recorded above, so it can still be opened; the
        // lane it was part of is over.
        if (!implementRun.lanes.includes(lane))
            return;

        lane.state = "running";

        await implementRun.owner.send();

        // The press that started the run moves the page to its first
        // chat. Waves started after it by the run itself do not: the
        // person may be reading something else by then.
        if (implementRun.followFirst) {

            implementRun.followFirst = false;
            implementRun.owner.post({ type: "phaseChat", stageId, chatId: chat.chatId });
        }

        const waiting = implementRun.lanes.filter(one => one.state === "queued").length;

        implementRun.owner.note(
            `Started ${laneLabel(lane).toLowerCase()}${wave.length > 1 ? ` (${wave.length} tasks)` : ""}`
            + (waiting ? ` - ${waiting} more step${waiting === 1 ? "" : "s"} waiting.` : "."),
            stageId);

        void runLaneTurn(implementRun, found, lane, chat, request);

    } catch (error) {

        implementRun.owner.fail((error as Error).message, stageId);
        dropLane(implementRun, lane);
    }
}

/**
 * The chat this execution phase ran its waves in: the newest one on
 * the spec's record, when it is still there and idle. Nothing: the
 * first wave, or the chat was deleted, or it is working.
 */
export function phaseChat(implementRun: ImplementRun, stageId: string): PhaseChat | undefined {

    const newest = sessionRuns(implementRun.owner.events.read())
        .filter(run => run.chatId !== undefined && run.ownerId.includes("@") && stageOf(run.ownerId) === stageId)
        .reduce<{ chatId?: string; at: number } | undefined>((best, run) => !best || run.at >= best.at ? run : best, undefined);

    const chat = newest?.chatId ? implementRun.owner.host.phaseChat(newest.chatId) : undefined;

    return chat && !chat.working ? chat : undefined;
}

/**
 * The lane's turn in its chat, to its end: the same call a drafting
 * phase makes, run in the chat, which writes the conversation down
 * and draws it. Then the plan's checkboxes say what comes next - see
 * `laneEnded`.
 */
export async function runLaneTurn(implementRun: ImplementRun, found: { core: SddCore; spec: DiscoveredSpec }, lane: Lane, chat: PhaseChat, request: Awaited<ReturnType<SddCore["phase"]>>): Promise<void> {

    const bucket = laneBucket(lane);

    let failed: string | undefined;

    try {

        const outcome = await runPhase(
            {
                request,
                keep: true,
                workspace: implementRun.owner.workspace,

                // The chat ticks its boxes through `task_done` - one
                // character in this file, never the file through the
                // model.
                plan: findPlanPath(implementRun, found.spec),

                // The wave's own `Files:` lines, so a `fileMatch`
                // steering file for those paths comes with the chat.
                files: filesOfWave(readPlan(implementRun, found.spec), lane.wave),

                via: (call, check) => chat.runOwned(call, check)
            },
            () => true);

        if (!outcome.success)
            failed = outcome.message ?? "The chat's turn did not complete.";

    } catch (error) {

        failed = (error as Error).message;
    }

    // The conversation the turn opened, on the run's record and on
    // the chat's task record - so a later look can find it.
    const held = chat.held();

    if (held) {

        lane.sessionId = held.sessionId;
        implementRun.owner.events.session(bucket, held.sessionId, held.provider, held.model);
    }

    implementRun.owner.events.control("end", bucket, { status: failed ? "failed" : "success", ...(failed ? { text: failed } : {}) });

    await endChatTask(implementRun.owner.host.store, implementRun.owner.specName, chat.chatId, held);

    implementRun.owner.postSessionRuns();

    // Stop pressed, or the lanes ended, while it ran: what comes
    // next is not this turn's call.
    if (!implementRun.lanes.includes(lane))
        return void await implementRun.owner.send();

    // The chat says why in its own thread; the spec says it too.
    if (failed && !implementRun.owner.cancelRequested)
        implementRun.owner.note(failed, lane.stageId);

    await implementRun.owner.send();
    await laneEnded(implementRun, lane);
}

/**
 * Starts a `Run:` task in its place in the plan.
 *
 * - By hand: nothing runs. The lane waits for a person to tick the
 *   box; the folder watcher hears the tick (see `tickedByHand`).
 * - A command: run by the host (in a shell, with its output in the
 *   Logs tab). Exit 0 ticks the box;
 *   anything else leaves it unticked and stops what is queued. When
 *   the host cannot report an exit code, the lane waits for a tick
 *   by hand, as for a task done by hand.
 * - A workflow: started through the run panel, the same as the
 *   row's own button. Green ticks the box; red, or params not
 *   answered, leaves it unticked and stops what is queued.
 *
 * Returns once the task is started; its end is handled on its own.
 */
export async function startRunLane(implementRun: ImplementRun, found: { core: SddCore; spec: DiscoveredSpec }, lane: Lane): Promise<void> {

    const task = lane.wave[0];
    const run = laneRun(lane)!;

    lane.state = "running";

    if (run.kind === "manual") {

        lane.waitsForTick = true;
        postLanes(implementRun);

        implementRun.owner.note(`Task ${task.id} is done by hand - press "Mark ${task.id} as Done", or tick its box, when it is. The next task waits for that.`, lane.stageId);

        return;
    }

    const outcome = run.kind === "command"
        ? runLaneCommand(implementRun, found, lane, run.command)
        : runLaneWorkflow(implementRun, found, task, run);

    implementRun.owner.note(
        run.kind === "command"
            ? `Task ${task.id}: running \`${run.command}\`.`
            : `Task ${task.id}: running the workflow '${run.name}'.`,
        lane.stageId);

    void outcome
        .then(result => runLaneEnded(implementRun, lane, result))
        .catch(error => {

            implementRun.owner.fail((error as Error).message, lane.stageId);
            return runLaneEnded(implementRun, lane, { ok: false, why: "it could not be started" });
        });
}

/** The answers on the card asked before a plan's command runs. */
export const RUN_COMMAND = "Run it";
export const SKIP_COMMAND = "Do not run";

/**
 * A plan's command in the spec's folder: it runs with no terminal
 * on screen, so what it prints goes to the implementation's Logs tab
 * and Stop ends it. Answers whether it exited 0, or `undefined` when
 * the host cannot say (it was stopped), in which case the person
 * ticks the box.
 */
export async function runLaneCommand(implementRun: ImplementRun, 
        found: { spec: DiscoveredSpec },
        lane: Lane,
        command: string): Promise<{ ok: boolean; why?: string } | undefined> {

    const cwd = implementRun.owner.host.folderOf(found.spec.folder) ?? implementRun.owner.workspace;

    // The AI writes the plan, so its commands are asked about first, at
    // every level: they run in a shell no permission check sees. No
    // answer, or no: the lane waits for a tick by hand.
    const choice = await implementRun.owner.host.choose(
        "A task in the plan wants to run a command.",
        command,
        [RUN_COMMAND, SKIP_COMMAND]);

    if (choice !== RUN_COMMAND) {

        implementRun.owner.note(`Not run: \`${command}\`. Run it yourself and tick the task's box when it is done.`, lane.stageId);

        return undefined;
    }

    let stop: (() => void) | undefined;

    const exitCode = await implementRun.owner.host.runInTerminal(cwd, command, {
        output: text => implementRun.owner.post({ type: "log", stageId: lane.stageId, text, stream: "stdout" }),
        onStop: kill => {

            stop = kill;
            implementRun.owner.phaseStops.add(kill);
        }
    }).finally(() => {

        if (stop)
            implementRun.owner.phaseStops.delete(stop);
    });

    if (exitCode === undefined)
        return undefined;

    return exitCode === 0 ? { ok: true } : { ok: false, why: `it exited with code ${exitCode}` };
}

/** A plan's workflow, started the way the row's button starts it. Answers whether it went green. */
export async function runLaneWorkflow(implementRun: ImplementRun, 
        found: { spec: DiscoveredSpec },
        task: HandedTask,
        run: Extract<TaskRun, { kind: "workflow" }>): Promise<{ ok: boolean; why?: string }> {

    const file = implementRun.owner.workflowFile(run.name);

    if (!file)
        return { ok: false, why: `there is no workflow named '${run.name}' under ${WORKFLOWS_DIR}/${WORKFLOWS_SUBDIR}` };

    const specFolder = portable(found.spec.folder, implementRun.owner.workspace);

    const files = filesOfWave(readPlan(implementRun, found.spec), [task]);

    const green = await implementRun.owner.host.runWorkflow(
        file,
        run.name,
        {
            spec: specFolder,
            task: task.id,
            taskTitle: task.text,
            ...(task.group !== undefined ? { group: task.group } : {}),
            files,
            repos: [...new Set(files.map(one => one.split("/")[0]).filter(Boolean))],
            ...run.args
        });

    if (green === undefined)
        return { ok: false, why: "it did not run - it was already running, or its params were not answered" };

    return green ? { ok: true } : { ok: false, why: "the workflow failed" };
}

/**
 * A command or workflow lane finished. Success ticks the task's box
 * and the plan moves on; failure leaves it unticked and stops what is
 * queued. `undefined` - a command whose exit code the terminal could
 * not report - keeps the lane waiting for a tick by hand.
 */
export async function runLaneEnded(implementRun: ImplementRun, lane: Lane, result: { ok: boolean; why?: string } | undefined): Promise<void> {

    // Stop pressed, or the lanes ended some other way, while it ran.
    if (!implementRun.lanes.includes(lane))
        return;

    const task = lane.wave[0];

    if (result === undefined) {

        lane.waitsForTick = true;

        // Ticked by hand while the command ran: nothing left to wait for.
        await tickedByHand(implementRun);

        if (!implementRun.lanes.includes(lane))
            return;

        postLanes(implementRun);

        implementRun.owner.note(`The terminal cannot say whether task ${task.id}'s command worked - press "Mark ${task.id} as Done", or tick its box, when it did. The next task waits for that.`, lane.stageId);

        return;
    }

    const found = await implementRun.owner.current();

    const planPath = found ? findPlanPath(implementRun, found.spec) : undefined;

    if (result.ok && planPath)
        markTaskDone(planPath, { task: task.id });

    if (!result.ok)
        implementRun.owner.note(`Task ${task.id} did not finish - ${result.why}. Its box stays unticked.`, lane.stageId);

    await laneEnded(implementRun, lane);
}
