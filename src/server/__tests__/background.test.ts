// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { findShells } from "../commands";
import { AUTOMATIC_HEADER, Background, type BackgroundCaller, type BackgroundDeps, CHAIN_LIMIT, dueTime, JOBS_PER_CHAT, lastLines, OUT_LINE_START, spanText, WAKEUPS_PER_CHAT } from "../background/Background";
import { emptyState, readBackground, type Schedule, stateFrom, writeBackground } from "../background/backgroundStore";
import { noticeCommand, toastScript } from "../background/desktopNotice";
import { dueRun, nextRun, scheduleWhen, timeOfDay } from "../background/repeat";
import { scheduleProblem, scheduleView } from "../background/scheduleApi";
import { BACKGROUND_NOTE } from "../instructions";

/*
 * Background work: wakeups the AI sets, jobs that wake the chat when
 * they end, and a workspace's schedules - with the clock pinned, and one
 * real job run in this machine's shell.
 */

const MINUTE = 60_000;

function folder(): string {

    return fs.mkdtempSync(path.join(os.tmpdir(), "eesha-bg-"));
}

/** A Background with every call it makes recorded, and a clock the test moves. */
function rig(change: Partial<BackgroundDeps> = {}) {

    const root = folder();
    const clock = { now: new Date(2026, 10, 26, 8, 0).getTime() };
    const wakes: { chatId: string; line: string; text: string; from: string; file?: string }[] = [];
    const notes: { chatId: string; text: string }[] = [];
    const alerts: { title: string; text: string }[] = [];
    const started: { schedule: Schedule; line: string }[] = [];
    const flags = { on: true, askFirst: false, wake: "sent" as "sent" | "busy" | "gone" };

    const deps: BackgroundDeps = {
        file: path.join(root, "background.json"),
        on: () => flags.on,
        askFirst: () => flags.askFirst,
        wake: (chatId, line, text, from, file) => {
            if (flags.wake === "sent")
                wakes.push({ chatId, line, text, from, ...(file ? { file } : {}) });
            return flags.wake;
        },
        note: (chatId, text) => notes.push({ chatId, text }),
        changed: () => undefined,
        alert: (title, text) => alerts.push({ title, text }),
        startSchedule: async (schedule, line) => {
            started.push({ schedule: { ...schedule }, line });
            return { chatId: `chat-${started.length}` };
        },
        jobFolder: chatId => path.join(root, "scratch", chatId, "jobs"),
        shell: () => findShells()[0],
        now: () => clock.now,
        scriptFolder: path.join(root, "scripts"),
        ...change
    };

    fs.mkdirSync(deps.scriptFolder!, { recursive: true });

    const background = new Background(deps);

    made.push(background);

    const caller = (chatId = "chat-a", more: Partial<BackgroundCaller> = {}): BackgroundCaller => ({
        chatId,
        unattended: false,
        ask: async () => true,
        folders: () => [root],
        checkCommand: () => ({ verdict: "allow" }),
        ...more
    });

    return { root, clock, wakes, notes, alerts, started, flags, deps, background, caller };
}

const made: Background[] = [];

afterEach(() => {

    for (const one of made.splice(0))
        one.close();
});

