import { fileTotalsStore } from "../claudeTotals";
import { ClaudeCommandOutput } from "../claudeCommandOutput";
import { lastAccount, rememberAccount } from "../../accountCache";
import type { AskPermission } from "../../../models/run";
import type { PermissionGate } from "../../permissions";

import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { ASK_TOOL_FULL_NAME } from "../askTool";
import { AgentEvent, AgentMessage, AgentSession, AgentSessionStatus, AskDesk, allowedNotice, AskRequest, PendingAsk } from "../../AgentSession";
import { ClaudeEventTranslator } from "./eventTranslator";
import type { DeleteSession } from "./claudeSdk";
import { CLAUDE_MODES, claudeEffort } from "./aiSettings";
import { pump } from "./sessionReading";
import { refusedCommand, refusedWhileCompacting } from "./sessionGuard";
import { showKeptAccount } from "./sessionReports";
import { compact, readTaskOutput, stopCommand, takeStoppedResult, watchTasks } from "./agentSession/commands";

/*
 * One running Claude session: sending messages, answering, stopping, and its queue of messages.
 */

/**
 * One Claude conversation.
 *
 * Holds the three things that stand in for the session object the SDK
 * does not have: the queue feeding its prompt iterable, the generator
 * its output arrives on, and the controller that ends both.
 *
 * Exported for the tests. Constructing one starts no process; that
 * happens when the first message lands on the queue.
 */
export class ClaudeAgentSession implements AgentSession {

    state: AgentSessionStatus = "idle";

    private readonly handlers = new Set<(event: AgentEvent) => void>();

    /**
     * Who is waiting for the current turn to end. A set rather than one
     * slot because `sendAndWait` may be called again before the first
     * has settled, and both callers are owed the same answer.
     */
    private readonly waiting = new Set<{ resolve(): void; reject(error: Error): void }>();

    /**
     * Per session, because everything it remembers belongs to one
     * conversation. Given the on-disk totals, so a reopened conversation
     * does not bill its earlier turns again - see `claudeTotals.ts`.
     */
    readonly translator = new ClaudeEventTranslator(undefined, fileTotalsStore(), (call, outcome) => this.afterTool?.(call, outcome));

    /** The person's `afterTool` hooks, from our permission check - set by the provider when there is one. */
    public afterTool?: PermissionGate["afterTool"];

    /**
     * The background tasks the CLI says are live right now.
     *
     * Replaced wholesale on every `background_tasks_changed`, never
     * merged: the SDK publishes the full set so a missed message cannot
     * leave a stale entry.
     */
    background = new Set<string>();

    /**
     * The task each running tool call started, by `tool_use_id` - a shell
     * command is a `local_bash` task. From `task_started`, dropped on its
     * `task_notification`. What {@link stopCommand} stops.
     */
    readonly tasks = new Map<string, string>();

    /** What the model is told for each stopped command, by `tool_use_id`, until the `PostToolUse` hook takes it. */
    readonly stoppedResults = new Map<string, string>();

    /** Reads a running command's output and shows it on its row - see `claudeCommandOutput.ts`. */
    readonly commandOutput = new ClaudeCommandOutput(
        taskId => readTaskOutput(this, taskId),
        (callId, text, linesCut) => this.emit({
            name: "get_task_output", raw: undefined, kind: "tool.output", callId, text,
            ...(linesCut !== undefined ? { linesCut } : {})
        }));

    /**
     * A turn whose `result` arrived while background work it started is
     * still running, and how many times the agent has been asked to
     * carry on. The SDK documents this gap: a backgrounded sub-agent
     * outlives the result. Settling then would record "waiting on their
     * results" as the answer, so nothing settles until the set is empty.
     */
    parked?: { continuations: number };

    /** Questions waiting on a person, by id. See {@link AskDesk}. */
    readonly asks = new AskDesk(event => this.emit(event));

    /**
     * Whether a context report has ever been published on this session.
     *
     * Only the first one is asked for early - see the `init` branch in
     * {@link publish}. After that every turn ends with one, and the
     * last one stays on screen while the next turn runs, so asking
     * again at the start of turn two would buy nothing.
     */
    contextReported = false;

    /** The slash commands were kept once this session - see {@link reportCommands}. */
    commandsReported = false;

