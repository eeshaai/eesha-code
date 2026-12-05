import type { BackgroundAction, BackgroundItem } from "../../shared/chatMessages";
import { OUT_LINE_START } from "./words";
import type { Background } from "./Background";
import { arm, cancelWakeup, tick } from "./wakeups";
import { stopJob } from "./jobs";
import { spanText, whenText } from "./texts";

/*
 * What a chat shows and what happens to its background work when the person acts: the strip, the session list, sending, going back and deleting.
 */

// ---------------------------------------------------------------
// The strip and the chats
// ---------------------------------------------------------------

/** What the strip above a chat's message box shows: its AI wakeups waiting, then its jobs running. */
export function items(background: Background, chatId: string): BackgroundItem[] {

    if (!background.deps.on())
        return [];

    const wakeups = background.state.wakeups
        .filter(one => one.chatId === chatId && one.from === "ai")
        .sort((left, right) => left.due - right.due)
        .map((one): BackgroundItem => ({ id: one.id, kind: "wakeup", at: one.due, text: one.reason, detail: one.text }));

    const jobs = background.state.jobs
        .filter(one => one.chatId === chatId)
        .map((one): BackgroundItem => ({ id: one.id, kind: "job", at: one.startedAt, text: one.name, detail: `${one.command}\nin ${one.folder}` }));

    return [...wakeups, ...jobs];
}

/** For the session list: when a chat's next wakeup is due, and how many jobs run in it. Nothing: neither. */
export function later(background: Background, chatId: string): { next?: number; jobs: number } | undefined {

    if (!background.deps.on())
        return undefined;

    const dues = background.state.wakeups.filter(one => one.chatId === chatId && one.from === "ai").map(one => one.due);
    const jobs = background.state.jobs.filter(one => one.chatId === chatId).length;

    if (!dues.length && !jobs)
        return undefined;

    return { ...(dues.length ? { next: Math.min(...dues) } : {}), jobs };
}

/** A strip button. `output` answers with the job's output file, for the page to open. */
export function act(background: Background, chatId: string, action: BackgroundAction, id: string): { open?: string; problem?: string } {

    try {

        switch (action) {

            case "cancel":
                cancelWakeup(background, chatId, id, "you");
                return {};

            case "runNow": {

                const found = background.state.wakeups.find(one => one.id === id && one.chatId === chatId);

                if (!found)
                    return { problem: "That wakeup is not waiting any more." };

                found.due = background.now();
                background.save();
                tick(background);

                return {};
            }

            case "stop":
                stopJob(background, chatId, id, "you");
                return {};

            case "output": {

                const job = background.state.jobs.find(one => one.id === id && one.chatId === chatId);

                return job ? { open: job.log } : { problem: "That job is not running any more. Its end is in the chat." };
            }
        }

    } catch (error) {

        return { problem: (error as Error).message };
    }

    return {};
}

/**
 * The person sent a message in a chat: its AI may wake it again. With
 * background work out there, the time is kept: a wakeup set or a job
 * started before it says so when it comes - the message may have made
 * it useless.
 */
export function personSent(background: Background, chatId: string): void {

    let changed = false;

    if (background.state.chains[chatId] !== undefined) {

        delete background.state.chains[chatId];
        changed = true;
    }

    const out = background.state.wakeups.some(one => one.chatId === chatId) || background.state.jobs.some(one => one.chatId === chatId);

    if (out) {

        background.state.personAt[chatId] = background.now();
        changed = true;
    }
    else if (background.state.personAt[chatId] !== undefined) {

        // Nothing is out: whatever comes later is from after it.
        delete background.state.personAt[chatId];
        changed = true;
    }

    if (changed)
        background.save();
}

/**
 * The line under each message the person sends while background work
 * is out in the chat: its jobs running and its AI wakeups waiting. So
 * the AI knows of them even after its conversation was compacted, and
 * can stop or cancel what the message makes useless. Nothing: none is
 * out, or the flag is off.
 */
export function outLine(background: Background, chatId: string): string | undefined {

    if (!background.deps.on())
        return undefined;

    const now = background.now();

    const parts = [
        ...background.state.jobs
            .filter(one => one.chatId === chatId)
            .map(one => `job ${one.id} "${one.name}", running for ${spanText(now - one.startedAt)}`),
        ...background.state.wakeups
            .filter(one => one.chatId === chatId && one.from === "ai")
            .sort((left, right) => left.due - right.due)
            .map(one => `wakeup ${one.id} ${whenText(one.due, now)} (${one.reason})`)
    ];

    return parts.length ? `${OUT_LINE_START} ${parts.join("; ")}.` : undefined;
}

/**
 * A chat went back to before the person's message sent at `since`:
 * the AI wakeups set after it, and the jobs started after it, belong
 * to the part that left the chat. The wakeups are cancelled; the jobs
 * stop, and each says so in the chat. `lastKept`: when the person's
 * last message still in the chat was sent - see `personAt`.
 */
export function wentBack(background: Background, chatId: string, since: number, lastKept?: number): void {

    for (const job of background.state.jobs.filter(one => one.chatId === chatId && one.startedAt >= since)) {

        const running = background.running.get(job.id);

        if (running) {

            running.stoppedBy = "wentBack";
            background.runs.stop(job.id, running.runId);
        }
    }

    // The person's last message, when it was in the part that left:
    // their last one still in the chat (`lastKept`) takes its place.
    const person = background.state.personAt[chatId];

    if (person !== undefined && person >= since) {

        if (lastKept !== undefined && lastKept < since)
            background.state.personAt[chatId] = lastKept;
        else
            delete background.state.personAt[chatId];

        background.save();
    }

    const gone = background.state.wakeups.filter(one => one.chatId === chatId && one.from === "ai" && one.setAt >= since);

    if (!gone.length)
        return;

    background.state.wakeups = background.state.wakeups.filter(one => !gone.includes(one));
    background.save();

    background.deps.note(chatId, `${gone.length === 1 ? "A wakeup set" : `${gone.length} wakeups set`} after that message ${gone.length === 1 ? "was" : "were"} cancelled.`);
    background.deps.changed(chatId);
    arm(background);
}

/** A chat was deleted: its wakeups go, and its jobs stop. */
export function chatGone(background: Background, chatId: string): void {

    for (const job of background.state.jobs.filter(one => one.chatId === chatId)) {

        const running = background.running.get(job.id);

        if (running) {

            running.stoppedBy = "deleted";
            background.runs.stop(job.id, running.runId);
        }
    }

    const before = background.state.wakeups.length;

    background.state.wakeups = background.state.wakeups.filter(one => one.chatId !== chatId);
    background.state.jobs = background.state.jobs.filter(one => one.chatId !== chatId);

    const kept = background.state.chains[chatId] !== undefined || background.state.personAt[chatId] !== undefined;

    delete background.state.chains[chatId];
    delete background.state.personAt[chatId];

    if (before !== background.state.wakeups.length || kept)
        background.save();

    arm(background);
}
