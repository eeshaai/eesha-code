import * as crypto from "crypto";

import type { ScheduleView } from "../protocol";
import type { Schedule } from "./backgroundStore";
import { scheduleWhen, timeOfDay } from "./repeat";

/*
 * A workspace's schedules as the page shows and sends them - see
 * `API.schedules`. The checks of a schedule sent from the page are here,
 * so the route only finds the workspace and the runtimes.
 */

const NAME_LIMIT = 80;

const TEXT_LIMIT = 8000;

/** A schedule as its page row shows it. `next`: when it runs next, epoch ms - none when it is off. */
export function scheduleView(schedule: Schedule, next: number | undefined): ScheduleView {

    return {
        id: schedule.id,
        name: schedule.name,
        text: schedule.text,
        ...(schedule.runtime ? { runtime: schedule.runtime } : {}),
        ...(schedule.model ? { model: schedule.model } : {}),
        days: [...schedule.days],
        time: schedule.time,
        on: schedule.on,
        ...(schedule.sharedFolder ? { sharedFolder: true as const } : {}),
        when: scheduleWhen(schedule),
        ...(next !== undefined ? { next } : {}),
        ...(schedule.last ? { last: { ...schedule.last } } : {})
    };
}

/**
 * The schedule a page sent, checked: its fields, the workspace it is for,
 * and the runtime when one is picked. `known`: the ids of the schedules
 * there are - a sent id must be one of them. `runtimes`: the runtime ids
 * on offer.
 */
export function scheduleProblem(
    sent: unknown,
    workspace: string,
    known: readonly string[],
    runtimes: readonly string[]
): { schedule: Omit<Schedule, "madeAt" | "last"> } | { problem: string } {

    if (!sent || typeof sent !== "object" || Array.isArray(sent))
        return { problem: "Send the schedule." };

    const value = sent as Record<string, unknown>;

    const id = typeof value.id === "string" && value.id ? value.id : undefined;

    if (id && !known.includes(id))
        return { problem: "That schedule is not here any more. Close the window and open it again." };

    const name = typeof value.name === "string" ? value.name.replace(/\s+/g, " ").trim() : "";

    if (!name)
        return { problem: "Give the schedule a name." };

    if (name.length > NAME_LIMIT)
        return { problem: `The name is too long: at most ${NAME_LIMIT} characters.` };

    const text = typeof value.text === "string" ? value.text.trim() : "";

    if (!text)
        return { problem: "Write the message the new session is sent." };

    if (text.length > TEXT_LIMIT)
        return { problem: `The message is too long: at most ${TEXT_LIMIT} characters.` };

    const days = Array.isArray(value.days) ? [...new Set(value.days)] : [];

    if (!days.length || days.some(day => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 6))
        return { problem: "Pick at least one day." };

    const at = typeof value.time === "string" ? timeOfDay(value.time) : undefined;

    if (!at)
        return { problem: "Give the time as HH:MM, like 09:00." };

    const runtime = typeof value.runtime === "string" && value.runtime ? value.runtime : undefined;
    const model = runtime && typeof value.model === "string" && value.model && value.model !== "auto" ? value.model : undefined;

    if (runtime && !runtimes.includes(runtime))
        return { problem: `${runtime} is not a runtime Eesha Code offers now.` };

    return {
        schedule: {
            id: id ?? `s-${crypto.randomBytes(4).toString("hex")}`,
            workspace,
            name,
            text,
            ...(runtime ? { runtime } : {}),
            ...(model ? { model } : {}),
            days: (days as number[]).sort((left, right) => left - right),
            time: `${String(at.hours).padStart(2, "0")}:${String(at.minutes).padStart(2, "0")}`,
            on: value.on !== false,
            ...(value.sharedFolder === true ? { sharedFolder: true as const } : {})
        }
    };
}
