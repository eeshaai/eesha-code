import { ChildProcessWithoutNullStreams } from "child_process";
import { logger } from "../../../logging/logger";

import { AskPermission } from "../../../models/run";
import { AcpExtension, AcpExtensionReader, AcpExtensionRequestHandler, AcpExtensionSession } from "../acpExtensions";
import { openInBrowser } from "../../../process/openInBrowser";
import { lastAccount, rememberAccount } from "../../accountCache";
import { AcpPermissionToolCall } from "../acpApproval";
import type { PermissionGate } from "../../permissions";
import { AgentEvent, AgentMessage, AgentSession, AgentSessionStatus, AskDesk, allowedNotice, type AskHook, AskRequest, type CompactResult, PendingAsk, stoppedCommandText } from "../../AgentSession";
import { AcpSubagents } from "../acpSubagents";
import { AUTH_STATUS_UPDATE, authStatusAccount, authStatusNotice } from "../acpAuthStatus";
import { AcpEventTranslator } from "./eventTranslator";
import { ELICITATION_CREATE, PROMPT, REQUEST_PERMISSION, SESSION_CANCEL, SET_CONFIG_OPTION, STEER, type AcpActiveSession, type AcpAgentContext, type AcpConnection, type AcpPromptResponse, type AcpRequestOptions } from "./acpSdk";
import { EFFORT_DEFAULT, applyAgentMode, applyEffort, modeGuardOf } from "./aiSettings";
import { afterTurn, publish, publishError, pump, start, stopRead, withCallInput } from "./sessionReading";
import { refusedCommand } from "./sessionGuard";
import { sdkMessage } from "./promptMessage";

export { takesImages, IMAGE_TYPES, sdkMessage } from "././promptMessage";

/*
 * One running ACP session: sending messages, answering, stopping, and reading what the agent sends back.
 */

/**
 * One ACP conversation.
 *
 * Holds its own child process and connection - closing one ends the
 * agent and this session together, so two sessions never share a
 * process.
 *
 * A background pump drains `activeSession.nextUpdate()` for the whole
 * life of the session, independent of any one `send`/`sendAndWait`
 * call - `session/update` notifications can arrive between turns
 * (`available_commands_update`, `usage_update`) and the SDK's own queue
 * has to be drained regardless of whether anything is currently
 * awaiting a turn.
 *
 * Exported so tests can construct one directly, with fake ACP
 * dependencies - no SDK, no child process.
 */
export class AcpAgentSession implements AgentSession {

    public readonly id: string;

    /**
     * `true` when a resume was asked for and `session/load` reopened it,
     * `false` when it was asked for and could not be, `undefined` when
     * nothing was asked. See {@link AgentSession.resumed}.
     */
    public readonly resumed?: boolean;

    public readonly resumeFailure?: string;

    state: AgentSessionStatus = "idle";

    readonly handlers = new Set<(event: AgentEvent) => void>();

    readonly translator = new AcpEventTranslator();

    /** Which sub agent sent each update, from the marks the runtime's extension reads - see `acpSubagents.ts`. */
    readonly subagents: AcpSubagents;

    /** The person's `afterTool` hooks, from our permission check - set by the provider when there is one. */
    public afterTool?: PermissionGate["afterTool"];

    /**
     * Questions waiting on a person, by id - each holding the promise
     * `askElicitation` is blocked on while the agent's own
     * `elicitation/create` request sits open on the connection. See
     * {@link AskDesk}.
     */
    private readonly asks = new AskDesk(event => publish(this, event));

    disposed = false;

    /**
     * Called by the pump once it has published everything a turn's
     * `stop` brings - the stored answer, the bill, the stop reason, the
     * idle. Set by {@link stopRead} just before a prompt goes out.
     *
     * Needed because `prompt()` resolves at the same moment the SDK
     * queues that `stop`, not after the pump has read it. With updates
     * still queued ahead of it (the last chunks and the reply often come
     * in one read), `sendAndWait` would return first and `ai@1` would
     * dispose the session - the turn's stored answer would reach nobody.
     */
    onStop?: () => void;

    /**
     * The running turn's own switch for giving up on its `session/prompt`
     * - a new one per turn, see {@link giveUpAfter}. Left in place after
     * the turn ends, so {@link gaveUpOn} can still tell what it did.
     */
    private turnStop?: AbortController;

    /** What vendor extensions keep for this session - see `AcpExtensionTurn.note`. */
    private readonly notes = new Map<string, unknown>();

