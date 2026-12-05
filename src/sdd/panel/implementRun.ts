import type { EventWriter } from "../../core/events/EventWriter";
import type { ToSddView } from "../../shared/sddMessages";
import type { AiPick } from "../config/sddConfig";
import type { DiscoveredSpec } from "../discovery/discover";
import type { HandedTask } from "../phase/assemble";
import { SddCore } from "../SddCore";
import { Lane, laneBucket, laneRun } from "./lanes";
import type { PhaseChat, SddHost } from "./sddHost";
import { handedTasks, laneEnded, markDone, tickedByHand, turnFiles } from "./implementRun/laneEnds";
import { cancelNextLaneTimer, endLanes, implement, postLanes, setStopAfterCurrent } from "./implementRun/laneQueue";



/*
 * The implementation phase of one spec: a plan's waves handed to agent
 * chats one at a time, in the plan's order, with `Run:` tasks, the wait
 * between sessions, "Stop after current session", and tasks done by
 * hand. Kept apart from SddController.ts so that file is not
 * one class for everything.
 *
 * It owns the lanes and what goes with them. What it needs from the
 * spec around it - the busy flag, the spec's history, the page, the
 * notices - it reaches through `ImplementOwner`, which the controller
 * gives it.
 */

/** What the implementation run needs from the spec controller. */
export interface ImplementOwner {

    readonly host: SddHost;
    readonly specName: string;

    /** The folder the agent, git and plan commands run in. */
    readonly workspace: string;

    /** The spec's history file. */
    readonly events: EventWriter;

    /** The spec is working - a phase or lanes. One thing at a time. */
    busy: boolean;

    /** The stage the busy flag was raised for. */
    busyStage: string | undefined;

    /** Stop was pressed - read by the plugin's cancel checks. */
    cancelRequested: boolean;

    /** Every way to stop what is starting now. */
    readonly phaseStops: Set<() => void>;

    /** A page shows the spec now. */
    readonly attached: boolean;

    post(message: ToSddView): void;
    note(text: string, stageId?: string): void;
    fail(text: string, stageId?: string): void;

    /** The spec read from disk now, or nothing when it is gone. */
    current(): Promise<{ core: SddCore; spec: DiscoveredSpec } | undefined>;

    /** Core with this runtime and model pick. */
    core(pick: AiPick): Promise<SddCore>;

    /** Draws the spec again. */
    send(): Promise<void>;

    /** The spec is done with - see `SddController.teardown`. */
    teardown(): void;

    /** A new phase chat for a run of `phase`, named after the spec and `label` - see `SddController.newChat`. */
    newChat(phase: string, label: string): Promise<PhaseChat | undefined>;

    postSessionRuns(): void;
    workflowFile(name: string): string | undefined;
}

/** What a lane's chat is called after the spec's name - "Wave 2", "Wave 2, part 2", "Task 1.4", "Tasks 1-3". */
export function laneLabel(lane: Lane): string {

    const first = lane.wave[0];
    const waveId = first.wave;

    if (lane.wave.length === 1)
        return `Task ${first.id}`;

    if (waveId === undefined)
        return `Tasks ${first.id}-${lane.wave[lane.wave.length - 1].id}`;

    return lane.part && lane.part > 1 ? `Wave ${waveId}, part ${lane.part}` : `Wave ${waveId}`;
}

/** A plan that stopped at a chat: that chat's own lane, and the lanes queued behind it that were dropped. */
export interface StoppedPlan {
    readonly lane: Lane;
    readonly queued: readonly Lane[];
}

export class ImplementRun {

    /**
     * The implementation in flight - Next: Implementation, or a row's
     * ▶ - as lanes, one per wave. A lane is `running` once its chat is
     * open (`sessionId` is the chat), `queued` until its turn. One lane
     * runs at a time, in the plan's order: a later wave builds on the
     * code the earlier ones wrote, so it starts only once every earlier
     * task is ticked. `busy` holds while any lane is alive, which is
     * what refuses a revise of the plan while an agent is ticking its
     * boxes.
     */
    lanes: Lane[] = [];

    /**
     * Plans that stopped at a chat, by that chat's session id: its own
     * lane, and the lanes that were queued behind it and dropped.
     *
     * A chat stops with a box unticked - a network drop, usually - and
     * the plan stops with it (see `laneEnded`). A message into that chat
     * (Retry, or anything typed) puts both back, so once the chat ticks
     * its boxes the plan carries on by itself rather than waiting for
     * ▶. Cleared by ▶ and Next, which each say what runs next. Stop
     * fills it for every chat it stops, so Resume undoes the Stop.
     */
    readonly stranded = new Map<string, StoppedPlan>();

    /** The timer counting down to the next lane's start, while one is. */
    nextLaneTimer: ReturnType<typeof setTimeout> | undefined;

    /** When the next lane starts, as `Date.now()` - for the view to count down. */
    nextLaneAt: number | undefined;

    /**
     * The "Stop after current session" switch. On, the session running
     * now finishes and no queued one starts after it. Off again once the
     * lanes end, so it never carries into the next run.
     */
    stopAfterCurrent = false;

    /** The next chat a lane starts is the one the page goes to - set by a press of ▶ or Next. */
    followFirst = false;

    constructor(readonly owner: ImplementOwner) { }

