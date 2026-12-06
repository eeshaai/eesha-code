import * as fs from "fs";
import * as path from "path";
import { execFile } from "child_process";
import { markTaskDone } from "../../../core/agent/providers/planTools";
import { EnvService } from "../../../core/env/envService";
import { SAFE_GIT, safeGitEnv } from "../../../core/process/safeGit";
import { namesOf } from "../../../shared/waveOrder";
import type { DiscoveredSpec } from "../../discovery/discover";
import { parsePlan, Plan } from "../../documents/parsePlan";
import { isTerminal } from "../../model/style";
import type { HandedTask } from "../../phase/assemble";
import { filesOfWave, Lane, laneRun } from "../lanes";
import { chatsWorking } from "../taskSessions";
import type { ImplementRun } from "../implementRun";
import { endLanes, endLanesIfIdle, postLanes, startFreeLanes, startNextLaneTimer, stopBeforeNextLane } from "./laneQueue";

/*
 * After a lane: ticking by hand or by Mark done, a lane's chat going idle, reading the plan from disk, and asking before handing work twice.
 */

/**
 * Mark done, pressed on a task the plan waits on a person for: ticks
 * its box, the same one-character change `task_done` makes, then
 * moves the plan on without waiting for the folder watcher. A task
 * no lane waits on is left alone - the button only exists for one.
 */
export async function markDone(implementRun: ImplementRun, taskId: string): Promise<void> {

    const lane = implementRun.lanes.find(one => one.waitsForTick && one.wave[0].id === taskId);

    if (!lane)
        return;

    const found = await implementRun.owner.current();

    const planPath = found ? findPlanPath(implementRun, found.spec) : undefined;

    if (!planPath)
        return implementRun.owner.fail(`Could not find the plan to tick task ${taskId} in.`, lane.stageId);

    const said = markTaskDone(planPath, { task: taskId });

    if (!said.startsWith("Ticked") && !said.includes("already ticked"))
        return implementRun.owner.fail(said, lane.stageId);

    await tickedByHand(implementRun);
}

/**
 * The folder watcher saw a document change: a lane waiting on a
 * person's tick moves on once its task is ticked.
 */
export async function tickedByHand(implementRun: ImplementRun): Promise<void> {

    const waiting = implementRun.lanes.filter(lane => lane.waitsForTick);

    if (!waiting.length)
        return;

    const found = await implementRun.owner.current();

    if (!found)
        return;

    const ticked = tickedIds(implementRun, found.spec);

    for (const lane of waiting)
        if (lane.waitsForTick && implementRun.lanes.includes(lane) && ticked.has(lane.wave[0].id)) {

            // Cleared before the await, so a second watcher event
            // for the same save does not end the lane twice.
            lane.waitsForTick = false;

            await laneEnded(implementRun, lane);
        }
}

/** A lane that is over, whichever way. The others carry on. */
export function dropLane(implementRun: ImplementRun, lane: Lane): void {

    implementRun.lanes = implementRun.lanes.filter(one => one !== lane);
    postLanes(implementRun);
    endLanesIfIdle(implementRun);
}

/**
 * A lane's chat went idle. What decides the next step is the plan
 * on disk, not the agent's word: every task of the wave ticked
 * means the lane is done and the next one may start; anything
 * unticked means no lane queued behind it starts, and the note
 * says which task. A plan can be
 * abandoned with a box unticked, and rolling on over it is the one
 * thing the instructions tell the agent never to do - so the panel
 * does not either.
 */