    /**
     * The session as vendor extensions see it: the translator's bill,
     * this session's notes, and a way to ask the agent something.
     */
    readonly extensionView: AcpExtensionSession = {
        sessionId: "",
        charge: (spend, note, calls) => this.translator.charge(spend, note, calls),
        note: (key, value) => { this.notes.set(key, value); },
        noted: key => this.notes.get(key),
        print: (callId, piece, how) => this.translator.print(callId, piece, how),
        linesCut: callId => this.translator.linesCut(callId),
        request: (method, params) => this.ctx.request(method, params),
        prompt: text => this.answerTo(text),

        // The address is never logged: it can be a sign-in link.
        openLink: url => openInBrowser(url, error => logger.warning(`Could not open the browser: ${error.message}`)),

        cancel: () => this.ctx.notify(SESSION_CANCEL, { sessionId: this.id }).catch(() => undefined)
    };

    constructor(
        private readonly child: ChildProcessWithoutNullStreams,
        private readonly connection: AcpConnection,
        readonly ctx: AcpAgentContext,
        readonly activeSession: AcpActiveSession,
        signal?: AbortSignal,

        /** Set only when a resume was actually asked for and could not be honoured. */
        resumeFailure?: string,

        /** Whether a resume that was asked for worked. Left out, a failure implies `false` and no failure implies nothing was asked. */
        resumed?: boolean,

        /** This runtime's vendor extensions - see `acpExtensions.ts`. None, left out. */
        readonly extensions: readonly AcpExtension[] = [],

        /**
         * The runtime's id (`kiro-cli`) - what account usage is kept
         * under, see `accountCache.ts`. Left out, nothing is kept or
         * shown from the cache.
         */
        readonly runtime?: string,

        /** Where account usage is kept - for tests; the real file is in the profile folder. */
        readonly accounts: { remember: typeof rememberAccount; last: typeof lastAccount } =
            { remember: rememberAccount, last: lastAccount }
    ) {

        this.id = activeSession.sessionId;
        this.subagents = new AcpSubagents(extensions.find(extension => extension.subagents)?.subagents);
        this.extensionView = { ...this.extensionView, sessionId: this.id };
        this.resumeFailure = resumeFailure;
        this.resumed = resumed ?? (resumeFailure !== undefined ? false : undefined);

        void pump(this);

        signal?.addEventListener("abort", () => void this.abort("the run was stopped"));
    }

    public get status(): AgentSessionStatus {

        return this.state;
    }

    public async send(message: AgentMessage): Promise<void> {

        const refused = refusedCommand(this, message);

        if (refused) {

            publishError(this, refused);
            publish(this, { name: PROMPT, raw: refused, kind: "idle" });

            return;
        }

        // A message sent while a turn runs: to that turn, on a runtime
        // whose extension can (Kiro v3). Nothing about the running turn is
        // reset - it is still the same turn.
        if (this.state === "working" && !message.attachments?.length) {

            const steering = this.extensions.find(extension => extension.steer);

            if (steering?.steer) {

                const result = await steering.steer(this.extensionView, message.prompt);

                if (!result.ok)
                    publish(this, { name: STEER, raw: result, kind: "notice", text: result.reason ?? "The agent did not take the message. Send it again." });

                return;
            }
        }

        this.state = "working";
        this.translator.reset();
        start(this);

        const stopped = stopRead(this);

        message = this.withPreface(message);

        // Fired, not awaited - `send` delivers and returns. The pump
        // loop still reads every update this turn produces; only the
        // resolution of the turn itself goes unawaited here. The
        // extensions' after-turn step runs once the pump has read the
        // turn's `stop`, so what it says comes after the turn's answer,
        // and the panel that called this is still listening then.
        this.prompt(message)
            .then(() => stopped)
            .then(() => afterTurn(this))
            .catch(error => {

                publishError(this, error);

                // The turn is over, failed. Said as idle too - the same
                // as `ClaudeProvider` does on a failed result - since a
                // failed turn sends no `stop` for the pump to report.
                // Without it the chat would show "working" forever after a
                // network drop, and the plan would never hear the wave end.
                if (this.disposed)
                    return;

                this.state = "idle";
                this.asks.abandon("The turn ended without an answer.");
                publish(this, { name: PROMPT, raw: error, kind: "idle" });
            });
    }