    constructor(
        public readonly id: string,
        stream: AsyncIterable<SDKMessage>,
        readonly queue: MessageQueue,
        private readonly abortController: AbortController,
        private readonly deleteSession: DeleteSession,
        signal: AbortSignal | undefined,
        readonly log: (text: string, stream?: "stdout" | "stderr" | "system") => void,

        /** Whether this session is carrying on an earlier conversation - see {@link resumable}. */
        public readonly resumed = false,

        /** Why not, when it is not - see {@link AgentSession.resumeFailure}. */
        public readonly resumeFailure?: string,

        /** Told the runtime's tool list when the session is up - see `claudeTools.ts`. */
        readonly onTools?: (tools: readonly unknown[]) => void,

        /** Reads the title Claude gave the conversation - see {@link reportTitle}. */
        readonly readTitle?: () => Promise<string | undefined>,

        /**
         * Where the account is kept between sessions - see {@link reportAccount}.
         * Left out (the tests), nothing is kept or read back.
         */
        readonly accounts?: { remember: typeof rememberAccount; last: typeof lastAccount }
    ) {

        pump(this, stream);

        // An already-aborted signal never fires its listener. That is a
        // Stop that landed while the session was being built, and it
        // must still win: dispose now, before the first prompt can start
        // the child process.
        if (signal?.aborted)
            void this.dispose();
        else
            signal?.addEventListener("abort", () => void this.abort("the run was stopped"));
    }

    public get status(): AgentSessionStatus {

        return this.state;
    }

    public async send(message: AgentMessage): Promise<void> {

        this.ensureUsable();

        const refused = refusedCommand(this, message) ?? refusedWhileCompacting(this);

        if (refused) {

            this.emit({ kind: "error", name: "claude.refused", message: refused.message, raw: refused });
            this.emit({ kind: "idle", name: "claude.refused", raw: refused });

            return;
        }

        this.state = "working";

        showKeptAccount(this);

        this.queue.push(sdkMessage(message, this.id));
    }

    /**
     * `send` returns as soon as the prompt is queued; this one waits for
     * the turn to end.
     *
     * The SDK emits exactly one `result` per turn, and foreground
     * sub-agents are inside it (the Task tool call does not return until
     * its sub-agent finishes). A backgrounded sub-agent can outlive the
     * result, so the wait is also gated on an empty task set from
     * `background_tasks_changed`. See `publish` and `resume`.
     *
     * The default timeout only stops an infinite wait on a session that
     * never reports; the task's own `timeout:` is the real limit.
     */
    public async sendAndWait(message: AgentMessage, timeoutMs: number | null = IDLE_TIMEOUT_MS): Promise<void> {

        this.ensureUsable();

        const refused = refusedCommand(this, message) ?? refusedWhileCompacting(this);

        if (refused) {

            this.emit({ kind: "error", name: "claude.refused", message: refused.message, raw: refused });

            throw refused;
        }

        // Registered before the message is queued, so a turn that
        // finishes quickly cannot land its result between the two.
        const settled = this.turn(timeoutMs);

        this.state = "working";

        showKeptAccount(this);

        this.queue.push(sdkMessage(message, this.id));

        await settled;
    }

    /**
     * Stops the turn in flight.
     *
     * `interrupt()` is the SDK's way to end a turn and keep the session
     * usable, so it goes first. It is a request to the child process,
     * not a guarantee, so the turn gets a short grace period and a
     * session that does not end in time is disposed. That kills the
     * child and settles every waiter now instead of at the backstop
     * timeout.
     *
     * A session with no turn running is left alone: a held, idle
     * conversation must survive the Stop of a run that no longer owns
     * it.
     *
     * @param graceMs How long the interrupt gets before dispose. A
     * parameter so tests do not wait out the real grace.
     */
    /** Stops the turn, and says so in the log with `reason` - see the ACP session's `abort`. */
    public async abort(reason: string = "Stop was pressed", graceMs = ABORT_GRACE_MS): Promise<void> {

        // A parked turn left here would ask the agent to carry on after
        // the person said to stop.
        this.parked = undefined;

        if (this.state !== "working")
            return;

        // An open question would hold the tool callback, and the turn,
        // past the Stop.
        this.asks.abandon("The turn was stopped before the question was answered.");

        this.emit({ name: "interrupt", raw: { reason }, kind: "notice", text: `Sent interrupt: ${reason}.` });

        // Registered before the interrupt, so a turn that ends promptly
        // cannot settle in the gap and leave this wait to time out.
        const settled = this.turn(graceMs);

        const stream = this.stream as { interrupt?(): Promise<unknown> } | undefined;

        stream?.interrupt?.().catch(() => undefined);

        try {

            await settled;

        } catch {

            // The grace ran out, or the turn failed. Dispose is
            // idempotent, so the already-failed case costs nothing.
            await this.dispose();
        }
    }

