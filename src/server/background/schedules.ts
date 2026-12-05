import { type Schedule } from "./backgroundStore";
import { nextRun, scheduleWhen } from "./repeat";
import { LATE_MS, type Background } from "./Background";
import { arm } from "./wakeups";
import { whenText } from "./texts";

/*
 * A workspace's schedules: listing, saving, removing and running them.
 */

// ---------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------

/** A workspace's schedules, oldest first. */
export function schedules(background: Background, workspace: string): Schedule[] {

    return background.state.schedules.filter(one => one.workspace === workspace).map(one => ({ ...one, days: [...one.days] }));
}

/** When a schedule runs next. Nothing: it is off, or the flag is. */
export function nextOf(background: Background, schedule: Schedule): number | undefined {

    return schedule.on && background.deps.on() ? nextRun(schedule, Math.max(background.now(), schedule.madeAt)) : undefined;
}

/** Adds a schedule, or replaces the one with its id. Checked by the caller. */
export function saveSchedule(background: Background, schedule: Omit<Schedule, "madeAt" | "last">): void {

    const now = background.now();
    const old = background.state.schedules.find(one => one.id === schedule.id);
    const kept: Schedule = { ...schedule, days: [...schedule.days].sort((left, right) => left - right), madeAt: now, ...(old?.last ? { last: old.last } : {}) };

    background.state.schedules = old
        ? background.state.schedules.map(one => one === old ? kept : one)
        : [...background.state.schedules, kept];

    background.save();
    background.deps.changed(undefined);
    arm(background);
}

export function removeSchedule(background: Background, id: string): boolean {

    const before = background.state.schedules.length;

    background.state.schedules = background.state.schedules.filter(one => one.id !== id);

    if (before === background.state.schedules.length)
        return false;

    background.save();
    background.deps.changed(undefined);
    arm(background);

    return true;
}

/** Runs a schedule now, from its Run now button. */
export async function runScheduleNow(background: Background, id: string): Promise<{ chatId: string } | { problem: string }> {

    const schedule = background.state.schedules.find(one => one.id === id);

    if (!schedule)
        return { problem: "That schedule is not here any more." };

    return runSchedule(background, schedule, undefined);
}

/** `due`: the time it was due, when it runs because it was due. */
export async function runSchedule(background: Background, schedule: Schedule, due: number | undefined): Promise<{ chatId: string } | { problem: string }> {

    const now = background.now();
    const late = due !== undefined && now - due > LATE_MS ? ` It was due ${whenText(due, now)}.` : "";
    const line = due === undefined
        ? `Started by schedule "${schedule.name}" (${scheduleWhen(schedule)}) - Run now.`
        : `Started by schedule "${schedule.name}" (${scheduleWhen(schedule)}).${late}`;

    // Marked before it starts, so a second tick never runs it twice.
    schedule.last = { at: now };
    background.save();

    let started: { chatId: string } | { problem: string };

    try {

        started = await background.deps.startSchedule(schedule, line);

    } catch (error) {

        started = { problem: (error as Error).message };
    }

    const found = background.state.schedules.find(one => one.id === schedule.id);

    if (found) {

        found.last = { at: now, ...("chatId" in started ? { chatId: started.chatId } : { problem: started.problem }) };
        background.save();
    }

    background.deps.changed(undefined);

    if ("problem" in started)
        background.deps.alert(`Schedule "${schedule.name}" did not start`, started.problem);

    return started;
}