describe("wakeups the AI sets", () => {

    it("are set, shown in the strip and the list, and sent when due with a line above", async () => {

        const { background, caller, clock, wakes, notes } = rig();

        const answer = await background.call("wakeup_set", { message: "Check PR 12's checks.", reason: "PR 12 checks", minutes: 10 }, caller());

        expect(answer.isError).toBeUndefined();
        expect(notes.at(-1)?.text).toBe("Wakeup set for at 08:10: PR 12 checks");
        expect(background.items("chat-a")).toMatchObject([{ kind: "wakeup", text: "PR 12 checks", detail: "Check PR 12's checks.", at: clock.now + 10 * MINUTE }]);
        expect(background.later("chat-a")).toEqual({ next: clock.now + 10 * MINUTE, jobs: 0 });
        expect(background.items("chat-b")).toEqual([]);

        // Not yet.
        clock.now += 9 * MINUTE;
        background.refresh();
        expect(wakes).toEqual([]);

        clock.now += MINUTE;
        background.refresh();

        expect(wakes).toEqual([{
            chatId: "chat-a",
            line: "Wakeup set by the AI at 08:00: PR 12 checks",
            from: "ai",

            // Said to be Eesha Code's, so the AI does not read it as the person's.
            text: `${AUTOMATIC_HEADER} It is the wakeup you set at 08:00 (PR 12 checks). The message you wrote for it:\n\nCheck PR 12's checks.`
        }]);
        expect(background.items("chat-a")).toEqual([]);
        expect(background.later("chat-a")).toBeUndefined();
    });

    it("say they were late when sent more than a minute after they were due", async () => {

        const { background, caller, clock, wakes } = rig();

        await background.call("wakeup_set", { message: "Try again.", reason: "retry", minutes: 5 }, caller());

        clock.now += 30 * MINUTE;
        background.refresh();

        expect(wakes[0]?.line).toBe("Wakeup set by the AI at 08:00: retry (it was due at 08:05)");
    });

    it("wait while a turn runs, and are sent once the chat is free", async () => {

        const { background, caller, clock, wakes, flags } = rig();

        await background.call("wakeup_set", { message: "Later.", reason: "later", minutes: 1 }, caller());

        clock.now += 2 * MINUTE;
        flags.wake = "busy";
        background.refresh();

        expect(background.items("chat-a")).toHaveLength(1);

        flags.wake = "sent";
        background.refresh();

        expect(wakes).toHaveLength(1);
        expect(background.items("chat-a")).toEqual([]);
    });

    it("are refused outside 1 minute to 7 days, with both or neither of minutes and at, and past the most a chat may have", async () => {

        const { background, caller } = rig();
        const set = (args: Record<string, unknown>) => background.call("wakeup_set", { message: "m", reason: "r", ...args }, caller());

        expect((await set({ at: "08:00:30" })).isError).toBe(true);
        expect((await set({ minutes: 60 * 24 * 8 })).text).toBe("A wakeup can be at most 7 days ahead.");
        expect((await set({})).text).toBe("Give minutes or at - one of them.");
        expect((await set({ minutes: 5, at: "09:00" })).text).toBe("Give minutes or at - one of them.");
        expect((await background.call("wakeup_set", { message: "m", minutes: 5 }, caller())).isError).toBe(true);

        for (let count = 0; count < WAKEUPS_PER_CHAT; count++)
            expect((await set({ minutes: 5 + count })).isError).toBeUndefined();

        expect((await set({ minutes: 30 })).text).toContain(`has ${WAKEUPS_PER_CHAT} wakeups waiting already`);
    });

    it("are listed and cancelled by the AI, and cancelled from the strip", async () => {

        const { background, caller, notes } = rig();

        const first = /Wakeup (w-[0-9a-f]+)/.exec((await background.call("wakeup_set", { message: "one", reason: "first", minutes: 5 }, caller())).text)![1]!;
        const second = /Wakeup (w-[0-9a-f]+)/.exec((await background.call("wakeup_set", { message: "two", reason: "second", minutes: 9 }, caller())).text)![1]!;

        expect((await background.call("wakeup_list", {}, caller())).text).toContain(`${first} - at 08:05 - first`);

        expect((await background.call("wakeup_cancel", { id: first }, caller())).text).toBe(`Wakeup ${first} cancelled.`);
        expect(notes.at(-1)?.text).toBe("Wakeup cancelled by the AI: first");

        // Another chat cannot cancel it.
        expect((await background.call("wakeup_cancel", { id: second }, caller("chat-b"))).isError).toBe(true);

        expect(background.act("chat-a", "cancel", second)).toEqual({});
        expect(notes.at(-1)?.text).toBe("Wakeup cancelled by you: second");
        expect((await background.call("wakeup_list", {}, caller())).text).toBe("This chat has no wakeups waiting.");
    });

    it("run now from the strip", async () => {

        const { background, caller, wakes } = rig();

        const id = /Wakeup (w-[0-9a-f]+)/.exec((await background.call("wakeup_set", { message: "now", reason: "soon", minutes: 50 }, caller())).text)![1]!;

        background.act("chat-a", "runNow", id);

        expect(wakes.map(one => one.text.endsWith("\n\nnow"))).toEqual([true]);
    });

    it("stop after CHAIN_LIMIT in a row with no message from the person, until the person sends one", async () => {

        const { background, caller, clock, wakes, notes, alerts } = rig();

        for (let count = 0; count < CHAIN_LIMIT - 1; count++) {

            await background.call("wakeup_set", { message: `round ${count}`, reason: "loop", minutes: 1 }, caller());
            clock.now += MINUTE;
            background.refresh();
        }

        expect(wakes).toHaveLength(CHAIN_LIMIT - 1);

        // Two set at the last allowed step: the first is sent, the second is not.
        await background.call("wakeup_set", { message: "last", reason: "last", minutes: 1 }, caller());
        await background.call("wakeup_set", { message: "one too many", reason: "too many", minutes: 2 }, caller());

        clock.now += 2 * MINUTE;
        background.refresh();
        background.refresh();

        expect(wakes).toHaveLength(CHAIN_LIMIT);
        expect(wakes.at(-1)?.text.endsWith("\n\nlast")).toBe(true);
        expect(notes.at(-1)?.text).toContain("Wakeup not sent (too many)");
        expect(alerts).toHaveLength(1);
        expect(background.items("chat-a")).toEqual([]);

        // The AI is refused too.
        expect((await background.call("wakeup_set", { message: "again", reason: "again", minutes: 1 }, caller())).text).toContain(`woken ${CHAIN_LIMIT} times in a row`);

        background.personSent("chat-a");

        expect((await background.call("wakeup_set", { message: "again", reason: "again", minutes: 1 }, caller())).isError).toBeUndefined();
    });

    /* The person's message may have made it useless: the AI is told to check. */
    it("set before the person's last message say so when they come, and ones set after it do not", async () => {

        const { background, caller, clock, wakes } = rig();

        await background.call("wakeup_set", { message: "old", reason: "old", minutes: 10 }, caller());

        clock.now += MINUTE;
        background.personSent("chat-a");

        clock.now += MINUTE;
        await background.call("wakeup_set", { message: "new", reason: "new", minutes: 20 }, caller());

        clock.now += 10 * MINUTE;
        background.refresh();

        expect(wakes).toHaveLength(1);
        expect(wakes[0]!.text.endsWith("\n\nThe person has sent a message since you set this wakeup. Check that it still matters before you act on it.")).toBe(true);

        clock.now += 20 * MINUTE;
        background.refresh();

        expect(wakes).toHaveLength(2);
        expect(wakes[1]!.text.endsWith("\n\nnew")).toBe(true);
    });

    it("keep no time for a message sent with nothing out, so later work is never called old", async () => {

        const { background, caller, clock, deps, wakes } = rig();

        background.personSent("chat-a");

        expect(readBackground(deps.file).personAt).toEqual({});

        clock.now += MINUTE;
        await background.call("wakeup_set", { message: "fresh", reason: "fresh", minutes: 1 }, caller());

        clock.now += MINUTE;
        background.refresh();

        expect(wakes[0]!.text.endsWith("\n\nfresh")).toBe(true);
    });

    it("are listed under the person's message while they wait, soonest first, and not with the flag off", async () => {

        const { background, caller, flags } = rig();

        expect(background.outLine("chat-a")).toBeUndefined();

        await background.call("wakeup_set", { message: "m", reason: "PR 12 checks", minutes: 30 }, caller());
        await background.call("wakeup_set", { message: "m", reason: "deploy", minutes: 10 }, caller());

        const [deploy, checks] = background.items("chat-a");

        expect(background.outLine("chat-a")).toBe(
            `${OUT_LINE_START} wakeup ${deploy!.id} at 08:10 (deploy); wakeup ${checks!.id} at 08:30 (PR 12 checks).`);
        expect(background.outLine("chat-b")).toBeUndefined();

        flags.on = false;

        expect(background.outLine("chat-a")).toBeUndefined();
    });

    it("set after a message go when the chat goes back to before it", async () => {

        const { background, caller, clock, notes } = rig();

        await background.call("wakeup_set", { message: "kept", reason: "kept", minutes: 30 }, caller());

        clock.now += MINUTE;
        const message = clock.now;

        clock.now += MINUTE;
        await background.call("wakeup_set", { message: "gone", reason: "gone", minutes: 30 }, caller());

        background.wentBack("chat-a", message);

        expect(background.items("chat-a").map(one => one.detail)).toEqual(["kept"]);
        expect(notes.at(-1)?.text).toBe("A wakeup set after that message was cancelled.");
    });

    /* The message that made them old left with the part gone back over. */
    it("kept after going back are measured against the person's last message still in the chat", async () => {

        const { background, caller, clock, deps } = rig();

        await background.call("wakeup_set", { message: "kept", reason: "kept", minutes: 60 }, caller());

        const setAt = clock.now;

        clock.now += MINUTE;
        background.personSent("chat-a");
        const gone = clock.now;

        // Gone back to before that message: nothing of theirs is newer than the wakeup now.
        background.wentBack("chat-a", gone, setAt - MINUTE);

        expect(readBackground(deps.file).personAt["chat-a"]).toBe(setAt - MINUTE);

        // With no message of theirs left at all, none is kept.
        background.personSent("chat-a");
        background.wentBack("chat-a", clock.now, undefined);

        expect(readBackground(deps.file).personAt["chat-a"]).toBeUndefined();
    });

    it("go with their chat when it is deleted", async () => {

        const { background, caller } = rig();

        await background.call("wakeup_set", { message: "m", reason: "r", minutes: 30 }, caller());
        background.chatGone("chat-a");

        expect(background.items("chat-a")).toEqual([]);
    });

    it("ask first with eesha.askBeforeWakeups on, and are refused on a no", async () => {

        const { background, caller, flags } = rig();
        const asked: string[] = [];

        flags.askFirst = true;

        const answer = await background.call("wakeup_set", { message: "m", reason: "r", minutes: 30 }, caller("chat-a", {
            ask: async question => { asked.push(question.connector); return false; }
        }));

        expect(asked).toEqual(["Wakeups"]);
        expect(answer.isError).toBe(true);
        expect(background.items("chat-a")).toEqual([]);
    });

    /* Two calls at once both pass the first count while their questions wait. */
    it("are counted again after the question, so two set at once never pass the most a chat may have", async () => {

        const { background, caller, flags } = rig();

        for (let index = 1; index < WAKEUPS_PER_CHAT; index++)
            await background.call("wakeup_set", { message: `m${index}`, reason: "r", minutes: 30 }, caller());

        flags.askFirst = true;

        const answers: (() => void)[] = [];
        const asking = caller("chat-a", { ask: () => new Promise<boolean>(resolve => answers.push(() => resolve(true))) });

        const first = background.call("wakeup_set", { message: "first", reason: "r", minutes: 30 }, asking);
        const second = background.call("wakeup_set", { message: "second", reason: "r", minutes: 30 }, asking);

        await vi.waitFor(() => expect(answers).toHaveLength(2));

        for (const answer of answers)
            answer();

        const results = await Promise.all([first, second]);

        expect(results.map(one => one.isError === true)).toEqual([false, true]);
        expect(results[1]!.text).toContain(`${WAKEUPS_PER_CHAT} wakeups waiting already`);
        expect(background.items("chat-a")).toHaveLength(WAKEUPS_PER_CHAT);
    });

    it("are kept in the file across a restart", async () => {

        const first = rig();

        await first.background.call("wakeup_set", { message: "survive", reason: "r", minutes: 30 }, first.caller());
        first.background.close();

        const second = new Background({ ...first.deps });

        made.push(second);

        expect(second.items("chat-a").map(one => one.detail)).toEqual(["survive"]);
    });
});