    public async dispose(): Promise<void> {

        if (this.state === "ended")
            return;

        this.state = "ended";
        this.handlers.clear();
        this.parked = undefined;
        this.commandOutput.stopAll();

        this.asks.abandon("The session ended before the question was answered.");

        // Closing the queue ends the prompt iterable, which is how the
        // SDK is told the conversation is over; aborting then stops the
        // child process whether or not it noticed. The transcript on
        // disk survives both, so the session can be resumed later.
        this.queue.close();

        this.abortController.abort();

        this.settle(undefined);
    }

    public async delete(): Promise<void> {

        if (this.state === "ended")
            return;

        const id = this.id;

        try {

            // Before dispose, so this does not race the child process's
            // own shutdown writes.
            await this.deleteSession(id);

        } catch (error) {

            // Documented to throw when the session is not found, which
            // is normal for a session that never persisted anything.
            // Not a reason to leave a child process running.
            this.log(
                `Session transcript was not deleted: `
                + `${error instanceof Error ? error.message : String(error)}`,
                "stderr");

        } finally {

            await this.dispose();
        }
    }

    public on(handler: (event: AgentEvent) => void): () => void {

        this.handlers.add(handler);

        return () => this.handlers.delete(handler);
    }

    /**
     * Puts a question to whoever is watching, and waits.
     *
     * Raised as an `ask` event with a fresh id; the promise settles when
     * {@link respond} names that id. Called from the `ask_user` tool's
     * handler while the agent is blocked on the call, so a pending
     * question reads as `working`, not `idle`.
     */
    public ask(request: AskRequest): PendingAsk {

        this.ensureUsable();

        return this.asks.ask(request, ASK_TOOL_FULL_NAME);
    }

    /** A tool call allowed without asking a person - see `allowedNotice`. */
    public allowedWithoutAsking(permission: AskPermission, raw: unknown, callId?: string): void {

        this.emit(allowedNotice("canUseTool", raw, permission, callId));
    }

    public async respond(askId: string, answer: string): Promise<void> {

        this.asks.respond(askId, answer);
    }

    /** Kept so `abort` can reach `interrupt` and a mode change `setPermissionMode`; `pump` owns the iteration. */
    stream?: AsyncIterable<SDKMessage>;

    /** The permission mode this session is in - see {@link CLAUDE_MODES}. */
    public agentMode?: string;

    /**
     * Puts the session in a mode from {@link CLAUDE_MODES}, between turns -
     * the compose box's pick. Anything else is refused and logged.
     */
    public async setAgentMode(mode: string | undefined): Promise<void> {

        const wanted = mode?.trim();

        if (!wanted || wanted === (this.agentMode ?? "default"))
            return;

        if (!CLAUDE_MODES.some(one => one.id === wanted)) {

            this.log(`Mode '${wanted}' is not offered - only ${CLAUDE_MODES.map(one => one.name).join(" and ")}.`, "system");

            return;
        }

        await this.setPermissionMode(wanted);

        this.log(`Mode: ${CLAUDE_MODES.find(one => one.id === wanted)!.name} (set on the session).`, "system");
    }

    /**
     * Changes how hard the model thinks for the rest of the session - the
     * compose box's Effort pick, between turns. Undefined goes back to the
     * model's own default. A level Claude does not know is refused and
     * logged.
     */
    public async setEffort(effort: string | undefined): Promise<void> {

        const wanted = effort?.trim() ? claudeEffort(effort, this.log) : undefined;

        if (effort?.trim() && !wanted)
            return;

        if ((wanted ?? "") === (this.effort ?? ""))
            return;

        const query = this.stream as { applyFlagSettings?(settings: { effortLevel?: string | null }): Promise<void> } | undefined;

        if (!query?.applyFlagSettings)
            throw new Error("The Claude session cannot change its effort yet - send a message first.");

        await query.applyFlagSettings({ effortLevel: wanted ?? null });

        this.effort = wanted;

        this.log(`Effort: ${wanted ?? "the model's default"} (set on the session).`, "system");
    }