    /**
     * `session/prompt`'s own response resolves exactly when the turn is
     * truly finished - including any tool call it spawned - which is a
     * protocol-level guarantee this SDK honours (`claude-agent-acp` holds
     * the response until a long tool call completes). No drain-polling is needed here for that reason -
     * the timeout below is only a backstop against a session that never
     * settles at all.
     */
    public async sendAndWait(message: AgentMessage, timeoutMs: number | null = IDLE_TIMEOUT_MS): Promise<void> {

        const refused = refusedCommand(this, message);

        if (refused) {

            publishError(this, refused);

            throw refused;
        }

        this.state = "working";
        this.translator.reset();
        start(this);

        const stopped = stopRead(this);

        try {

            const turn = this.prompt(this.withPreface(message));

            // `null` is no backstop - see `AgentSession.sendAndWait`.
            await (timeoutMs === null ? turn : withTimeout(turn, timeoutMs));

            // The turn is over, but the pump may not have read its
            // `stop` yet - see `onStop`.
            await stopped;

            // Before this returns, not after: `ai@1` stops listening and
            // disposes the session the moment it is released, so an
            // event published later would reach nobody. The same reason
            // `ClaudeProvider` waits for its context report here.
            await afterTurn(this);

        } catch (error) {

            // Published as well as thrown. The caller gets the failure
            // either way, but a surface watching the conversation only
            // ever sees events - without this, a `sendAndWait` failure
            // would leave a chat that simply stopped.
            publishError(this, error);

            throw error;

        } finally {

            this.state = "idle";

            // A question still open here is not a real one: the
            // protocol's own guarantee is that `session/prompt` does not
            // resolve while a tool call it spawned is still running, and
            // an elicitation is exactly that. Closed here rather than
            // left to lock the next turn's box forever over a question
            // nobody is still asking.
            this.asks.abandon("The turn ended without an answer.");
        }
    }

    /**
     * Tells the agent to stop the turn, and says so in the log with
     * `reason`. The agent marks every tool still running as "cancelled
     * by the user" - but it does the same when it aborts on its own, so
     * without this line the log cannot tell the two apart.
     *
     * @param graceMs How long the agent gets to end the turn before this
     * session stops waiting for it - see {@link giveUpAfter}. A parameter
     * so tests do not wait out the real grace.
     */
    public async abort(reason: string = "Stop was pressed", graceMs = ABORT_GRACE_MS): Promise<void> {

        // Before the notify, not after: the agent is about to be told
        // the turn is over, and a question still sitting open on the
        // connection is one nothing will ever answer.
        this.asks.abandon("The turn was stopped before the question was answered.");

        publish(this, { name: SESSION_CANCEL, raw: { reason }, kind: "notice", text: `Sent session/cancel: ${reason}.` });

        await this.ctx.notify(SESSION_CANCEL, { sessionId: this.id }).catch((error: unknown) => publish(this, {
            name: SESSION_CANCEL, raw: error, kind: "notice",
            text: `session/cancel did not reach the agent: ${error instanceof Error ? error.message : String(error)}`
        }));

        this.giveUpAfter(graceMs);
    }

    /**
     * Stops waiting for the running turn when the agent has not ended it
     * `graceMs` after `session/cancel`.
     *
     * The protocol says the agent answers `session/prompt` with
     * `cancelled` once it has stopped. One that never answers would leave
     * the chat on "working" for good: `send` has no time limit, and
     * `sendAndWait` only the hour-long backstop. Giving up goes through
     * the SDK - the turn's signal aborts, the SDK sends
     * `$/cancel_request`, rejects the prompt with `REQUEST_CANCELLED`
     * and drops the agent's late answer. The turn then ends as a
     * `cancelled` one would (see {@link prompt} and {@link pump}).
     *
     * The session is kept: unlike Claude's own provider, nothing is
     * killed, so the next message goes to the same conversation. A
     * turn that ends within the grace, or no turn at all, is left alone.
     */
    private giveUpAfter(graceMs: number): void {

        const turn = this.turnStop;

        if (!turn || turn.signal.aborted || this.state !== "working")
            return;

        const timer = setTimeout(() => {

            // Ended in time, or a later turn has started since.
            if (this.disposed || this.turnStop !== turn || this.state !== "working")
                return;

            publish(this, {
                name: SESSION_CANCEL,
                raw: { graceMs },
                kind: "notice",
                text: `The agent did not end the turn within ${graceMs / 1000} s of session/cancel. Stopped waiting for it.`
            });

            turn.abort();
        }, graceMs);

        // A pending give-up must not keep the process alive on its own.
        timer.unref?.();
    }

