import { text, ToolError } from "../connectors/tools";
import { type Wakeup } from "./backgroundStore";
import { dueRun, nextRun } from "./repeat";
import { CHAIN_LIMIT, LATE_MS, LONGEST_TIMER_MS, MAX_DELAY_MS, MIN_DELAY_MS, RETRY_MS, TEXT_LIMIT, type Background, type BackgroundCaller } from "./Background";
import { dueTime, lastPoint, newId, oneLine, wakeupText, whenText, withOldNews } from "./texts";
import { wakeupProblem } from "./tools";
import { runSchedule } from "./schedules";

/*
 * AI wakeups: setting, listing and cancelling them, and the timer that sends what is due.
 */

export async function setWakeup(background: Background, input: Record<string, unknown>, caller: BackgroundCaller): Promise<string> {

    const message = text(input, "message", true).trim();
    const reason = oneLine(text(input, "reason", true));

    if (!message)
        throw new ToolError("Give message: what this chat is sent at that time.");

    if (message.length > TEXT_LIMIT)
        throw new ToolError(`message is too long: at most ${TEXT_LIMIT} characters.`);

    if (!reason)
        throw new ToolError("Give reason: one short line for the person.");

    const now = background.now();
    const due = dueTime(input, now);

    if (due - now < MIN_DELAY_MS - 1000)
        throw new ToolError("A wakeup must be at least 1 minute ahead.");

    if (due - now > MAX_DELAY_MS)
        throw new ToolError("A wakeup can be at most 7 days ahead.");

    const before = wakeupProblem(background, caller.chatId);

    if (before)
        throw new ToolError(before);

    if (background.deps.askFirst()) {

        if (!await caller.ask({
            connector: "Wakeups",
            tool: "wakeup_set",
            text: `The AI wants to wake this chat ${whenText(due, now)} and send it this message:\n\n${message}`
        }))
            throw new ToolError("Refused: the person did not allow this wakeup, or no tab shows this chat to ask in.");

        const after = wakeupProblem(background, caller.chatId);

        if (after)
            throw new ToolError(after);
    }

    const wakeup: Wakeup = { id: newId("w"), chatId: caller.chatId, due, text: message, reason, from: "ai", setAt: now };

    background.state.wakeups.push(wakeup);
    background.save();

    background.deps.note(caller.chatId, `Wakeup set for ${whenText(due, now)}: ${reason}`);
    background.deps.changed(caller.chatId);
    arm(background);

    return `Wakeup ${wakeup.id} set for ${whenText(due, now)} (${new Date(due).toISOString()}). Your turn can end now: this chat is sent your message then.`;
}

export function listWakeups(background: Background, chatId: string): string {

    const now = background.now();
    const mine = background.state.wakeups.filter(one => one.chatId === chatId && one.from === "ai").sort((left, right) => left.due - right.due);

    if (!mine.length)
        return "This chat has no wakeups waiting.";

    return mine.map(one => `${one.id} - ${whenText(one.due, now)} - ${one.reason}\n  message: ${one.text}`).join("\n");
}

export function cancelWakeup(background: Background, chatId: string, id: string, by = "the AI"): string {

    const found = background.state.wakeups.find(one => one.id === id && one.chatId === chatId && one.from === "ai");

    if (!found)
        throw new ToolError(`This chat has no wakeup ${id} waiting.`);

    background.state.wakeups = background.state.wakeups.filter(one => one !== found);
    background.save();

    background.deps.note(chatId, `Wakeup cancelled by ${by}: ${found.reason}`);
    background.deps.changed(chatId);
    arm(background);

    return `Wakeup ${id} cancelled.`;
}

// ---------------------------------------------------------------
// The clock
// ---------------------------------------------------------------

/** Sends what is due, then sets the timer for what is next. */
export function tick(background: Background): void {

    if (background.closing)
        return;

    if (!background.deps.on())
        return arm(background);

    const now = background.now();
    const tried = new Set<string>();
    const touched = new Set<string>();

    for (const wakeup of [...background.state.wakeups].sort((left, right) => left.due - right.due)) {

        if (wakeup.due > now)
            break;

        // One per chat each time: once sent, the chat is busy with it.
        if (tried.has(wakeup.chatId))
            continue;

        tried.add(wakeup.chatId);

        const chain = background.state.chains[wakeup.chatId] ?? 0;

        if (wakeup.from === "ai" && chain >= CHAIN_LIMIT) {

            drop(background, wakeup, touched);

            const why = `this chat was woken ${CHAIN_LIMIT} times in a row with no message from you. Send a message to let its AI wake it again.`;

            background.deps.note(wakeup.chatId, `Wakeup not sent (${wakeup.reason}): ${why}`);
            background.deps.alert("A wakeup was not sent", `${wakeup.reason} - ${why}`);

            continue;
        }

        const result = background.deps.wake(
            wakeup.chatId,
            lineOf(background, wakeup, now),
            withOldNews(wakeup, wakeup.from === "ai" ? wakeupText(wakeup, now) : wakeup.text, background.state.personAt[wakeup.chatId]),
            wakeup.from,
            wakeup.file);

        if (result === "busy")
            continue;

        drop(background, wakeup, touched);

        if (result === "sent")
            background.state.chains[wakeup.chatId] = chain + 1;
    }

    for (const schedule of background.state.schedules) {

        if (!schedule.on)
            continue;

        const due = dueRun(schedule, lastPoint(schedule), now);

        if (due !== undefined)
            void runSchedule(background, schedule, due);
    }

    if (touched.size)
        background.save();

    for (const chatId of touched)
        background.deps.changed(chatId);

    arm(background);
}

export function drop(background: Background, wakeup: Wakeup, touched: Set<string>): void {

    background.state.wakeups = background.state.wakeups.filter(one => one !== wakeup);
    touched.add(wakeup.chatId);
}

/** The line the thread shows above a wakeup's message. */
export function lineOf(background: Background, wakeup: Wakeup, now: number): string {

    const late = now - wakeup.due > LATE_MS;

    if (wakeup.from === "job")
        return late ? `${wakeup.reason} (${whenText(wakeup.due, now)}).` : `${wakeup.reason}.`;

    return `Wakeup set by the AI ${whenText(wakeup.setAt, now)}: ${wakeup.reason}${late ? ` (it was due ${whenText(wakeup.due, now)})` : ""}`;
}

/** One timer, for the next thing due. Something due already waits for its chat: tried again in {@link RETRY_MS}. */
export function arm(background: Background): void {

    clearTimeout(background.timer);
    background.timer = undefined;

    if (background.closing || !background.deps.on())
        return;

    const now = background.now();

    const dues = [
        ...background.state.wakeups.map(one => one.due),
        ...background.state.schedules.filter(one => one.on).map(one => nextRun(one, Math.max(lastPoint(one), now)))
    ].filter((one): one is number => one !== undefined);

    if (!dues.length)
        return;

    const next = Math.min(...dues);
    const wait = next <= now ? RETRY_MS : Math.min(next - now, LONGEST_TIMER_MS);

    background.timer = setTimeout(() => tick(background), wait);

    // Never what keeps the process alive.
    background.timer.unref?.();
}