    /** The effort level this session runs at, when one was picked - see {@link setEffort}. */
    public effort?: string;

    /** What the CLI has said so far about a Compact that is running - see {@link compact}. */
    compaction?: { done: boolean; failed?: string; answer?: string };

    /** See compact in agentSession/commands.ts. */
    public compact(): Promise<{ ok: boolean; reason?: string }> {
        return compact(this);
    }

    /** See stopCommand in agentSession/commands.ts. */
    public stopCommand(callId: string, reason?: string): Promise<{ ok: boolean; reason?: string }> {
        return stopCommand(this, callId, reason);
    }

    /** See takeStoppedResult in agentSession/commands.ts. */
    public takeStoppedResult(callId: string): string | undefined {
        return takeStoppedResult(this, callId);
    }

    /** See watchTasks in agentSession/commands.ts. */
    watchTasks(message: SDKMessage): void {
        return watchTasks(this, message);
    }

    async setPermissionMode(mode: string): Promise<void> {

        const query = this.stream as { setPermissionMode?(mode: string): Promise<void> } | undefined;

        if (!query?.setPermissionMode)
            throw new Error("The Claude session cannot change its mode yet - send a message first.");

        await query.setPermissionMode(mode);

        this.agentMode = mode;
    }

    /** A fresh account went out this session - a kept copy landing later is older, and not shown. */
    accountReported = false;

    /** The kept copy was asked for - once, on the first message. */
    keptAccountAsked = false;

    /** The last title {@link reportTitle} sent, so the same one is not sent after every turn. */
    titleSent?: string;

    /**
     * The background work finished under a parked turn.
     *
     * The agent's last word was a holding line, and a sub-agent's own
     * prose is not the task's answer (see `collect` in `ai@1`), so the
     * agent gets one more turn to use the results. Capped, because a
     * turn that backgrounds work again on each continuation could go
     * round forever. At the cap the turn settles on what there is.
     */
    resume(): void {

        const parked = this.parked;

        if (!parked)
            return;

        if (parked.continuations >= MAX_CONTINUATIONS) {

            this.parked = undefined;
            this.state = "idle";

            this.emit(backgroundNotice(
                `Background work finished, but the agent has already been asked to continue `
                + `${MAX_CONTINUATIONS} times - taking the turn as it stands.`));

            this.settle(undefined);

            return;
        }

        parked.continuations++;

        this.state = "working";

        // Announced, because the next turn is one nobody typed.
        this.emit(backgroundNotice("Background work finished - asking the agent to carry on."));

        this.queue.push(sdkMessage({ prompt: CONTINUE_PROMPT }, this.id));
    }

    emit(event: AgentEvent): void {

        for (const handler of [...this.handlers])
            handler(event);
    }

    /** A promise for the end of the current turn, with a backstop. `timeoutMs` `null` is no backstop at all - see `AgentSession.sendAndWait`. */
    turn(timeoutMs: number | null): Promise<void> {

        return new Promise<void>((resolve, reject) => {

            const waiter = {

                resolve: () => {
                    if (timer !== undefined)
                        clearTimeout(timer);
                    this.waiting.delete(waiter);
                    resolve();
                },

                reject: (error: Error) => {
                    if (timer !== undefined)
                        clearTimeout(timer);
                    this.waiting.delete(waiter);
                    reject(error);
                }
            };

            const timer = timeoutMs === null
                ? undefined
                : setTimeout(
                    () => waiter.reject(new Error(`Timeout after ${timeoutMs}ms waiting for the turn to complete`)),
                    timeoutMs);

            this.waiting.add(waiter);
        });
    }

    /** Ends every wait on the current turn, successfully or not. */
    settle(error?: Error): void {

        for (const waiter of [...this.waiting])
            error ? waiter.reject(error) : waiter.resolve();
    }

