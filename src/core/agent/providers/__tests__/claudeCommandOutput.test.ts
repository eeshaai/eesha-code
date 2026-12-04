import { afterEach, describe, expect, it } from "vitest";

import { ClaudeCommandOutput } from "../claudeCommandOutput";

/*
 * The `claude` runtime's command output while it runs: read from the
 * command's task with `getTaskOutput`, in the shapes SDK 0.3.328 and
 * claude-agent-acp 0.109.0 use.
 */

const started = (callId = "toolu_1", taskId = "task_1", extra: Record<string, unknown> = {}) =>
    ({ type: "system", subtype: "task_started", task_id: taskId, tool_use_id: callId, task_type: "local_bash", is_backgrounded: false, ...extra });

const result = (callId = "toolu_1") =>
    ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: callId, content: "done" }] } });

let made: ClaudeCommandOutput[] = [];

/** A poller whose reads answer from `answers`, in turn, and that never polls by itself. */
function poller(answers: unknown[]) {

    const shown: { callId: string; text: string }[] = [];
    const asked: string[] = [];
    const clock = { at: 1000 };

    const output = new ClaudeCommandOutput(
        async taskId => {
            asked.push(taskId);
            const answer = answers.shift();
            if (answer instanceof Error)
                throw answer;
            return answer;
        },
        (callId, text) => shown.push({ callId, text }),
        60 * 60 * 1000,
        () => clock.at);

    made.push(output);

    return { output, shown, asked, clock };
}

afterEach(() => {

    for (const output of made)
        output.stopAll();

    made = [];
});

describe("Claude command output while it runs", () => {

    it("reads a foreground command's task and shows its newest output on the call's row", async () => {

        const { output, shown, asked, clock } = poller([
            { output: "Building...\n", total_bytes: 12, truncated: false },
            { output: "Building...\nDone.\n", total_bytes: 18, truncated: false }
        ]);

        output.watch(started());

        await output.poll("toolu_1");

        clock.at = 2000;

        await output.poll("toolu_1");

        expect(asked).toEqual(["task_1", "task_1"]);
        expect(shown).toEqual([
            { callId: "toolu_1", text: "Building...\n" },
            { callId: "toolu_1", text: "Building...\nDone.\n" }
        ]);
    });

    it("says how many lines were cut from the front, and nothing when Claude Code sent only the last part", async () => {

        const cuts: Array<number | undefined> = [];
        const answers = [
            { output: "one\ntwo\n", total_bytes: 8, truncated: false },
            { output: "nine\nten\n", total_bytes: 90000, truncated: true }
        ];
        const clock = { at: 1000 };
        const output = new ClaudeCommandOutput(async () => answers.shift(), (_id, _text, cut) => cuts.push(cut), 60 * 60 * 1000, () => clock.at);

        made.push(output);
        output.watch(started());

        await output.poll("toolu_1");

        clock.at = 2000;

        await output.poll("toolu_1");

        expect(cuts).toEqual([0, undefined]);
    });

    it("reads nothing for a background command, a subagent task or another kind of task", () => {

        const { output } = poller([]);

        output.watch(started("a", "t-a", { is_backgrounded: true }));
        output.watch(started("b", "t-b", { task_type: "local_agent" }));
        output.watch(started("c", "t-c", { is_backgrounded: undefined }));

        expect(output.reading).toEqual([]);
    });

    it("stops at the command's result", () => {

        const { output } = poller([]);

        output.watch(started());
        output.watch(result());

        expect(output.reading).toEqual([]);
    });

    it("stops when the task ends or the command goes to the background", () => {

        const { output } = poller([]);

        output.watch(started("a", "t-a"));
        output.watch(started("b", "t-b"));
        output.watch(started("c", "t-c"));

        output.watch({ type: "system", subtype: "task_notification", task_id: "t-a", status: "completed" });
        output.watch({ type: "system", subtype: "task_updated", task_id: "t-b", patch: { is_backgrounded: true } });

        expect(output.reading).toEqual(["c"]);

        output.watch({ type: "result", subtype: "success" });

        expect(output.reading).toEqual([]);
    });

    it("shows nothing new when the output has not grown, or ends in a cut character", async () => {

        const { output, shown, clock } = poller([
            { output: "one", total_bytes: 3 },
            { output: "one", total_bytes: 3 },
            { output: "one�", total_bytes: 5 }
        ]);

        output.watch(started());

        await output.poll("toolu_1");

        clock.at = 2000;
        await output.poll("toolu_1");

        clock.at = 3000;
        await output.poll("toolu_1");

        expect(shown).toEqual([{ callId: "toolu_1", text: "one" }]);
    });

    it("stops at a read with fewer bytes than the last - the command ended and its task was emptied", async () => {

        const { output, shown } = poller([
            { output: "all of it", total_bytes: 9 },
            { output: "", total_bytes: 0 }
        ]);

        output.watch(started());

        await output.poll("toolu_1");
        await output.poll("toolu_1");

        expect(shown).toHaveLength(1);
        expect(output.reading).toEqual([]);
    });

    it("tries again after a read that failed or answered something else", async () => {

        const { output, shown } = poller([new Error("not answered"), { nope: true }, { output: "ok", total_bytes: 2 }]);

        output.watch(started());

        await output.poll("toolu_1");
        await output.poll("toolu_1");
        await output.poll("toolu_1");

        expect(shown).toEqual([{ callId: "toolu_1", text: "ok" }]);
    });

    it("shows nothing that a read brings after the command's result", async () => {

        let answer: (value: unknown) => void = () => undefined;

        const shown: string[] = [];
        const output = new ClaudeCommandOutput(() => new Promise(resolve => { answer = resolve; }), (_id, text) => shown.push(text), 60 * 60 * 1000);

        made.push(output);

        output.watch(started());

        const reading = output.poll("toolu_1");

        output.watch(result());
        answer({ output: "late", total_bytes: 4 });

        await reading;

        expect(shown).toEqual([]);
    });
});