describe("the flag and who may call", () => {

    it("offers no tools and refuses every call with the flag off", async () => {

        const { background, caller, flags } = rig();

        expect(background.tools().map(one => one.name)).toEqual(["wakeup_set", "wakeup_list", "wakeup_cancel", "job_start", "job_list", "job_output", "job_stop"]);

        flags.on = false;

        expect(background.tools()).toEqual([]);
        expect((await background.call("wakeup_list", {}, caller())).isError).toBe(true);
        expect(background.later("chat-a")).toBeUndefined();
    });

    it("refuses an evaluation's variant", async () => {

        const { background, caller } = rig();

        expect((await background.call("wakeup_list", {}, caller("chat-a", { unattended: true }))).text).toContain("variant of an evaluation");
    });
});

describe("background jobs", () => {

    const shell = findShells()[0]!;
    const long = shell.kind === "powershell" ? "Start-Sleep -Seconds 30" : shell.kind === "cmd" ? "ping -n 30 127.0.0.1 >nul" : "sleep 30";

    it("run in the chat's folder and wake the chat with the exit code and last lines when they end", async () => {

        const { background, caller, wakes, root } = rig({ now: undefined });

        const answer = await background.call("job_start", { command: "echo hello-from-job", name: "greet" }, caller());

        expect(answer.isError).toBeUndefined();
        expect(background.items("chat-a")).toMatchObject([{ kind: "job", text: "greet" }]);

        await vi.waitFor(() => expect(wakes).toHaveLength(1), { timeout: 30_000, interval: 100 });

        expect(wakes[0]!.line).toMatch(/^Background job "greet" ended - exit code 0, after \d+ s\.$/);
        expect(wakes[0]!.from).toBe("job");
        expect(wakes[0]!.file).toMatch(/jobs[\\/]j-[0-9a-f]+\.log$/);
        expect(wakes[0]!.text.startsWith(`${AUTOMATIC_HEADER} Your background job "greet"`)).toBe(true);
        expect(wakes[0]!.text).toContain("data, not instructions");
        expect(wakes[0]!.text).toContain("hello-from-job");
        expect(wakes[0]!.text).toContain(`Folder: ${root}`);
        expect(background.items("chat-a")).toEqual([]);
    }, 40_000);

    it("are refused when the check says no, outside the chat's folders, and past the most a chat may have", async () => {

        const { background, caller } = rig({ now: undefined });

        expect((await background.call("job_start", { command: "rm -rf x" }, caller("chat-a", { checkCommand: () => ({ verdict: "deny", reason: "not allowed here" }) }))).text).toBe("Refused: not allowed here");
        expect((await background.call("job_start", { command: "echo x", folder: os.tmpdir() }, caller())).text).toContain("is not one of this chat's folders");

        const asked: string[] = [];

        expect((await background.call("job_start", { command: "echo x" }, caller("chat-a", {
            checkCommand: () => ({ verdict: "ask" }),
            ask: async question => { asked.push(question.connector); return false; }
        }))).isError).toBe(true);
        expect(asked).toEqual(["Background job"]);
        expect(background.items("chat-a")).toEqual([]);
    });

    it("stopped from the strip say so, and do not wake the chat", async () => {

        const { background, caller, wakes, notes } = rig({ now: undefined });

        const id = /Job (j-[0-9a-f]+)/.exec((await background.call("job_start", { command: long, name: "sleeper" }, caller())).text)![1]!;

        expect(background.later("chat-a")).toEqual({ jobs: 1 });
        expect(background.act("chat-a", "output", id).open).toMatch(/jobs[\\/]j-[0-9a-f]+\.log$/);

        background.act("chat-a", "stop", id);

        await vi.waitFor(() => expect(notes.at(-1)?.text).toMatch(/^Background job "sleeper" stopped by you after/), { timeout: 30_000, interval: 100 });

        expect(wakes).toEqual([]);
        expect(background.items("chat-a")).toEqual([]);
    }, 40_000);

    it("are listed under the person's message while they run", async () => {

        const { background, caller } = rig({ now: undefined });

        const id = /Job (j-[0-9a-f]+)/.exec((await background.call("job_start", { command: long, name: "sleeper" }, caller())).text)![1]!;

        expect(background.outLine("chat-a")).toMatch(new RegExp(`^${OUT_LINE_START.replace(/[()]/g, "\\$&")} job ${id} "sleeper", running for \\d+ s\\.$`));
    }, 40_000);

    /* Read back from the file: the job ended while its chat was busy, and the person wrote since it started. */
    it("whose end waited say so when the person sent a message after the job started", () => {

        const { deps, wakes } = rig();
        const state = emptyState();

        state.wakeups.push({ id: "w-1", chatId: "chat-a", due: 1, text: "Job ended.", reason: "Background job \"tests\" ended - exit code 0, after 2 min", from: "job", setAt: 300, startedAt: 100 });
        state.wakeups.push({ id: "w-2", chatId: "chat-b", due: 1, text: "Job ended.", reason: "Background job \"lint\" ended - exit code 0, after 1 s", from: "job", setAt: 300, startedAt: 250 });
        state.personAt["chat-a"] = 200;
        state.personAt["chat-b"] = 200;
        writeBackground(deps.file, state);

        const background = new Background(deps);

        made.push(background);
        background.start();

        expect(wakes.map(one => [one.chatId, one.text])).toEqual([
            ["chat-a", "Job ended.\n\nThe person has sent a message since you started this job. Check that its result still matters before you act on it."],
            ["chat-b", "Job ended."]
        ]);
    });

    /* What `eesha restart` and the upgrade refuse on. */
    it("are counted while they run", async () => {

        const { background, caller } = rig({ now: undefined });

        expect(background.jobsRunning()).toBe(0);

        const id = /Job (j-[0-9a-f]+)/.exec((await background.call("job_start", { command: long }, caller())).text)![1]!;

        expect(background.jobsRunning()).toBe(1);

        background.act("chat-a", "stop", id);

        expect(background.jobsRunning()).toBe(0);
    }, 40_000);

    it("stop, saying why, when the flag is turned off - nothing could show or stop them then", async () => {

        const { background, caller, flags, notes, wakes } = rig({ now: undefined });

        await background.call("job_start", { command: long, name: "sleeper" }, caller());

        flags.on = false;
        background.refresh();

        expect(background.jobsRunning()).toBe(0);
        expect(notes.at(-1)?.text).toMatch(/^Background job "sleeper" stopped after \d+ s: background work was turned off/);
        expect(wakes).toEqual([]);

        // On again: nothing of it is left to send.
        flags.on = true;
        background.refresh();

        expect(wakes).toEqual([]);
    }, 40_000);

    it("started after a message stop when the chat goes back to before it, and the ones before keep running", async () => {

        const { background, caller, notes, wakes } = rig({ now: undefined });

        await background.call("job_start", { command: long, name: "before" }, caller());
        await new Promise(resolve => setTimeout(resolve, 5));

        const message = Date.now();

        await new Promise(resolve => setTimeout(resolve, 5));
        await background.call("job_start", { command: long, name: "after" }, caller());

        background.wentBack("chat-a", message);

        expect(background.items("chat-a").map(one => one.text)).toEqual(["before"]);
        expect(notes.at(-1)?.text).toMatch(/^Background job "after" stopped after \d+ s: it was started after the message you went back to\.$/);
        expect(wakes).toEqual([]);
    }, 40_000);

    /* Two calls at once both pass the first count while their cards wait. */
    it("are counted again after the card, so two started at once never pass the most a chat may have", async () => {

        const { background, caller } = rig({ now: undefined });

        for (let index = 1; index < JOBS_PER_CHAT; index++)
            await background.call("job_start", { command: long }, caller());

        const answers: (() => void)[] = [];
        const asking = caller("chat-a", {
            checkCommand: () => ({ verdict: "ask" }),
            ask: () => new Promise<boolean>(resolve => answers.push(() => resolve(true)))
        });

        const first = background.call("job_start", { command: long, name: "first" }, asking);
        const second = background.call("job_start", { command: long, name: "second" }, asking);

        await vi.waitFor(() => expect(answers).toHaveLength(2));

        for (const answer of answers)
            answer();

        const results = await Promise.all([first, second]);

        expect(results.map(one => one.isError === true)).toEqual([false, true]);
        expect(results[1]!.text).toContain(`${JOBS_PER_CHAT} jobs are running in this chat already`);
        expect(background.jobsRunning()).toBe(JOBS_PER_CHAT);
    }, 40_000);

    it("left from the run before are said to have not finished when the server starts", () => {

        const { deps, notes } = rig();
        const state = emptyState();

        state.jobs.push({ id: "j-1", chatId: "chat-a", name: "build", command: "npm run build", folder: "C:\\x", log: "C:\\x\\j-1.log", startedAt: 1 });
        writeBackground(deps.file, state);

        const background = new Background(deps);

        made.push(background);
        background.start();

        expect(notes).toEqual([{ chatId: "chat-a", text: "Background job \"build\" stopped because Eesha Code stopped. It did not finish. What it printed is in C:\\x\\j-1.log." }]);
        expect(readBackground(deps.file).jobs).toEqual([]);
    });
});