export async function laneEnded(implementRun: ImplementRun, lane: Lane): Promise<void> {

    try {

        const found = await implementRun.owner.current();

        if (!found) {

            implementRun.owner.fail(`'${implementRun.owner.specName}' is no longer under the spec root.`);

            return endLanes(implementRun);
        }

        // The disk's own account of the wave, beside the agent's
        // `## Changed` in its reply. Read-only, and only where the
        // repository is one: a workspace with no git, or no git on
        // the machine, gets no line rather than an error.
        // A chat's lane only: a `Run:` task says for itself how it went.
        if (!laneRun(lane))
            await reportWorkingTree(implementRun, lane.stageId);

        const ticked = tickedIds(implementRun, found.spec);

        const unticked = lane.wave.filter(task => !ticked.has(task.id)).map(task => task.id);

        implementRun.lanes = implementRun.lanes.filter(one => one !== lane);

        // Now, not after the next chat opens: a task done by hand
        // would say "your turn" for as long as that takes.
        postLanes(implementRun);

        if (unticked.length) {

            // Everything queued comes after it in the plan, so
            // nothing queued can start over it.
            const blocked = implementRun.lanes.filter(one => one.state === "queued");

            implementRun.lanes = implementRun.lanes.filter(one => !blocked.includes(one));

            // Kept, so a message into this chat can pick the plan
            // back up - see `stranded`. A `Run:` task has no chat.
            if (lane.chatId && !laneRun(lane))
                implementRun.strand(all => all.set(lane.chatId!, { lane, queued: blocked }));

            implementRun.owner.note(
                (laneRun(lane)
                    ? `Task ${unticked[0]} is not ticked, so the plan stops here.`
                    : `The agent stopped with ${unticked.join(", ")} unticked - the chat says what blocked it.`)
                + (blocked.length
                    ? ` ${namesOf(blocked.flatMap(one => one.wave.map(task => task.id)))} waited on it and will not start yet.`
                    : "")
                + (implementRun.stranded.has(lane.chatId ?? "")
                    ? " Press Resume in the chat, or send it a message, and the plan carries on once its boxes are ticked"
                        + " - or press ▶ or Next again to resume from there."
                    : " Press ▶ or Next again to resume from there once it is sorted."),
                lane.stageId);

        } else if (!implementRun.lanes.length)
            implementRun.owner.note("Every task handed over is ticked.", lane.stageId);

        const anotherQueued = implementRun.lanes.some(one => one.state === "queued")
            && !implementRun.lanes.some(one => one.state !== "queued");

        // Between sessions: the switch stops here, or the next one
        // waits the seconds settings.json gives, so Stop can still
        // be pressed. 0 means no wait.
        if (anotherQueued && implementRun.stopAfterCurrent)
            return stopBeforeNextLane(implementRun);

        const delay = found.core.config.nextSessionDelaySeconds;

        if (anotherQueued && delay > 0)
            return startNextLaneTimer(implementRun, delay);

        await startFreeLanes(implementRun, found);

    } catch (error) {

        implementRun.owner.fail((error as Error).message, lane.stageId);
        endLanes(implementRun);
    }
}

/**
 * The plan, read from disk now.
 *
 * It is the last document before the implement stage that exists -
 * `tasks.md` in the shipped style, whatever a style of your own
 * calls it. Undefined when there is none.
 */
export function readPlan(implementRun: ImplementRun, spec: DiscoveredSpec): Plan | undefined {

    const file = findPlanPath(implementRun, spec);

    return file && fs.existsSync(file) ? parsePlan(fs.readFileSync(file, "utf8")) : undefined;
}

/**
 * Where the plan is on disk, absolute - the stage marked actionable,
 * else the last document before the implement stage that exists.
 * Undefined when there is none yet.
 */
export function findPlanPath(implementRun: ImplementRun, spec: DiscoveredSpec): string | undefined {

    const stages = spec.state?.stages ?? [];
    const at = stages.findIndex(stage => isTerminal(stage.stage));
    const before = at < 0 ? stages : stages.slice(0, at);

    const plan = before.find(stage => stage.stage.actionable)?.present[0]
        ?? [...before].reverse().find(stage => stage.present.length)?.present[0];

    return plan ? path.join(spec.folder, plan) : undefined;
}

/**
 * What a turn typed into a wave chat gets: the plan, so it can tick
 * its boxes, and the paths its tasks' `Files:` lines name.
 */
