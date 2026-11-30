import * as fs from "fs";

import { logger } from "../../core/logging/logger";
import { writeAtomic } from "../paths";

/*
 * What background work is saved, in ~/.eesha/background.json:
 *
 *   wakeups    messages waiting to be sent into a chat at a set time -
 *              one the AI set, or the end of a job that was waiting
 *              for its chat to be free
 *   jobs       the commands running in the background now - kept so a
 *              start after a stop or a crash can say in their chats
 *              that they did not finish
 *   chains     per chat, how many wakeups were sent in a row with no
 *              message from the person
 *   personAt   per chat, when the person last sent a message while
 *              background work was out there - a wakeup or a job's end
 *              from before it says so
 *   schedules  the repeating schedules of the workspaces
 *
 * One file for all of them: they are read together when the server starts
 * and are small. A file that is not valid is put aside as
 * `background.json.bad` rather than written over, so nothing in it is
 * lost to a typo.
 */

/** A message waiting to be sent into a chat. */
export interface Wakeup {

    id: string;

    chatId: string;

    /** When it is due, epoch ms. */
    due: number;

    /** What is sent into the chat, as written. */
    text: string;

    /** One line for the person: the strip and the thread show it. */
    reason: string;

    /** The AI set it, or a job ended and its chat was busy then. */
    from: "ai" | "job";

    /** When it was set, epoch ms. Going back to before this cancels an AI wakeup. */
    setAt: number;

    /** A job's end: the file with everything it printed - the thread's Output button opens it. */
    file?: string;

    /** A job's end: when the job started, epoch ms. A message from the person after this makes it old news. */
    startedAt?: number;
}

/** A command running in the background for a chat. */
export interface JobRecord {

    id: string;

    chatId: string;

    /** What the strip and the AI call it. */
    name: string;

    command: string;

    /** Where it runs: one of the chat's folders. */
    folder: string;

    /** Everything it printed: a file in the chat's scratch folder, so the agent may read it. */
    log: string;

    startedAt: number;
}

/** A schedule of a workspace: on these days at this time, a new session starts there with this message. */
export interface Schedule {

    id: string;

    /** The workspace's key. */
    workspace: string;

    /** What the list calls it. */
    name: string;

    /** The message the new session is sent. */
    text: string;

    /** The runtime and model picked for it. None: the workspace's own, as a new session there gets. */
    runtime?: string;

    model?: string;

    /** 0 is Sunday, 6 is Saturday. At least one. */
    days: number[];

    /** "HH:MM", 24-hour, on this computer's clock. */
    time: string;

    /** Off: kept, but never runs. */
    on: boolean;

    /**
     * In a workspace with its own worktree: each run works in the work
     * item's folder. Unset: each run gets a session branch of its own.
     */
    sharedFolder?: true;

    /** When it was made or last changed, epoch ms. A run is never due before this. */
    madeAt: number;

    /** The last run: when, the session it started, or why it did not start. */
    last?: { at: number; chatId?: string; problem?: string };
}

export interface BackgroundState {

    wakeups: Wakeup[];

    jobs: JobRecord[];

    chains: Record<string, number>;

    /** Per chat, epoch ms - see the note at the top. */
    personAt: Record<string, number>;

    schedules: Schedule[];
}

export function emptyState(): BackgroundState {

    return { wakeups: [], jobs: [], chains: {}, personAt: {}, schedules: [] };
}

/** The saved state. A missing file is an empty one; one that is not valid is put aside, and an empty one used. */
export function readBackground(file: string): BackgroundState {

    let text: string;

    try {

        text = fs.readFileSync(file, "utf8");

    } catch {

        return emptyState();
    }

    try {

        return stateFrom(JSON.parse(text));

    } catch (error) {

        logger.warning(`Eesha Code: ${file} is not valid (${(error as Error).message}). It is kept as ${file}.bad and background work starts empty.`);

        try {

            fs.renameSync(file, `${file}.bad`);

        } catch {

            // Left where it is - the next save writes over it.
        }

        return emptyState();
    }
}

export function writeBackground(file: string, state: BackgroundState): void {

    writeAtomic(file, `${JSON.stringify(state, undefined, 2)}\n`);
}