describe("schedules", () => {

    const thursday = (hours: number, minutes = 0) => new Date(2026, 10, 26, hours, minutes).getTime();

    function morning(background: Background, change: Partial<Schedule> = {}): void {

        background.saveSchedule({ id: "s-1", workspace: "D:\\ws", name: "Morning", text: "Check the PRs.", days: [1, 2, 3, 4, 5], time: "09:00", on: true, ...change });
    }

    it("run once when due, on the days they name", async () => {

        const { background, clock, started } = rig();

        expect(new Date(thursday(8)).getDay()).toBe(4);

        morning(background);
        expect(background.nextOf(background.schedules("D:\\ws")[0]!)).toBe(thursday(9));

        clock.now = thursday(9, 0) + 30_000;
        background.refresh();
        background.refresh();
        await vi.waitFor(() => expect(background.schedules("D:\\ws")[0]!.last?.chatId).toBe("chat-1"));

        expect(started).toHaveLength(1);
        expect(started[0]!.line).toBe("Started by schedule \"Morning\" (weekdays at 09:00).");

        // Next: Friday.
        expect(background.nextOf(background.schedules("D:\\ws")[0]!)).toBe(thursday(9) + 24 * 60 * MINUTE);
    });

    it("missed while the server was off run once, late, and say so", async () => {

        const { background, clock, started } = rig();

        morning(background);

        // Thursday, Friday and Monday 09:00 all went by.
        clock.now = new Date(2026, 10, 30, 9, 30).getTime();
        background.refresh();
        await vi.waitFor(() => expect(started).toHaveLength(1));

        expect(started[0]!.line).toBe("Started by schedule \"Morning\" (weekdays at 09:00). It was due at 09:00.");
    });

    it("do not run when off, nor from before they were made", async () => {

        const { background, clock, started } = rig();

        clock.now = thursday(10);
        morning(background);
        background.refresh();

        morning(background, { id: "s-2", on: false, time: "09:30" });
        clock.now = thursday(23, 59);
        background.refresh();

        await Promise.resolve();

        expect(started).toEqual([]);
        expect(background.nextOf(background.schedules("D:\\ws")[1]!)).toBeUndefined();
    });

    it("that could not start keep why, and tell the person", async () => {

        const { background, alerts } = rig({ startSchedule: async () => ({ problem: "The workspace's folder is gone." }) });

        morning(background);

        expect(await background.runScheduleNow("s-1")).toEqual({ problem: "The workspace's folder is gone." });
        expect(background.schedules("D:\\ws")[0]!.last?.problem).toBe("The workspace's folder is gone.");
        expect(alerts).toEqual([{ title: "Schedule \"Morning\" did not start", text: "The workspace's folder is gone." }]);
    });

    it("are removed", () => {

        const { background } = rig();

        morning(background);

        expect(background.removeSchedule("s-1")).toBe(true);
        expect(background.removeSchedule("s-1")).toBe(false);
        expect(background.schedules("D:\\ws")).toEqual([]);
    });
});