    // What the controller may read about the lanes. Each gives back a
    // lane or a yes/no, never the list itself, so only this class
    // changes which lanes there are.

    /** True while any lane is alive - running, starting or queued. */
    hasLanes(): boolean {
        return this.lanes.length > 0;
    }

    /** The stage the first lane files its lines under, or nothing when there are no lanes. */
    firstLaneStage(): string | undefined {
        return this.lanes[0]?.stageId;
    }

    /** The lane whose work runs in this phase chat, if one does. */
    laneOfChat(chatId: string): Readonly<Lane> | undefined {
        return this.lanes.find(one => one.chatId === chatId);
    }

    /** The lane whose chat's lines go under this bucket - `implement@wave:2` - if one is. */
    laneOfBucket(bucket: string): Readonly<Lane> | undefined {
        return this.lanes.find(one => laneBucket(one) === bucket);
    }

    /** True while this lane is still one of the lanes - not ended, dropped or stopped since it was read. */
    stillRuns(lane: Readonly<Lane>): boolean {
        return this.lanes.includes(lane as Lane);
    }

    /** True when a lane for this bucket waits its turn behind another. */
    hasQueuedLane(bucket: string): boolean {
        return this.lanes.some(lane => lane.state === "queued" && laneBucket(lane) === bucket);
    }

    /** The lanes whose chat is made and running - not `Run:` tasks, and not chats still being made. */
    openChatLanes(): Readonly<Lane>[] {
        return this.lanes.filter(lane => lane.state === "running" && !laneRun(lane) && lane.chatId);
    }

    /** The lanes still waiting their turn. */
    queuedLanes(): Readonly<Lane>[] {
        return this.lanes.filter(lane => lane.state === "queued");
    }

    /** Takes one lane off the run without redrawing or ending the run - for a chat handed over to another runtime. */
    removeLaneForHandover(lane: Readonly<Lane>): void {
        this.lanes = this.lanes.filter(one => one !== lane);
    }

    // The plans that stopped at a chat - see `stranded`. A chat is named
    // by its phase chat's id.

    /** True when the plan stopped at this chat, so a message into it carries the plan on. */
    isStoppedAt(chatId: string): boolean {
        return this.stranded.has(chatId);
    }

    /** The plan that stopped at this chat, if one did. */
    stoppedPlanAt(chatId: string): StoppedPlan | undefined {
        return this.stranded.get(chatId);
    }

    /** Forgets every plan that stopped at a chat. */
    forgetStoppedPlans(): void {
        this.strand(all => all.clear());
    }

    /** Remembers that the plan stopped at this chat, so a message into it can carry the plan on. */
    keepStoppedPlan(chatId: string, plan: StoppedPlan): void {
        this.strand(all => all.set(chatId, plan));
    }

    /**
     * Changes which chats a plan stopped at, and tells each chat whose
     * answer changed - its Resume button shows or goes.
     */
    strand(change: (all: Map<string, StoppedPlan>) => void): void {

        const before = new Set(this.stranded.keys());

        change(this.stranded);

        for (const chatId of new Set([...before, ...this.stranded.keys()]))
            if (before.has(chatId) !== this.stranded.has(chatId))
                this.owner.host.resumeChanged(chatId);
    }

    /**
     * Puts back the plan that stopped at this chat: its lane runs again
     * and the lanes behind it are queued again. Replaces any lanes there
     * are, so call it only when there are none.
     */
    putBackStoppedPlan(chatId: string, plan: StoppedPlan): void {

        this.strand(all => all.delete(chatId));

        plan.lane.state = "running";
        plan.lane.waitsForTick = false;

        for (const queued of plan.queued)
            queued.state = "queued";

        this.lanes = [plan.lane, ...plan.queued];
    }

    /** See implement in implementRun/laneQueue.ts. */
    implement(tasks: HandedTask[]): Promise<void> {
        return implement(this, tasks);
    }

    /** See postLanes in implementRun/laneQueue.ts. */
    postLanes(): void {
        return postLanes(this);
    }

    /** See setStopAfterCurrent in implementRun/laneQueue.ts. */
    setStopAfterCurrent(on: boolean): void {
        return setStopAfterCurrent(this, on);
    }

    /** See cancelNextLaneTimer in implementRun/laneQueue.ts. */
    cancelNextLaneTimer(): void {
        return cancelNextLaneTimer(this);
    }

    /** See endLanes in implementRun/laneQueue.ts. */
    endLanes(): void {
        return endLanes(this);
    }

    /** See markDone in implementRun/laneEnds.ts. */
    markDone(taskId: string): Promise<void> {
        return markDone(this, taskId);
    }

    /** See tickedByHand in implementRun/laneEnds.ts. */
    tickedByHand(): Promise<void> {
        return tickedByHand(this);
    }

    /** See laneEnded in implementRun/laneEnds.ts. */
    laneEnded(lane: Lane): Promise<void> {
        return laneEnded(this, lane);
    }

    /** See turnFiles in implementRun/laneEnds.ts. */
    turnFiles(spec: DiscoveredSpec, taskIds: readonly string[]): { plan?: string; files: string[] } {
        return turnFiles(this, spec, taskIds);
    }

    /** See handedTasks in implementRun/laneEnds.ts. */
    handedTasks(spec: DiscoveredSpec, taskIds: readonly string[]): HandedTask[] {
        return handedTasks(this, spec, taskIds);
    }
}