export function turnFiles(implementRun: ImplementRun, spec: DiscoveredSpec, taskIds: readonly string[]): { plan?: string; files: string[] } {

    const plan = findPlanPath(implementRun, spec);

    return { ...(plan ? { plan } : {}), files: filesOfWave(readPlan(implementRun, spec), taskIds.map(id => ({ id }))) };
}

/**
 * The tasks a wave chat was handed, read from the plan now - what
 * the implementation phase's prompt lists. A typed turn in a wave
 * chat is built on that prompt. A task the plan no longer has is
 * left out.
 */
export function handedTasks(implementRun: ImplementRun, spec: DiscoveredSpec, taskIds: readonly string[]): HandedTask[] {

    const plan = readPlan(implementRun, spec);

    return taskIds.flatMap(id => {

        const task = plan?.tasks.find(one => one.id === id);

        if (!task)
            return [];

        const wave = plan?.waves?.find(one => one.tasks.includes(id))?.id;

        return [{ id, text: task.title, line: task.line, ...(wave !== undefined ? { wave } : {}) }];
    });
}

/** The ids ticked in the plan on disk. No plan means nothing is ticked. */
export function tickedIds(implementRun: ImplementRun, spec: DiscoveredSpec): Set<string> {

    return new Set((readPlan(implementRun, spec)?.tasks ?? []).filter(task => task.done).map(task => task.id));
}

/**
 * One log line with `git status --short` of the workspace - what
 * the working tree holds now that the wave's chat has stopped.
 *
 * Not a verdict: the engine judges nothing here, and a clean tree
 * is reported as such. Skipped without a word when git is not
 * there or the workspace is not a repository.
 */
export async function reportWorkingTree(implementRun: ImplementRun, stageId: string): Promise<void> {

    const cwd = implementRun.owner.workspace;

    // The repository's own fsmonitor and filter programs never run on this status (see core/process/safeGit.ts).
    const env = await safeGitEnv(cwd, EnvService.machine());

    return new Promise(resolve => {

        execFile("git", [...SAFE_GIT, "status", "--short"], { cwd, env, windowsHide: true }, (error, stdout) => {

            if (!error)
                implementRun.owner.post({
                    type: "log",
                    stageId,
                    text: `Working tree (git status --short):\n${stdout.trim() || "  clean"}\n`,
                    stream: "system"
                });

            resolve();
        });
    });
}

/**
 * Asks before handing the same work to a second agent.
 *
 * The panel cannot know whether an earlier chat is still alive - it
 * was handed over, and nothing reports back. What it does know is
 * that one was started for this work, which is enough to ask rather
 * than to either block a legitimate restart or duplicate silently.
 */
export async function confirmDuplicate(implementRun: ImplementRun, tasks: { id: string }[], stageId: string): Promise<boolean> {

    const working = chatsWorking(implementRun.owner.host.store, implementRun.owner.specName, tasks.map(task => task.id));

    if (!working.length)
        return true;

    const what = tasks.length === 1 ? `task ${tasks[0].id}` : `these ${tasks.length} tasks`;

    const choice = await implementRun.owner.host.choose(
        `A chat was already started for ${what}.`,
        "Starting another gives two agents the same work in the same repository.",
        ["Open that chat", "Start another"]);

    if (choice === "Start another")
        return true;

    // Dismissing the dialog is a decision, and the panel says so.
    // A click that quietly does nothing is indistinguishable from a
    // broken button.
    if (choice === "Open that chat") {

        // A wave chat is a normal session: the page goes to it.
        if (working[0].chatId)
            implementRun.owner.post({ type: "phaseChat", stageId, chatId: working[0].chatId });
        else if (working[0].sessionId)
            await implementRun.owner.host.openSession(working[0].sessionId);

        implementRun.owner.note(`Reopened the chat already working ${what} - no new session started.`, stageId);

    } else

        implementRun.owner.note(`Cancelled - a chat was already started for ${what}.`, stageId);

    return false;
}