/** The state in a file's JSON. Throws on anything that does not fit, so the file is put aside whole. */
export function stateFrom(json: unknown): BackgroundState {

    if (!json || typeof json !== "object" || Array.isArray(json))
        throw new Error("not an object");

    const value = json as Record<string, unknown>;

    return {
        wakeups: listOf(value.wakeups, "wakeups").map(wakeupFrom),
        jobs: listOf(value.jobs, "jobs").map(jobFrom),
        chains: chainsFrom(value.chains),
        personAt: timesFrom(value.personAt),
        schedules: listOf(value.schedules, "schedules").map(scheduleFrom)
    };
}

/** `personAt`: a time per chat. One that is not a time is left out. Missing from a file written before it. */
function timesFrom(value: unknown): Record<string, number> {

    if (value === undefined)
        return {};

    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("personAt must be an object");

    const times: Record<string, number> = {};

    for (const [chatId, at] of Object.entries(value as Record<string, unknown>))
        if (typeof at === "number" && Number.isFinite(at) && at > 0)
            times[chatId] = at;

    return times;
}

function listOf(value: unknown, name: string): Record<string, unknown>[] {

    if (value === undefined)
        return [];

    if (!Array.isArray(value) || value.some(one => !one || typeof one !== "object" || Array.isArray(one)))
        throw new Error(`${name} must be a list of objects`);

    return value as Record<string, unknown>[];
}

function text(value: Record<string, unknown>, key: string): string {

    const found = value[key];

    if (typeof found !== "string")
        throw new Error(`${key} must be text`);

    return found;
}

function time(value: Record<string, unknown>, key: string): number {

    const found = value[key];

    if (typeof found !== "number" || !Number.isFinite(found))
        throw new Error(`${key} must be a number`);

    return found;
}

function wakeupFrom(value: Record<string, unknown>): Wakeup {

    const from = value.from;

    if (from !== "ai" && from !== "job")
        throw new Error("a wakeup's from must be \"ai\" or \"job\"");

    if (value.file !== undefined && typeof value.file !== "string")
        throw new Error("a wakeup's file must be text");

    return {
        id: text(value, "id"), chatId: text(value, "chatId"), due: time(value, "due"),
        text: text(value, "text"), reason: text(value, "reason"), from, setAt: time(value, "setAt"),
        ...(typeof value.file === "string" ? { file: value.file } : {}),
        ...(value.startedAt !== undefined ? { startedAt: time(value, "startedAt") } : {})
    };
}

function jobFrom(value: Record<string, unknown>): JobRecord {

    return {
        id: text(value, "id"), chatId: text(value, "chatId"), name: text(value, "name"), command: text(value, "command"),
        folder: text(value, "folder"), log: text(value, "log"), startedAt: time(value, "startedAt")
    };
}

function chainsFrom(value: unknown): Record<string, number> {

    if (value === undefined)
        return {};

    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("chains must be an object");

    const chains: Record<string, number> = {};

    for (const [chatId, count] of Object.entries(value as Record<string, unknown>))
        if (typeof count === "number" && Number.isInteger(count) && count > 0)
            chains[chatId] = count;

    return chains;
}

function scheduleFrom(value: Record<string, unknown>): Schedule {

    const days = value.days;

    if (!Array.isArray(days) || days.some(day => !Number.isInteger(day) || day < 0 || day > 6))
        throw new Error("a schedule's days must be a list of 0 to 6");

    if (typeof value.on !== "boolean")
        throw new Error("a schedule's on must be true or false");

    const last = value.last;

    if (last !== undefined && (!last || typeof last !== "object" || typeof (last as { at?: unknown }).at !== "number"))
        throw new Error("a schedule's last must have at");

    const lastRun = last as { at: number; chatId?: unknown; problem?: unknown } | undefined;

    return {
        id: text(value, "id"),
        workspace: text(value, "workspace"),
        name: text(value, "name"),
        text: text(value, "text"),
        ...(typeof value.runtime === "string" && value.runtime ? { runtime: value.runtime } : {}),
        ...(typeof value.model === "string" && value.model ? { model: value.model } : {}),
        days: [...new Set(days as number[])].sort((left, right) => left - right),
        time: text(value, "time"),
        on: value.on,
        madeAt: time(value, "madeAt"),
        ...(value.sharedFolder === true ? { sharedFolder: true as const } : {}),
        ...(lastRun
            ? {
                last: {
                    at: lastRun.at,
                    ...(typeof lastRun.chatId === "string" ? { chatId: lastRun.chatId } : {}),
                    ...(typeof lastRun.problem === "string" ? { problem: lastRun.problem } : {})
                }
            }
            : {})
    };
}
