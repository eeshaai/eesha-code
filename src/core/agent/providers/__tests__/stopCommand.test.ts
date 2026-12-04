import { describe, expect, it } from "vitest";

import { stoppedCommandText, type AgentSessionConfig } from "../../AgentSession";
import type { AcpExtensionSession } from "../acpExtensions";
import { ClaudeAgentSession, MessageQueue, sessionOptions } from "../ClaudeProvider";
import { CopilotAgentSession, sessionConfig } from "../CopilotProvider";
import { KIRO_V3_JOB_CANCEL, KIRO_V3_JOB_MOVE, KIRO_V3_STEER, kiroV3Extension, stopKiroV3Command } from "../kiroV3AcpExtension";

/*
 * Stop on a running command's row: only that command stops, the turn
 * goes on, and the agent is told "User stopped this command." with the
 * reason after it. Each runtime does it with its own calls, read from
 * its own code - these check the calls and the words.
 */

describe("stoppedCommandText", () => {

    it("says the person stopped it, and why when they said", () => {

        expect(stoppedCommandText()).toBe("User stopped this command.");
        expect(stoppedCommandText("   ")).toBe("User stopped this command.");
        expect(stoppedCommandText(" wrong folder ")).toBe("User stopped this command. Reason: wrong folder");
    });
});

/** A Kiro session whose requests answer from `answers`, by method. A function answer can throw. */
function kiro(answers: Record<string, unknown | (() => unknown)>) {

    const requests: { method: string; params: unknown }[] = [];

    const session = {
        sessionId: "S2",
        charge: () => undefined,
        note: () => undefined,
        noted: () => undefined,
        print: () => undefined,
        linesCut: () => undefined,
        request: async (method: string, params: unknown) => {

            requests.push({ method, params });

            const answer = answers[method];

            return typeof answer === "function" ? (answer as () => unknown)() : answer;
        }
    } as unknown as AcpExtensionSession;

    return { session, requests };
}

describe("stopKiroV3Command", () => {

    it("moves the command to the background, cancels the job, then tells Kiro why", async () => {

        const { session, requests } = kiro({
            [KIRO_V3_JOB_MOVE]: { outcome: "moved", jobId: "job-1" },
            [KIRO_V3_JOB_CANCEL]: { jobs: [{ jobId: "job-1", wasRunning: true, confirmed: true }] },
            [KIRO_V3_STEER]: { queued: true }
        });

        expect(await stopKiroV3Command(session, "call-1", "User stopped this command. Reason: too slow")).toEqual({ ok: true });

        expect(requests).toEqual([
            { method: KIRO_V3_JOB_MOVE, params: { sessionId: "S2", toolCallId: "call-1" } },
            { method: KIRO_V3_JOB_CANCEL, params: { sessionId: "S2", jobId: "job-1" } },
            { method: KIRO_V3_STEER, params: { sessionId: "S2", message: "User stopped this command. Reason: too slow" } }
        ]);
    });

    it("stops nothing and tells Kiro nothing when the command cannot be moved", async () => {

        const ended = kiro({ [KIRO_V3_JOB_MOVE]: { outcome: "ended" } });

        expect(await stopKiroV3Command(ended.session, "call-1", "x")).toEqual({ ok: false, reason: "The command has already ended." });
        expect(ended.requests).toHaveLength(1);

        const notMovable = kiro({ [KIRO_V3_JOB_MOVE]: { outcome: "not_movable" } });

        expect(await stopKiroV3Command(notMovable.session, "call-1", "x"))
            .toEqual({ ok: false, reason: "Kiro cannot stop this command (not_movable)." });

        const noJobs = kiro({ [KIRO_V3_JOB_MOVE]: () => { throw new Error("Background jobs are not enabled for this session."); } });

        expect(await stopKiroV3Command(noJobs.session, "call-1", "x"))
            .toEqual({ ok: false, reason: "Kiro cannot stop this command: Background jobs are not enabled for this session." });
    });

    it("says so when the job had already ended, or the reason did not reach Kiro", async () => {

        const ended = kiro({
            [KIRO_V3_JOB_MOVE]: { outcome: "moved", jobId: "job-1" },
            [KIRO_V3_JOB_CANCEL]: { jobs: [{ jobId: "job-1", wasRunning: false, confirmed: false }] }
        });

        expect(await stopKiroV3Command(ended.session, "call-1", "x"))
            .toEqual({ ok: false, reason: "The command ended before Kiro could stop it." });

        const untold = kiro({
            [KIRO_V3_JOB_MOVE]: { outcome: "moved", jobId: "job-1" },
            [KIRO_V3_JOB_CANCEL]: { jobs: [{ jobId: "job-1", wasRunning: true, confirmed: true }] },
            [KIRO_V3_STEER]: { queued: false }
        });

        expect(await stopKiroV3Command(untold.session, "call-1", "x"))
            .toMatchObject({ ok: false, reason: expect.stringContaining("The command was stopped, but Kiro was not told why.") });
    });

    it("is what the kiro-v3 extension stops with", () => {

        expect(kiroV3Extension.stopCommand).toBeDefined();
    });
});