    /** Whether `error` is the turn's `session/prompt` given up on after Stop - see {@link giveUpAfter}. */
    gaveUpOn(error: unknown): boolean {

        return this.turnStop?.signal.aborted === true
            && (error as { code?: unknown } | null | undefined)?.code === REQUEST_CANCELLED;
    }

    public async dispose(): Promise<void> {

        if (this.disposed)
            return;

        this.disposed = true;
        this.state = "ended";
        this.handlers.clear();

        // The pump stops reading, so no `stop` is coming.
        this.onStop?.();

        this.asks.abandon("The session ended before the question was answered.");

        this.activeSession.dispose();
        this.connection.close();
        this.child.kill();
    }

    public on(handler: (event: AgentEvent) => void): () => void {

        this.handlers.add(handler);

        return () => this.handlers.delete(handler);
    }

    /**
     * Puts a question to whoever is watching, and waits.
     *
     * Raised as an `ask` event with a fresh id; the promise settles when
     * {@link respond} names that id. Called from the elicitation handler
     * while the agent's own request is blocked on the connection, so the
     * wait here is the agent's wait - which is what makes a pending
     * question read as `working` rather than `idle`.
     *
     * The event is named for what carried it - `elicitation/create` -
     * or, for a vendor's own question, that request's name - so a log
     * line says where the question came from.
     */
    public ask(request: AskRequest, name: string = ELICITATION_CREATE): PendingAsk {

        if (this.disposed)
            throw new Error("The ACP session has ended.");

        return this.asks.ask(request, name);
    }

    public async respond(askId: string, answer: string): Promise<void> {

        this.asks.respond(askId, answer);
    }

    /**
     * The mode this session is in, when its agent has modes - set when
     * the session opens and on each {@link setAgentMode}.
     */
    public agentMode?: string;

    /** Whether the agent takes `image` blocks - set when the session opens. See {@link sdkMessage}. */
    public takesImages = false;

    /**
     * The standing instructions, waiting to go in front of the first
     * message - see {@link prefaceOf}. Set when the session opens, on a
     * runtime with no other way to take them; cleared once sent.
     */
    public preface?: string;

    /**
     * The message with {@link preface} in front, the first time. A slash
     * command is sent as typed - the runtime reads it only as the first
     * thing in the message - and the preface waits for the next one.
     */
    private withPreface(message: AgentMessage): AgentMessage {

        if (!this.preface || message.prompt.trimStart().startsWith("/"))
            return message;

        const preface = this.preface;

        this.preface = undefined;

        return { ...message, prompt: `${preface}

${message.prompt}` };
    }

    /**
     * Sends `session/prompt` - at once unless an image has to be read
     * first - with a new {@link turnStop} for this turn.
     *
     * A turn given up on after Stop resolves as `cancelled`, the answer
     * the agent owed, so `send` and `sendAndWait` end it the normal way
     * instead of as a failure. The pump reads the same error as the
     * turn's `stop`.
     */
    private prompt(message: AgentMessage): Promise<AcpPromptResponse> {

        const prompt = sdkMessage(message, this.takesImages);

        const turn = this.turnStop = new AbortController();
        const options: AcpRequestOptions = { cancellationSignal: turn.signal, stopWaitingOnCancel: true };

        const sent = prompt instanceof Promise
            ? prompt.then(blocks => this.activeSession.prompt(blocks, options))
            : this.activeSession.prompt(prompt, options);

        return sent.catch((error: unknown) => {

            if (this.gaveUpOn(error))
                return { stopReason: "cancelled" };

            throw error;
        });
    }

    /**
     * Shrinks the context with the runtime extension's own request - see
     * `AgentSession.compact`. Refused here while a turn runs, and on a
     * runtime whose extensions cannot.
     */
    public async compact(summarise?: boolean): Promise<CompactResult> {

        const compacting = this.compacting();

        if (!compacting?.compact)
            return { ok: false, reason: "This runtime cannot compact a conversation." };

        if (this.disposed)
            return { ok: false, reason: "The session has ended." };

        if (this.state === "working")
            return { ok: false, reason: "A turn is still running. Compact once it has finished." };

        return compacting.compact(this.extensionView, summarise);
    }

