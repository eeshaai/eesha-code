import { logger } from "../../core/logging/logger";
import type { BackgroundAction, BackgroundItem } from "../../shared/chatMessages";
import { CommandRuns, type Shell } from "../commands";
import { type BackgroundState, type JobRecord, readBackground, type Schedule, type Wakeup, writeBackground } from "./backgroundStore";
import { AUTOMATIC_HEADER, OUT_LINE_START } from "./words";
import { jobPart } from "./jobs";
import { tick } from "./wakeups";
import { call, tools } from "./tools";
import { act, chatGone, items, later, outLine, personSent, wentBack } from "./chatEvents";
import { nextOf, removeSchedule, runScheduleNow, saveSchedule, schedules } from "./schedules";

export { dueTime, whenText, stampText, spanText, lastLines, withOldNews, wakeupText, jobEndText } from "./texts";



/*
 * Background work: a chat woken later, and commands that run on after
 * the turn that started them. Only with the `backgroundTasks` feature
 * flag on.
 *
 * Three ways a chat or a workspace gets a message nobody typed just then:
 *
 * 1. A wakeup. The AI calls `wakeup_set`: at the time it gives, the
 *    message it wrote is sent into its own chat as a new turn.
 * 2. A job. The AI calls `job_start`: the command runs here, in one of
 *    the chat's folders, and when it ends the chat is sent its exit code
 *    and last lines. Nothing is spent while it runs.
 * 3. A schedule. The person sets one on a workspace: on its days at its
 *    time, a new session starts in that workspace with its message.
 *
 * A wakeup or a job's end is sent only when the chat is free: while a
 * turn runs, it waits, and is tried again every {@link RETRY_MS}. One
 * that is sent more than a minute late says so in its line - after the
 * chat was busy, or when the server was not running at the time and has
 * just started.
 *
 * Limits, so nobody's credits go on a loop with nobody watching: a wakeup
 * from 1 minute to 7 days ahead, at most 5 waiting and 3 jobs running in
 * a chat, and at most {@link CHAIN_LIMIT} wakeups sent in a row with no
 * message from the person - the next one is not sent, and the person is
 * told.
 *
 * Jobs end with the server. The next start says in each one's chat that
 * it did not finish, and does not wake the chat.
 */

/** Wakeups sent in a row with no message from the person, before the next is held back. */
export const CHAIN_LIMIT = 10;

export const MIN_DELAY_MS = 60_000;

export const MAX_DELAY_MS = 7 * 24 * 60 * 60_000;

/** AI wakeups waiting in one chat at once. */
export const WAKEUPS_PER_CHAT = 5;

/** Jobs running in one chat at once. */
export const JOBS_PER_CHAT = 3;

/** How often a wakeup waiting for its chat's turn to end is tried again. */
export const RETRY_MS = 30_000;

/** Sent later than this after it was due: its line says so. */
export const LATE_MS = 60_000;

/** The longest a timer is set for - so a changed computer clock is caught within the hour. */
export const LONGEST_TIMER_MS = 60 * 60_000;

/** The longest message or command taken. */
export const TEXT_LIMIT = 8000;

export const REASON_LIMIT = 200;

/** How much of a job's output is kept in its file. */
export const LOG_LIMIT = 10 * 1024 * 1024;

/** The lines of a job's output its chat is sent when it ends. */
export const END_LINES = 40;

// The words in front of Eesha Code's own text - see words.ts.
export { AUTOMATIC_HEADER, OUT_LINE_START };

/** The names of the AI's tools, all of them - see {@link Background.tools}. */
export const BACKGROUND_TOOLS = ["wakeup_set", "wakeup_list", "wakeup_cancel", "job_start", "job_list", "job_output", "job_stop"] as const;

/** What a command check says - our permission check, as the session's own shell gets it. */
export type CommandVerdict = { verdict: "allow" } | { verdict: "deny"; reason: string } | { verdict: "ask" };