/** A fake Claude SDK stream with the two calls a stop makes, recorded. */
function claudeStream(backgrounded = true) {

    const calls: string[] = [];
    const pending: unknown[] = [];
    let wake: (() => void) | undefined;

    async function* generate(): AsyncGenerator<unknown> {

        for (; ;) {

            while (pending.length)
                yield pending.shift();

            await new Promise<void>(resolve => { wake = resolve; });
        }
    }

    const stream = Object.assign(generate(), {
        backgroundTasks: async (id?: string) => { calls.push(`background ${id}`); return backgrounded; },
        stopTask: async (id: string) => { calls.push(`stop ${id}`); }
    });

    return {
        stream,
        calls,
        emit(message: unknown) {

            pending.push(message);

            const resume = wake;
            wake = undefined;
            resume?.();
        }
    };
}

function claude(stream: AsyncIterable<unknown>): ClaudeAgentSession {

    return new ClaudeAgentSession("test-session", stream as never, new MessageQueue(), new AbortController(), async () => undefined, undefined, () => undefined);
}

const tick = () => new Promise(resolve => setTimeout(resolve, 10));

describe("ClaudeAgentSession.stopCommand", () => {

    it("backgrounds the call, stops its task, and hands our result to the hook once", async () => {

        const fake = claudeStream();
        const session = claude(fake.stream);

        void session.send({ prompt: "go" });

        fake.emit({ type: "system", subtype: "task_started", task_id: "task-7", tool_use_id: "call-1", description: "npm test", task_type: "local_bash" });

        await tick();

        expect(await session.stopCommand("call-1", "wrong folder")).toEqual({ ok: true });
        expect(fake.calls).toEqual(["background call-1", "stop task-7"]);

        expect(session.takeStoppedResult("call-1")).toBe("User stopped this command. Reason: wrong folder");
        expect(session.takeStoppedResult("call-1")).toBeUndefined();
    });

    it("refuses a call Claude has not reported as a task, and one that already ended", async () => {

        const fake = claudeStream(false);
        const session = claude(fake.stream);

        expect(await session.stopCommand("call-1")).toEqual({ ok: false, reason: "The command has already ended." });

        void session.send({ prompt: "go" });

        expect((await session.stopCommand("call-1")).reason).toContain("Claude cannot stop this call on its own");

        fake.emit({ type: "system", subtype: "task_started", task_id: "task-7", tool_use_id: "call-1", description: "npm test" });

        await tick();

        expect(await session.stopCommand("call-1")).toEqual({ ok: false, reason: "The command has already ended." });
        expect(session.takeStoppedResult("call-1")).toBeUndefined();
    });

    it("forgets a task once Claude says it ended", async () => {

        const fake = claudeStream();
        const session = claude(fake.stream);

        void session.send({ prompt: "go" });

        fake.emit({ type: "system", subtype: "task_started", task_id: "task-7", tool_use_id: "call-1", description: "npm test" });
        fake.emit({ type: "system", subtype: "task_notification", task_id: "task-7", status: "completed", output_file: "", summary: "" });

        await tick();

        expect((await session.stopCommand("call-1")).reason).toContain("Claude cannot stop this call on its own");
    });

    it("swaps the stopped call's result in the PostToolUse hook, and leaves other calls alone", async () => {

        const results = new Map([["call-1", "User stopped this command."]]);

        const options = sessionOptions(
            { workingDirectory: process.cwd(), env: {} } as AgentSessionConfig,
            "sid", {}, new AbortController(), undefined, undefined, undefined, undefined,
            false, undefined, undefined, undefined, undefined,
            id => results.get(id));

        type Hook = (input: unknown) => Promise<unknown>;
        const hook = (options.hooks as { PostToolUse: { hooks: Hook[] }[] }).PostToolUse[0].hooks[0];

        expect(await hook({ tool_use_id: "call-1" })).toEqual({
            continue: true,
            hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: "User stopped this command." }
        });

        expect(await hook({ tool_use_id: "call-2" })).toEqual({ continue: true });
    });
});