    /**
     * Starts one MCP server's sign-in again with the runtime extension's
     * own request - see `AgentSession.signInMcp`. Allowed during a turn:
     * the agent restarts only that server, which has no tools while it
     * waits for a sign-in.
     */
    public async signInMcp(server: string): Promise<{ ok: boolean; reason?: string }> {

        const signing = this.extensions.find(extension => extension.signInMcp);

        if (!signing?.signInMcp)
            return { ok: false, reason: "This runtime cannot start an MCP server's sign-in." };

        if (this.disposed)
            return { ok: false, reason: "The session has ended." };

        return signing.signInMcp(this.extensionView, server);
    }

    /**
     * Stops one running command with the runtime extension's own requests
     * - see `AgentSession.stopCommand`. Only while a turn runs: a command
     * runs only inside one.
     */
    public async stopCommand(callId: string, reason?: string): Promise<{ ok: boolean; reason?: string }> {

        const stopping = this.extensions.find(extension => extension.stopCommand);

        if (!stopping?.stopCommand)
            return { ok: false, reason: "This runtime cannot stop a single command." };

        if (this.disposed)
            return { ok: false, reason: "The session has ended." };

        if (this.state !== "working")
            return { ok: false, reason: "The command has already ended." };

        return stopping.stopCommand(this.extensionView, callId, stoppedCommandText(reason));
    }

    /**
     * Answers one of the agent's own requests with an extension's handler
     * - see `AcpExtension.requests`. `ask`: how the handler puts a
     * question to the person; left out when nobody is watching.
     */
    public answerRequest(answer: AcpExtensionRequestHandler, params: unknown, ask?: AskHook): Promise<unknown> {

        return answer(params, ask ? { ...this.extensionView, ask } : this.extensionView);
    }

    /**
     * The extension that compacts this session: the first with `compact`
     * whose agent still has the request - see `AcpExtension.canCompact`.
     */
    compacting(): AcpExtension | undefined {

        return this.extensions.find(extension => extension.compact && extension.canCompact?.(this.extensionView) !== false);
    }

    /**
     * What each tool call in flight was given - its title, kind, paths
     * and raw input, from its `tool_call` and `tool_call_update`s. See
     * {@link withCallInput}.
     */
    readonly callInputs = new Map<string, AcpPermissionToolCall>();

    /** The calls in flight that are questions to the person - see `AcpExtension.isQuestion`. */
    readonly questionCalls = new Set<string>();

    /** Permission requests waiting for their tool call to be read - see {@link withCallInput}. */
    readonly callWaiters = new Map<string, (() => void)[]>();

    /** See withCallInput in ./sessionReading.ts. */
    public withCallInput(toolCall: AcpPermissionToolCall | undefined, waitMs = CALL_INPUT_WAIT_MS): Promise<AcpPermissionToolCall | undefined> {
        return withCallInput(this, toolCall, waitMs);
    }

    /**
     * Switches the agent's mode in place, between turns - see
     * `AgentSession.setAgentMode`. Nothing picked leaves it as it is.
     */
    public async setAgentMode(mode: string | undefined): Promise<void> {

        if (!mode || mode === this.agentMode)
            return;

        const lines: string[] = [];

        this.agentMode = await applyAgentMode(
            this.ctx, this.activeSession, mode, text => lines.push(text), this.agentMode, modeGuardOf(this.extensions));

        for (const text of lines)
            publish(this, { name: SET_CONFIG_OPTION, raw: { mode }, kind: "notice", text });
    }

    /** The effort level this session runs at, when one was set - see {@link setEffort}. */
    public effort?: string;

    /**
     * Changes how hard the model thinks, between turns - the compose
     * box's Effort pick. Undefined goes back to the agent's default.
     */
    public async setEffort(effort: string | undefined): Promise<void> {

        const wanted = effort?.trim() || undefined;

        if (wanted === this.effort)
            return;

        const lines: string[] = [];

        const set = await applyEffort(this.ctx, this.activeSession, wanted ?? EFFORT_DEFAULT, text => lines.push(text));

        this.effort = set === EFFORT_DEFAULT ? undefined : set;

        for (const text of lines)
            publish(this, { name: SET_CONFIG_OPTION, raw: { effort }, kind: "notice", text });
    }

    /**
     * The model this session was opened on, so each turn's bill is
     * filed under it - see `AcpEventTranslator.model`. Nothing when the
     * agent lists no models; its bills then name none.
     */
    public runsOn(model: string | undefined): void {

        this.translator.model = model;
    }

    /**
     * Keeps a value where this session's extensions read it (see
     * `AcpExtensionTurn.noted`) - for what only the provider knows, such
     * as the feature flags (`engine.features`).
     */
    public noteForExtensions(key: string, value: unknown): void {

        this.notes.set(key, value);
    }

