import { LiveOutput } from "../liveOutput";

/** How often a running command's output is read. The same as claude-agent-acp. */
export const COMMAND_OUTPUT_POLL_MS = 500;

/**
 * What `getTaskOutput` answers: the command's newest output (only its last
 * part when `truncated`), and how many bytes it has written in all.
 */
interface TaskOutput {
    output: string;
    total_bytes: number;
    truncated: boolean;
}

/** One command being read, by its tool call id. */
interface Poll {
    taskId: string;
    timer: ReturnType<typeof setInterval>;

    /** A read is running. The next poll waits for it rather than queue behind it. */
    busy: boolean;

    /** How many bytes the command had written at the last read that was shown. */
    bytes: number;
}

/**
 * The output of Claude's commands while they run, for the `claude`
 * runtime.
 *
 * Claude Code sends no output of a running command: it comes only in the
 * tool result. But once a command has run for about 3 seconds, Claude
 * Code starts a task for it (`task_started` with `task_type:
 * "local_bash"`, not in the background) and writes the output to that
 * task, which the query's `getTaskOutput(taskId)` reads. A faster command
 * gets no task: its output comes with its result, as before.
 *
 * `getTaskOutput` is in SDK 0.3.328 but not in its types. Read from that
 * SDK and from claude-agent-acp 0.109.0, which reads Claude's command
 * output the same way.
 *
 * Each read is the command's newest output as a whole, so it replaces
 * what was shown. One read runs at a time; a read that fails is tried
 * again at the next poll. Reading stops at the command's result, at its
 * task's end, and at a read that holds fewer bytes than the last one
 * (Claude Code empties the task once the command ends).
 */
export class ClaudeCommandOutput {

    private readonly polls = new Map<string, Poll>();

    /** Cuts each output to its newest part, the same as every runtime's - see `LiveOutput`. */
    private readonly live: LiveOutput;

    /**
     * @param read  Reads a task's output - the query's `getTaskOutput`.
     * @param show  Shows a running call's output so far, and how many lines
     *              were cut from its front - undefined when Claude Code
     *              itself sent only the last part.
     * @param every How often to read, in milliseconds.
     * @param now   Given so a test can set the time.
     */
    constructor(
        private readonly read: (taskId: string) => Promise<unknown>,
        private readonly show: (callId: string, text: string, linesCut: number | undefined) => void,
        private readonly every = COMMAND_OUTPUT_POLL_MS,
        now?: () => number
    ) {

        this.live = new LiveOutput(now);
    }

    /**
     * Looks at one SDK message: starts reading a command's output when its
     * task starts, and stops when the command's result comes or its task
     * ends.
     */
    watch(message: unknown): void {

        const sent = (message ?? {}) as {
            type?: unknown;
            subtype?: unknown;
            task_id?: unknown;
            task_type?: unknown;
            is_backgrounded?: unknown;
            tool_use_id?: unknown;
            patch?: { status?: unknown; is_backgrounded?: unknown };
            message?: { content?: unknown };
        };

        if (sent.type === "system") {

            if (sent.subtype === "task_started"
                && sent.task_type === "local_bash"
                && sent.is_backgrounded === false
                && typeof sent.tool_use_id === "string" && sent.tool_use_id
                && typeof sent.task_id === "string" && sent.task_id) {

                this.start(sent.tool_use_id, sent.task_id);

                return;
            }

            // The task ended, or the command went to the background: its
            // result comes now, with no more output while it runs.
            const ended = sent.subtype === "task_notification"
                || (sent.subtype === "task_updated"
                    && (["completed", "failed", "killed"].includes(sent.patch?.status as string) || sent.patch?.is_backgrounded === true));

            if (ended && typeof sent.task_id === "string")
                for (const [callId, poll] of this.polls)
                    if (poll.taskId === sent.task_id)
                        this.stop(callId);

            return;
        }

        // A tool result: the command it answers has ended.
        if (sent.type === "user" && Array.isArray(sent.message?.content))
            for (const block of sent.message.content as Array<{ type?: unknown; tool_use_id?: unknown }>)
                if (block?.type === "tool_result" && typeof block.tool_use_id === "string")
                    this.stop(block.tool_use_id);

        // The turn ended: no command of it is still running in front.
        if (sent.type === "result")
            this.stopAll();
    }

    /** Stops reading every command - the session ended. */
    stopAll(): void {

        for (const callId of [...this.polls.keys()])
            this.stop(callId);
    }

    /** The commands being read now, by tool call id - for tests. */
    get reading(): string[] {

        return [...this.polls.keys()];
    }

    /** Reads one command's output once. Called on each poll; exported for tests. */
    async poll(callId: string): Promise<void> {

        const poll = this.polls.get(callId);

        if (!poll || poll.busy)
            return;

        poll.busy = true;

        try {

            const read = taskOutput(await this.read(poll.taskId));

            // Stopped while the read ran, or an answer it cannot use.
            if (this.polls.get(callId) !== poll || !read)
                return;

            // Fewer bytes than already shown: the command ended and its
            // task was emptied. Its result brings the whole output.
            if (read.total_bytes < poll.bytes) {

                this.stop(callId);

                return;
            }

            // Nothing new, or the read cut a character in two - the next
            // read has it whole.
            if (read.total_bytes === poll.bytes || !read.output || read.output.endsWith("�"))
                return;

            poll.bytes = read.total_bytes;

            const text = this.live.print(callId, read.output, "replace", !read.truncated);

            if (text)
                this.show(callId, text, this.live.linesCut(callId));

        } catch {

            // The read failed: tried again at the next poll.

        } finally {

            poll.busy = false;
        }
    }

    private start(callId: string, taskId: string): void {

        if (this.polls.has(callId))
            return;

        this.live.start(callId);

        const timer = setInterval(() => void this.poll(callId), this.every);

        // A command that runs on must not keep the program alive.
        (timer as { unref?(): void }).unref?.();

        this.polls.set(callId, { taskId, timer, busy: false, bytes: 0 });
    }

    private stop(callId: string): void {

        const poll = this.polls.get(callId);

        if (!poll)
            return;

        clearInterval(poll.timer);

        this.polls.delete(callId);
        this.live.end(callId);
    }
}

/** A `getTaskOutput` answer, or undefined for any other shape. */
function taskOutput(value: unknown): TaskOutput | undefined {

    const read = value as { output?: unknown; total_bytes?: unknown; truncated?: unknown } | undefined;

    return read && typeof read.output === "string" && typeof read.total_bytes === "number"
        ? { output: read.output, total_bytes: read.total_bytes, truncated: read.truncated === true }
        : undefined;
}