/** A Copilot session over a fake SDK session whose task list is `tasks`. */
function copilot(tasks: unknown[], answers: { promoted?: boolean; cancelled?: boolean } = {}) {

    const calls: string[] = [];
    let emit: (event: unknown) => void = () => undefined;

    const sdk = {
        sessionId: "copilot-1",
        on: (handler: (event: unknown) => void) => { emit = handler; return () => undefined; },
        send: async () => "message-1",
        rpc: {
            tasks: {
                list: async () => ({ tasks }),
                promoteToBackground: async ({ id }: { id: string }) => { calls.push(`promote ${id}`); return { promoted: answers.promoted ?? true }; },
                cancel: async ({ id }: { id: string }) => { calls.push(`cancel ${id}`); return { cancelled: answers.cancelled ?? true }; }
            }
        }
    };

    const session = new CopilotAgentSession({} as never, sdk as never);

    return { session, calls, emit: (event: unknown) => emit(event) };
}

/** Copilot's start of a shell call. */
function started(callId: string, command: string): unknown {

    return { type: "tool.execution_start", data: { toolCallId: callId, toolName: "powershell", arguments: { command } } };
}

const shell = (id: string, command: string) => ({ type: "shell", id, command, status: "running", description: command });

describe("CopilotAgentSession.stopCommand", () => {

    it("finds the call's shell task by its command, backgrounds it, cancels it, and gives the hook our result once", async () => {

        const { session, calls, emit } = copilot([shell("shell-3", "npm test")]);

        void session.send({ prompt: "go" });

        emit(started("call-1", "npm test"));

        expect(await session.stopCommand("call-1", "too slow")).toEqual({ ok: true });
        expect(calls).toEqual(["promote shell-3", "cancel shell-3"]);

        expect(session.takeStoppedResult("powershell", { command: "npm test" })).toBe("User stopped this command. Reason: too slow");
        expect(session.takeStoppedResult("powershell", { command: "npm test" })).toBeUndefined();
    });

    it("takes the task whose id is the call's own id first", async () => {

        const { session, calls, emit } = copilot([shell("other", "npm test"), shell("call-1", "npm test")]);

        void session.send({ prompt: "go" });

        emit(started("call-1", "npm test"));

        expect(await session.stopCommand("call-1")).toEqual({ ok: true });
        expect(calls).toEqual(["promote call-1", "cancel call-1"]);
    });

    it("refuses when two running tasks have the same command, or none has it", async () => {

        const twice = copilot([shell("a", "npm test"), shell("b", "npm test")]);

        void twice.session.send({ prompt: "go" });

        twice.emit(started("call-1", "npm test"));

        expect((await twice.session.stopCommand("call-1")).reason).toContain("more than once");
        expect(twice.calls).toEqual([]);

        const none = copilot([shell("a", "npm run build")]);

        void none.session.send({ prompt: "go" });

        none.emit(started("call-1", "npm test"));

        expect(await none.session.stopCommand("call-1")).toEqual({ ok: false, reason: "Copilot does not list this command as running." });
    });

    it("keeps no result for the hook when Copilot will not move the command", async () => {

        const { session, emit } = copilot([shell("shell-3", "npm test")], { promoted: false });

        void session.send({ prompt: "go" });

        emit(started("call-1", "npm test"));

        expect((await session.stopCommand("call-1")).ok).toBe(false);
        expect(session.takeStoppedResult("powershell", { command: "npm test" })).toBeUndefined();
    });

    it("forgets a call once it completes, and refuses a call that is not a command", async () => {

        const { session, emit } = copilot([shell("shell-3", "npm test")]);

        void session.send({ prompt: "go" });

        emit(started("call-1", "npm test"));
        emit({ type: "tool.execution_complete", data: { toolCallId: "call-1", success: true } });

        expect((await session.stopCommand("call-1")).reason).toContain("Copilot cannot stop this call on its own");
    });

    it("swaps the stopped call's result in the post-tool hook, and leaves other calls alone", async () => {

        const config = sessionConfig(
            { workingDirectory: "C:/repo", env: {} } as AgentSessionConfig,
            undefined, undefined, undefined, false, undefined, undefined, undefined,
            (_tool, args) => (args as { command?: string }).command === "npm test" ? "User stopped this command." : undefined);

        const hook = config.hooks!.onPostToolUse!;
        const result = { textResultForLlm: "moved to background", resultType: "success" as const };

        expect(await hook({ toolName: "powershell", toolArgs: { command: "npm test" }, toolResult: result, sessionId: "s", timestamp: new Date(), workingDirectory: "C:/repo" }, { sessionId: "s" }))
            .toEqual({ modifiedResult: { textResultForLlm: "User stopped this command.", resultType: "success" } });

        expect(await hook({ toolName: "powershell", toolArgs: { command: "ls" }, toolResult: result, sessionId: "s", timestamp: new Date(), workingDirectory: "C:/repo" }, { sessionId: "s" }))
            .toBeUndefined();
    });
});