    /** Runs one turn and resolves with what the agent said in it - see `AcpExtensionSession.prompt`. */
    private async answerTo(text: string): Promise<string> {

        let answer = "";

        const stop = this.on(event => {

            if (event.kind === "message")
                answer += event.text;
        });

        try {

            await this.sendAndWait({ prompt: text });

        } finally {

            stop();
        }

        return answer;
    }

    /** What a tool call's own `tool_call` said, if it was seen and is still running - see {@link withCallInput}. */
    public knownCall(toolCallId: string | undefined): AcpPermissionToolCall | undefined {

        return toolCallId ? this.callInputs.get(toolCallId) : undefined;
    }

    /** Options a guard change is on its way to the agent for, by id - see {@link guard}. */
    readonly guarding = new Set<string>();

    /** One of our own permission cards, raised as a permission request. */
    public askCard(request: AskRequest): PendingAsk {

        return this.asks.ask(request, REQUEST_PERMISSION);
    }

    /** A permission request answered "yes" by itself - see `allowedNotice`. */
    public allowedWithoutAsking(permission: AskPermission, raw: unknown, callId?: string): void {

        if (!this.disposed)
            publish(this, allowedNotice(REQUEST_PERMISSION, raw, permission, callId));
    }

    /**
     * One vendor notification, read by the extension that knows it - see
     * `acpExtensions.ts`. A message naming another session is not this
     * one's. A reader that throws costs that one message, never the
     * session: vendor messages change without notice.
     */
    public receive(read: AcpExtensionReader, params: unknown): void {

        if (this.disposed)
            return;

        const named = (params as { sessionId?: unknown } | undefined)?.sessionId;

        if (typeof named === "string" && named !== this.id)
            return;

        let event: AgentEvent | undefined;

        try {

            event = read(params, this.extensionView);

        } catch {

            return;
        }

        if (event?.kind === "notice" && event.compaction)
            this.translator.saidCompaction();

        if (event)
            publish(this, event);
    }

    /** The agent has `auth/status`: asked at the first message, and its changes shown - see `acpAuthStatus.ts`. */
    public authStatus = false;

    /**
     * The agent saying its sign-in changed. Before the first message
     * nobody is listening yet, and the first message asks afresh.
     */
    public authStatusChanged(params: unknown): void {

        if (this.disposed || !this.started)
            return;

        const found = authStatusAccount(params, Date.now());

        if (found)
            publish(this, authStatusNotice(found, AUTH_STATUS_UPDATE));
    }

    /** An account notice has gone out this session - a kept copy arriving later is older, and not shown. */
    accountShown = false;

    started = false;
}

/** Backstop against a session that never resolves `prompt()` at all. The task's own `timeout:` is the real policy. */
export const IDLE_TIMEOUT_MS = 60 * 60 * 1000;

/** How long the agent gets to end the turn after Stop - see `AcpAgentSession.giveUpAfter`. The same grace `ClaudeProvider` gives. */
export const ABORT_GRACE_MS = 5000;

/** JSON-RPC's "request cancelled" code - what the SDK rejects a request with when it stops waiting for it. */
export const REQUEST_CANCELLED = -32800;

/** The most a finished turn waits for the pump to read its `stop` - see `AcpAgentSession.stopRead`. */
export const STOP_READ_WAIT_MS = 5000;

/** The most one extension's after-turn step may hold a turn - the same cap `ClaudeProvider` puts on its context report. */
export const AFTER_TURN_TIMEOUT_MS = 3000;

/**
 * How long a permission request waits for its tool call to be read - see
 * `AcpAgentSession.withCallInput`. The update is already on the wire
 * before the request; this only covers the queue not having got to it.
 */
export const CALL_INPUT_WAIT_MS = 1000;

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {

    return new Promise((resolve, reject) => {

        const timer = setTimeout(
            () => reject(new Error(`Timeout after ${timeoutMs}ms waiting for the session to settle`)),
            timeoutMs);

        promise.then(
            value => { clearTimeout(timer); resolve(value); },
            error => { clearTimeout(timer); reject(error); });
    });
}

/**
 * `crypto.randomUUID`, via the global Node provides. Not imported from `ClaudeProvider`: reaching into it for one
 * line would tie every ACP session to it for no reason.
 */
export function randomUuid(): string {

    return globalThis.crypto.randomUUID();
}
