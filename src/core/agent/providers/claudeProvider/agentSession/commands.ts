import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { stoppedCommandText } from "../../../AgentSession";
import { VALUE_LIMIT, clip } from "../../describe";
import { IDLE_TIMEOUT_MS, sdkMessage, type ClaudeAgentSession } from "../agentSession";

/*
 * The Compact button, and stopping one running command: its output so far, its result, and the tasks behind it.
 */

/**
 * The Compact button: Claude's own `/compact`, sent as a turn. Claude
 * writes a summary of the conversation and carries on from it, so it
 * costs a model call. Refused while a turn runs.
 *
 * Whether it worked is read from what the CLI says during that turn:
 * a `compact_boundary` means it did, a `status` with
 * `compact_result: "failed"` says why it did not. A message sent while
 * it runs is refused - see {@link refusedWhileCompacting}.
 */
export async function compact(session: ClaudeAgentSession): Promise<{ ok: boolean; reason?: string }> {

    if (session.state === "ended")
        return { ok: false, reason: "The session has ended." };

    if (session.state === "working")
        return { ok: false, reason: "A turn is still running. Compact once it has finished." };

    const compaction: { done: boolean; failed?: string; answer?: string } = { done: false };

    session.compaction = compaction;

    // Registered before the message is queued - see `sendAndWait`.
    const settled = session.turn(IDLE_TIMEOUT_MS);

    session.state = "working";

    session.queue.push(sdkMessage({ prompt: "/compact" }, session.id));

    try {

        await settled;

    } catch (error) {

        return { ok: false, reason: `Claude could not compact: ${error instanceof Error ? error.message : String(error)}` };

    } finally {

        session.compaction = undefined;
    }

    if (compaction.failed)
        return { ok: false, reason: `Claude did not compact: ${compaction.failed}` };

    if (!compaction.done)
        return {
            ok: false,
            reason: compaction.answer?.trim()
                ? `Claude did not compact: ${clip(compaction.answer, VALUE_LIMIT)}`
                : "Claude did not compact - there may be nothing to compact yet."
        };

    return { ok: true };
}

/**
 * The Stop button on a running command's row: only that command
 * stops, and the turn goes on. Three steps with the SDK's own calls:
 *
 *   1. Note the result the model gets - see {@link takeStoppedResult}.
 *   2. `backgroundTasks(callId)` - the call returns at once, its
 *      result swapped for ours by the `PostToolUse` hook.
 *   3. `stopTask(taskId)` - the command, now a background task, ends.
 *
 * Read from the SDK's types, not yet seen working.
 */
export async function stopCommand(session: ClaudeAgentSession, callId: string, reason?: string): Promise<{ ok: boolean; reason?: string }> {

    if (session.state !== "working")
        return { ok: false, reason: "The command has already ended." };

    const taskId = session.tasks.get(callId);
    const query = session.stream as { backgroundTasks?(toolUseId?: string): Promise<boolean>; stopTask?(taskId: string): Promise<void> } | undefined;

    if (!taskId || !query?.backgroundTasks || !query.stopTask)
        return { ok: false, reason: "Claude cannot stop this call on its own. Use Stop in the message box to stop the whole turn." };

    session.stoppedResults.set(callId, stoppedCommandText(reason));

    try {

        if (!await query.backgroundTasks(callId)) {

            session.stoppedResults.delete(callId);

            return { ok: false, reason: "The command has already ended." };
        }

    } catch (error) {

        session.stoppedResults.delete(callId);

        return { ok: false, reason: `Claude cannot stop this command: ${error instanceof Error ? error.message : String(error)}` };
    }

    try {

        await query.stopTask(taskId);

    } catch (error) {

        return {
            ok: false,
            reason: `Claude moved the command to the background but did not stop it: ${error instanceof Error ? error.message : String(error)}`
        };
    }

    return { ok: true };
}

/** The result for a stopped command, once - the `PostToolUse` hook's read. See {@link stopCommand}. */
export function takeStoppedResult(session: ClaudeAgentSession, callId: string): string | undefined {

    const text = session.stoppedResults.get(callId);

    session.stoppedResults.delete(callId);

    return text;
}

/**
 * A running command's output so far, read from its task. The query's
 * `getTaskOutput` is in SDK 0.3.328 but not in its types.
 */
export async function readTaskOutput(session: ClaudeAgentSession, taskId: string): Promise<unknown> {

    const query = session.stream as { getTaskOutput?(taskId: string): Promise<unknown> } | undefined;

    if (!query?.getTaskOutput)
        throw new Error("This Claude SDK cannot read a running command's output.");

    return query.getTaskOutput(taskId);
}

/** Keeps {@link tasks} current. */
export function watchTasks(session: ClaudeAgentSession, message: SDKMessage): void {

    if (message.type !== "system")
        return;

    if (message.subtype === "task_started" && message.tool_use_id)
        session.tasks.set(message.tool_use_id, message.task_id);

    if (message.subtype === "task_notification")
        for (const [callId, taskId] of session.tasks)
            if (taskId === message.task_id)
                session.tasks.delete(callId);
}