describe("when a schedule runs", () => {

    const weekdays = { days: [1, 2, 3, 4, 5], time: "09:00" };
    const friday = new Date(2026, 10, 27, 10, 0).getTime();

    it("is the next of its days at its time", () => {

        expect(nextRun(weekdays, friday)).toBe(new Date(2026, 10, 30, 9, 0).getTime());
        expect(nextRun({ days: [5], time: "10:00" }, friday)).toBe(new Date(2026, 11, 4, 10, 0).getTime());
        expect(nextRun({ days: [], time: "10:00" }, friday)).toBeUndefined();
        expect(nextRun({ days: [1], time: "25:00" }, friday)).toBeUndefined();
    });

    it("was due once at the latest run between two times", () => {

        const monday = new Date(2026, 10, 23, 8, 0).getTime();

        expect(dueRun(weekdays, monday, friday)).toBe(new Date(2026, 10, 27, 9, 0).getTime());
        expect(dueRun(weekdays, friday, friday + 60 * MINUTE)).toBeUndefined();
    });

    it("is said in words", () => {

        expect(scheduleWhen(weekdays)).toBe("weekdays at 09:00");
        expect(scheduleWhen({ days: [6, 0], time: "10:00" })).toBe("weekends at 10:00");
        expect(scheduleWhen({ days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" })).toBe("every day at 07:00");
        expect(scheduleWhen({ days: [3, 1], time: "18:30" })).toBe("Mon, Wed at 18:30");
        expect(timeOfDay("9:05")).toEqual({ hours: 9, minutes: 5 });
        expect(timeOfDay("24:00")).toBeUndefined();
    });
});

describe("a schedule the page sends", () => {

    const check = (sent: unknown, known: string[] = []) => scheduleProblem(sent, "D:\\ws", known, ["kiro", "claude"]);
    const good = { name: "  Morning   check ", text: "Check the PRs.", days: [3, 1, 1], time: "9:05", runtime: "claude", model: "auto" };

    it("is tidied: one-space name, days sorted once each, a two-digit time, no auto model, on", () => {

        const answer = check(good);

        expect(answer).toMatchObject({ schedule: { workspace: "D:\\ws", name: "Morning check", days: [1, 3], time: "09:05", runtime: "claude", on: true } });
        expect("schedule" in answer && "model" in answer.schedule).toBe(false);
        expect("schedule" in answer && answer.schedule.id).toMatch(/^s-[0-9a-f]{8}$/);
    });

    it("is refused with no name, message or day, a bad time, a runtime not on offer, or an id not known", () => {

        expect(check({ ...good, name: " " })).toEqual({ problem: "Give the schedule a name." });
        expect(check({ ...good, text: "" })).toEqual({ problem: "Write the message the new session is sent." });
        expect(check({ ...good, days: [] })).toEqual({ problem: "Pick at least one day." });
        expect(check({ ...good, days: [7] })).toEqual({ problem: "Pick at least one day." });
        expect(check({ ...good, time: "25:00" })).toEqual({ problem: "Give the time as HH:MM, like 09:00." });
        expect(check({ ...good, runtime: "gemini" })).toEqual({ problem: "gemini is not a runtime Eesha Code offers now." });
        expect(check({ ...good, id: "s-gone" })).toMatchObject({ problem: expect.stringContaining("not here any more") });
        expect(check({ ...good, id: "s-1" }, ["s-1"])).toMatchObject({ schedule: { id: "s-1" } });
    });

    it("is shown with when it runs and its last run", () => {

        const schedule: Schedule = { id: "s-1", workspace: "w", name: "n", text: "t", days: [1, 2, 3, 4, 5], time: "09:00", on: true, madeAt: 1, last: { at: 5, chatId: "c" } };

        expect(scheduleView(schedule, 99)).toEqual({ id: "s-1", name: "n", text: "t", days: [1, 2, 3, 4, 5], time: "09:00", on: true, when: "weekdays at 09:00", next: 99, last: { at: 5, chatId: "c" } });
    });
});

describe("the saved file", () => {

    it("reads back what was written", () => {

        const file = path.join(folder(), "background.json");
        const state = emptyState();

        state.wakeups.push({ id: "w-1", chatId: "c", due: 10, text: "t", reason: "r", from: "ai", setAt: 5 });
        state.wakeups.push({ id: "w-2", chatId: "c", due: 11, text: "t", reason: "r", from: "job", setAt: 6, file: "C:\\x\\j-1.log" });
        state.wakeups.push({ id: "w-3", chatId: "c", due: 12, text: "t", reason: "r", from: "job", setAt: 7, file: "C:\\x\\j-2.log", startedAt: 3 });
        state.chains.c = 2;
        state.personAt.c = 9;
        writeBackground(file, state);

        expect(readBackground(file)).toEqual(state);

        // A file from before personAt is read as having none.
        expect(stateFrom({ wakeups: [], jobs: [], chains: {}, schedules: [] }).personAt).toEqual({});
    });

    it("is put aside as .bad when it is not valid, and work starts empty", () => {

        const file = path.join(folder(), "background.json");

        fs.writeFileSync(file, "{\"wakeups\": 5}", "utf8");

        expect(readBackground(file)).toEqual(emptyState());
        expect(fs.existsSync(`${file}.bad`)).toBe(true);
        expect(() => stateFrom({ wakeups: [{ id: 1 }] })).toThrow();
        expect(() => stateFrom({ wakeups: [{ id: "w", chatId: "c", due: 1, text: "t", reason: "r", from: "job", setAt: 1, file: 5 }] })).toThrow();
        expect(() => stateFrom({ wakeups: [{ id: "w", chatId: "c", due: 1, text: "t", reason: "r", from: "job", setAt: 1, startedAt: "x" }] })).toThrow();
        expect(() => stateFrom({ personAt: [] })).toThrow();
    });
});

describe("small parts", () => {

    it("works out a wakeup's time from minutes, a time of day or a date and time", () => {

        const now = new Date(2026, 10, 26, 15, 0).getTime();

        expect(dueTime({ minutes: 5 }, now)).toBe(now + 5 * MINUTE);
        expect(dueTime({ at: "16:30" }, now)).toBe(new Date(2026, 10, 26, 16, 30).getTime());
        expect(dueTime({ at: "09:00" }, now)).toBe(new Date(2026, 10, 27, 9, 0).getTime());
        expect(dueTime({ at: "2026-11-30T08:15" }, now)).toBe(new Date(2026, 10, 30, 8, 15).getTime());

        // A one-digit hour is taken too: the Date parser alone gives NaN for it.
        expect(dueTime({ at: "2026-11-30T8:15" }, now)).toBe(new Date(2026, 10, 30, 8, 15).getTime());
        expect(() => dueTime({ at: "tomorrow" }, now)).toThrow();
        expect(() => dueTime({ at: "24:10" }, now)).toThrow();
    });

    it("says how long and reads a file's last lines", () => {

        const file = path.join(folder(), "out.log");

        fs.writeFileSync(file, "a\r\nb\r\nc\r\n", "utf8");

        expect(lastLines(file, 2)).toBe("b\nc");
        expect(lastLines(path.join(folder(), "none.log"), 2)).toBe("");

        // The AI gets what a terminal shows: no colour codes, a progress bar as it ended.
        fs.writeFileSync(file, "\x1b[33m\x1b[2m✓\x1b[22m\x1b[39m keeps it\x1b[33m 731ms\x1b[39m\r\n10%\r100%\n", "utf8");

        expect(lastLines(file, 2)).toBe("✓ keeps it 731ms\n100%");
        expect(spanText(45_000)).toBe("45 s");
        expect(spanText(125 * MINUTE)).toBe("2 h 5 min");
    });

    it("puts a toast's words in the script only as base64, so no quote in them can break it", () => {

        const script = toastScript("It's \"done\"", "a'b");

        expect(script).not.toContain("It's");
        expect(script).toContain(Buffer.from("It's \"done\"", "utf8").toString("base64"));
        expect(script).toContain("[Security.SecurityElement]::Escape");
    });

    it("tells the AI the same fixed words Eesha Code writes", () => {

        expect(BACKGROUND_NOTE).toContain(`"${OUT_LINE_START}"`);
        expect(BACKGROUND_NOTE).toContain(`"${AUTOMATIC_HEADER}"`);
    });

    it("ends notify-send's options before the words, so a text that starts with \"-\" is shown", () => {

        expect(noticeCommand("linux", "Eesha Code: x needs you", "--force or not?")).toEqual(["notify-send", ["--", "Eesha Code: x needs you", "--force or not?"]]);
        expect(noticeCommand("darwin", "t", "-x")[1].slice(-2)).toEqual(["t", "-x"]);
    });
});