/** The chat a tool call comes from. */
export interface BackgroundCaller {

    chatId: string;

    /** Nobody answers this chat - an evaluation's variant. Every tool is refused. */
    unattended: boolean;

    /** Asks in the tab showing the chat. False with no such tab, or a no. */
    ask(question: { connector: string; tool: string; text: string }): Promise<boolean>;

    /** The chat's folders, its working folder first: where a job may run. */
    folders(): string[];

    /** Our permission check on a command run in `folder`, the same as for the session's own shell. */
    checkCommand(command: string, folder: string): CommandVerdict | Promise<CommandVerdict>;
}

/** What background work needs from the server around it. */
export interface BackgroundDeps {

    /** ~/.eesha/background.json */
    file: string;

    /** The `backgroundTasks` feature flag. */
    on(): boolean;

    /** `eesha.askBeforeWakeups` - see settings.ts. */
    askFirst(): boolean;

    /**
     * Sends `text` into a chat as a new turn, marked as Eesha Code's own
     * message, not the person's: the thread draws `line` in its place,
     * with an Output button for `file`. `from`: whose it is - the AI's
     * wakeup or a job's end. "busy": a turn runs there - nothing was
     * sent. "gone": the chat is not there any more.
     */
    wake(chatId: string, line: string, text: string, from: Wakeup["from"], file?: string): "sent" | "busy" | "gone";

    /** A line across a chat's thread, with no turn. */
    note(chatId: string, text: string): void;

    /** A chat's wakeups or jobs changed - its strip and the session list are drawn again. Nothing: a schedule changed. */
    changed(chatId: string | undefined): void;

    /** Something the person should hear even with no tab open. */
    alert(title: string, text: string): void;

    /** A new session in the schedule's workspace, sent its message with `line` above it. */
    startSchedule(schedule: Schedule, line: string): Promise<{ chatId: string } | { problem: string }>;

    /** The folder a chat's job output goes in - inside its scratch folder, so its agent may read it. */
    jobFolder(chatId: string): string;

    /** The shell a job runs in. Nothing: none on this machine. */
    shell(): Shell | undefined;

    /** Injected so a test can pin the clock. */
    now?(): number;

    /** Where job scripts are written. */
    scriptFolder?: string;
}

/** A job running now, beside its saved record. */
interface Running {

    /** The command runner's own id for it. */
    runId: string;

    bytes: number;

    /**
     * Who or what stopped it: then its end wakes nobody. "flagOff": the
     * feature flag was turned off. "wentBack": the chat went back to
     * before the message it was started after. "deleted": its chat was.
     */
    stoppedBy?: "the AI" | "you" | "flagOff" | "wentBack" | "deleted";
}

/** The line a stopped job leaves in its chat. Nothing: its chat was deleted. */
export function stoppedText(job: JobRecord, by: NonNullable<Running["stoppedBy"]>, ran: string): string | undefined {

    switch (by) {

        case "deleted": return undefined;
        case "flagOff": return `Background job "${job.name}" stopped after ${ran}: background work was turned off (the backgroundTasks feature flag).`;
        case "wentBack": return `Background job "${job.name}" stopped after ${ran}: it was started after the message you went back to.`;
        default: return `Background job "${job.name}" stopped by ${by} after ${ran}.`;
    }
}

/** A tool as MCP lists it. */
export interface BackgroundTool {

    name: string;

    description: string;

    inputSchema: Record<string, unknown>;
}

export class Background {

    state: BackgroundState;

    timer?: ReturnType<typeof setTimeout>;

    closing = false;

    readonly running = new Map<string, Running>();

    readonly runs: CommandRuns;

    constructor(readonly deps: BackgroundDeps) {

        this.state = readBackground(deps.file);
        this.runs = new CommandRuns((jobId, _runId, part) => jobPart(this, jobId, part), deps.scriptFolder);
    }

    now(): number {

        return this.deps.now?.() ?? Date.now();
    }