    /**
     * A message queued after `dispose` would go nowhere and its waiter
     * would sit on the backstop timeout for an hour. Throwing turns
     * that into an ordinary task failure the run can finish on.
     */
    private ensureUsable(): void {

        if (this.state === "ended")
            throw new Error("The Claude session has ended and cannot take another message.");
    }
}

/**
 * The prompt side of a session: messages in from `send`, out through an
 * async iterable the SDK owns.
 *
 * The iterable must not return between turns, because the conversation
 * lives exactly as long as it does. An empty queue waits; only `close`
 * ends it. Exported for the tests.
 */
export class MessageQueue {

    private readonly pending: SDKUserMessage[] = [];

    private wake?: () => void;

    private closed = false;

    public push(message: SDKUserMessage): void {

        this.pending.push(message);

        this.signal();
    }

    public close(): void {

        this.closed = true;

        this.signal();
    }

    public async *stream(): AsyncGenerator<SDKUserMessage> {

        for (; ;) {

            while (this.pending.length)
                yield this.pending.shift() as SDKUserMessage;

            if (this.closed)
                return;

            await new Promise<void>(resolve => { this.wake = resolve; });
        }
    }

    private signal(): void {

        const wake = this.wake;

        this.wake = undefined;

        wake?.();
    }
}

/**
 * Backstop against waiting forever on a turn that never reports. The
 * task's own `timeout:` is the real policy.
 */
export const IDLE_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * How long an interrupted turn gets to end on its own before `abort`
 * escalates to `dispose`. Long enough for the CLI to wind down a tool
 * call, short enough that Stop still feels like stopping.
 */
export const ABORT_GRACE_MS = 5000;

/**
 * How many times an agent may be asked to carry on after backgrounded
 * work lands. More than one because carrying on can start more work;
 * capped because it could go round forever.
 */
export const MAX_CONTINUATIONS = 3;

/**
 * What the agent is told when its background work lands. Not new
 * instructions: the agent already has the task, and this only says the
 * results it was waiting for have arrived.
 */
export const CONTINUE_PROMPT =
    "The work you started in the background has finished and its results are above. "
    + "Carry on and finish what you were asked to do.";

/** The engine's own line about a parked turn - see `resume`. */
export function backgroundNotice(text: string): AgentEvent {

    return { kind: "notice", name: "background_tasks_changed", raw: undefined, text };
}

/**
 * How long a turn will wait for the CLI's context report before
 * finishing without one.
 *
 * The turn is over and the process is idle, so an answer takes
 * milliseconds. This is the ceiling for a CLI that never answers at
 * all - long enough not to lose a slow one, short enough that nobody
 * watching thinks the turn has hung.
 */
export const CONTEXT_TIMEOUT_MS = 3000;

/** The id this runtime is registered under - what its slash commands are kept as. */
export const CLAUDE_RUNTIME = "claude";

/**
 * How long to wait for Claude's own title for the chat - a read of the
 * session's file on this machine, so it normally takes a few
 * milliseconds. See {@link ClaudeAgentSession.reportTitle}.
 */
export const TITLE_TIMEOUT_MS = 2000;

/** `work`, or a rejection once `ms` has passed - whichever lands first. */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {

    return new Promise<T>((resolve, reject) => {

        const timer = setTimeout(() => reject(new Error(`No answer within ${ms}ms.`)), ms);

        work.then(
            value => { clearTimeout(timer); resolve(value); },
            error => { clearTimeout(timer); reject(error); });
    });
}

/** `used` as a whole-number share of `size`. */
export function percent(used: number, size: number): number {

    return size > 0 ? Math.round((used / size) * 100) : 0;
}

/**
 * An engine message as the SDK's user message.
 *
 * Attachments become paths named in the prompt: this SDK has no
 * file-attachment field, and its agent reads files with the Read tool.
 */
export function sdkMessage(message: AgentMessage, sessionId: string): SDKUserMessage {

    const attachments = message.attachments ?? [];

    const content = attachments.length
        ? `${message.prompt}\n\nAttached files (read these first):\n`
        + attachments.map(a => `- ${a.name ? `${a.name}: ` : ""}${a.path}`).join("\n")
        : message.prompt;

    return {
        type: "user",
        message: { role: "user", content },
        parent_tool_use_id: null,
        session_id: sessionId
    };
}
