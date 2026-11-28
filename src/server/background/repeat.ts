import type { Schedule } from "./backgroundStore";

/*
 * When a schedule runs: on the days it names, at its time, on this
 * computer's clock. Worked out with the computer's own calendar, so a
 * change to or from summer time moves nothing: 09:00 stays 09:00.
 */

/** The day names, Sunday first - the order `Schedule.days` counts in. */
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** "HH:MM" as hours and minutes, or nothing when it is not a time of day. */
export function timeOfDay(text: string): { hours: number; minutes: number } | undefined {

    const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());

    if (!match)
        return undefined;

    const hours = Number(match[1]);
    const minutes = Number(match[2]);

    return hours <= 23 && minutes <= 59 ? { hours, minutes } : undefined;
}

/** That day's run of the schedule, epoch ms - the day of `day`, at the schedule's time. */
function runOn(day: Date, at: { hours: number; minutes: number }): number {

    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), at.hours, at.minutes, 0, 0).getTime();
}

/** The first run after `after`, epoch ms. Nothing for a schedule with no days or no valid time. */
export function nextRun(schedule: Pick<Schedule, "days" | "time">, after: number): number | undefined {

    const at = timeOfDay(schedule.time);

    if (!at || !schedule.days.length)
        return undefined;

    const start = new Date(after);

    // Today, then each next day: one of the next eight has a run.
    for (let step = 0; step <= 7; step++) {

        const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + step);

        if (!schedule.days.includes(day.getDay()))
            continue;

        const run = runOn(day, at);

        if (run > after)
            return run;
    }

    return undefined;
}

/** The latest run in (`from`, `to`], epoch ms - a run that was due between the two. Nothing when none was. */
export function dueRun(schedule: Pick<Schedule, "days" | "time">, from: number, to: number): number | undefined {

    const next = nextRun(schedule, from);

    if (next === undefined || next > to)
        return undefined;

    // The latest one up to `to`, so a server that was off for days runs it once, not once per day.
    let latest = next;

    for (let run = nextRun(schedule, latest); run !== undefined && run <= to; run = nextRun(schedule, run))
        latest = run;

    return latest;
}

/** "weekdays at 09:00", "Mon, Wed at 18:30", "every day at 07:00". */
export function scheduleWhen(schedule: Pick<Schedule, "days" | "time">): string {

    const days = [...schedule.days].sort((left, right) => left - right);
    const key = days.join(",");

    const named = key === "0,1,2,3,4,5,6" ? "every day"
        : key === "1,2,3,4,5" ? "weekdays"
            : key === "0,6" ? "weekends"
                : days.map(day => DAY_NAMES[day]!.slice(0, 3)).join(", ");

    return `${named} at ${schedule.time}`;
}