    /**
     * The server has started. A job saved from the run before did not
     * finish: its chat is told, and not woken. Then whatever is due now is
     * sent - late, and saying so.
     */
    start(): void {

        const left = this.state.jobs;

        if (left.length) {

            this.state.jobs = [];
            this.save();

            for (const job of left) {

                this.deps.note(job.chatId, `Background job "${job.name}" stopped because Eesha Code stopped. It did not finish. What it printed is in ${job.log}.`);
                this.deps.changed(job.chatId);
            }
        }

        tick(this);
    }

    /**
     * The flag or the settings changed, or a chat's turn is over: what is
     * due is looked at again. With the flag off, the jobs still running
     * stop: nothing could show them or stop them any more.
     */
    refresh(): void {

        if (!this.deps.on())
            for (const [id, running] of [...this.running]) {

                running.stoppedBy = "flagOff";
                this.runs.stop(id, running.runId);
            }

        tick(this);
    }

    /** The server is stopping: no timer, and every job stops. Their records stay, so the next start can say so. */
    close(): void {

        this.closing = true;

        clearTimeout(this.timer);
        this.timer = undefined;

        this.runs.stopAll();
    }

    /** How many jobs run now, in every chat. A restart or an upgrade would stop them. */
    jobsRunning(): number {

        return this.running.size;
    }

    // ---------------------------------------------------------------
    // The AI's tools
    // ---------------------------------------------------------------

    /** Whether a tool name is one of these. */
    owns(name: string): boolean {

        return (BACKGROUND_TOOLS as readonly string[]).includes(name);
    }

    /** See tools in tools.ts. */
    tools(): BackgroundTool[] {
        return tools(this);
    }

    /** See call in tools.ts. */
    call(name: string, args: unknown, caller: BackgroundCaller): Promise<{ text: string; isError?: boolean }> {
        return call(this, name, args, caller);
    }

    /** See items in chatEvents.ts. */
    items(chatId: string): BackgroundItem[] {
        return items(this, chatId);
    }

    /** See later in chatEvents.ts. */
    later(chatId: string): { next?: number; jobs: number } | undefined {
        return later(this, chatId);
    }

    /** See act in chatEvents.ts. */
    act(chatId: string, action: BackgroundAction, id: string): { open?: string; problem?: string } {
        return act(this, chatId, action, id);
    }

    /** See personSent in chatEvents.ts. */
    personSent(chatId: string): void {
        return personSent(this, chatId);
    }

    /** See outLine in chatEvents.ts. */
    outLine(chatId: string): string | undefined {
        return outLine(this, chatId);
    }

    /** See wentBack in chatEvents.ts. */
    wentBack(chatId: string, since: number, lastKept?: number): void {
        return wentBack(this, chatId, since, lastKept);
    }

    /** See chatGone in chatEvents.ts. */
    chatGone(chatId: string): void {
        return chatGone(this, chatId);
    }

    /** See schedules in schedules.ts. */
    schedules(workspace: string): Schedule[] {
        return schedules(this, workspace);
    }

    /** See nextOf in schedules.ts. */
    nextOf(schedule: Schedule): number | undefined {
        return nextOf(this, schedule);
    }

    /** See saveSchedule in schedules.ts. */
    saveSchedule(schedule: Omit<Schedule, "madeAt" | "last">): void {
        return saveSchedule(this, schedule);
    }

    /** See removeSchedule in schedules.ts. */
    removeSchedule(id: string): boolean {
        return removeSchedule(this, id);
    }

    /** See runScheduleNow in schedules.ts. */
    runScheduleNow(id: string): Promise<{ chatId: string } | { problem: string }> {
        return runScheduleNow(this, id);
    }

    save(): void {

        try {

            writeBackground(this.deps.file, this.state);

        } catch (error) {

            logger.warning(`Eesha Code: could not save background work. ${(error as Error).message}`);
        }
    }
}
