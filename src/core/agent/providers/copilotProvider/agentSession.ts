import { CopilotClient, CopilotSession } from "@microsoft/copilot-sdk";

import type { PermissionGate } from "../../permissions";
import { planFromCopilotTodos, planText } from "../../plan";

import type { AskPermission } from "../../../models/run";
import { asText, tokens } from "../describe";
import { ASK_TOOL_NAME } from "../askTool";
import { AgentEvent, AgentMessage, AgentSession, AgentSessionStatus, AskDesk, allowedNotice, AskRequest, PendingAsk, stoppedCommandText } from "../../AgentSession";
import { CopilotEventTranslator, type SdkEvent } from "./eventTranslator";
import { settleTurn, type SettleableSession } from "./settleTurn";
import { COPILOT_MODES } from "./modes";
import { copilotAccount, copilotAttributionContext } from "./usage";

/*
 * One running Copilot session: sending messages, answering, stopping, and reporting its quota and context.
 */

/**
 * One Copilot conversation.
 *
 * Holds its own client: stopping a client ends the CLI server and every
 * session on it, so a shared client would make sessions impossible to
 * dispose independently.
 */
export class CopilotAgentSession implements AgentSession {

    public readonly id: string;

    private state: AgentSessionStatus = "idle";

    private readonly handlers = new Set<(event: AgentEvent) => void>();

    /**
     * Questions waiting on a person, by id - each holding the promise
     * one of this session's two ask handlers is blocked on. The same
     * bookkeeping every provider that can ask needs, which is why it is
     * shared: see {@link AskDesk}.
     */
    private readonly asks = new AskDesk(event => this.publishEvent(event));

    /** Per session, because everything it remembers belongs to one conversation. */
    private readonly translator: CopilotEventTranslator;

    /** The person's `afterTool` hooks, from our permission check - set by the provider when there is one. */
    public afterTool?: PermissionGate["afterTool"];

    constructor(
        private readonly client: CopilotClient,
        private readonly session: CopilotSession,
        signal?: AbortSignal,

        /** Whether this carried on an earlier conversation rather than starting one. */
        public readonly resumed = false,

        /** Why not, when it is not - see {@link AgentSession.resumeFailure}. */
        public readonly resumeFailure?: string,

        /** The `hideCopilotPremiumRequests` feature flag - see {@link copilotCharge}. */
        private readonly hidePremiumRequests = false
    ) {

        this.translator = new CopilotEventTranslator(() => Date.now(), hidePremiumRequests, (call, outcome) => this.afterTool?.(call, outcome));

        this.id = session.sessionId;

        session.on(event => this.publish(event as SdkEvent));

        signal?.addEventListener("abort", () => void this.abort("the run was stopped"));
    }

    public get status(): AgentSessionStatus {

        return this.state;
    }

    public async send(message: AgentMessage): Promise<void> {

        this.state = "working";
        this.started();

        await this.session.send(sdkMessage(message));
    }

    /**
     * `send` resolves the moment the prompt is delivered, before the
     * agent has done anything - waiting for the turn needs this one.
     *
     * Not the SDK's own `sendAndWait`: that one returns on the first
     * `session.idle` event it sees, with no regard for whose idle it is
     * or for background agents still running - see {@link settleTurn}
     * for the wait used instead and why.
     *
     * The default timeout is far larger than the SDK's 60s: the task's
     * own `timeout:` is the real limit, this only stops an infinite wait
     * on a session that never settles.
     */
    public async sendAndWait(message: AgentMessage, timeoutMs: number | null = IDLE_TIMEOUT_MS): Promise<void> {

        this.state = "working";
        this.started();

        try {

            await settleTurn(
                this.session as unknown as SettleableSession,
                () => this.session.send(sdkMessage(message)),
                timeoutMs);

        } finally {

            this.state = "idle";

            // A question still open here is not a real one: the model
            // is blocked on its own tool call while one is, and a turn
            // cannot settle mid-block. It is the CLI having dropped that
            // one call without telling this session so, or the turn
            // hitting its own timeout with the call still open - closed
            // here rather than left to lock the next turn's box forever
            // over a question nobody is still asking.
            this.asks.abandon("The turn ended without an answer.");
        }
    }

    /** Stops the turn, and says so in the log with `reason` - see the ACP session's `abort`. */
    public async abort(reason: string = "Stop was pressed"): Promise<void> {

        // Before the abort reaches the CLI: a question still open is one
        // nothing will ever answer once the turn is being stopped.
        this.asks.abandon("The turn was stopped before the question was answered.");

        this.publishEvent({ name: "session.abort", raw: { reason }, kind: "notice", text: `Sent abort: ${reason}.` });

        await this.session.abort().catch(() => undefined);
    }

    /** A permission request answered "yes" by itself - see `allowedNotice`. */
    public allowedWithoutAsking(permission: AskPermission, raw: unknown, callId?: string): void {

        this.publishEvent(allowedNotice("permission.request", raw, permission, callId));
    }

    /**
     * Puts a question to whoever is watching, and waits.
     *
     * Called from our own `ask_user` tool's handler, or from
     * `onElicitationRequest`, while the agent is blocked on it - so the
     * wait here is the agent's wait, which is what makes a pending
     * question read as `working` rather than `idle`.
     */
    public ask(request: AskRequest): PendingAsk {

        if (this.state === "ended")
            throw new Error("The Copilot session has ended.");

        return this.asks.ask(request, ASK_TOOL_NAME);
    }

    public async respond(askId: string, answer: string): Promise<void> {

        this.asks.respond(askId, answer);
    }

    public async dispose(): Promise<void> {

        if (this.state === "ended")
            return;

        this.state = "ended";
        this.handlers.clear();

        this.asks.abandon("The session ended before the question was answered.");

        // Stops the CLI server. Session state on disk survives, so the
        // conversation can still be reopened later.
        await this.client.stop?.().catch(() => []);
    }

    public async delete(): Promise<void> {

        if (this.state === "ended")
            return;

        this.state = "ended";
        this.handlers.clear();

        this.asks.abandon("The session ended before the question was answered.");

        try {

            // Removes the conversation from the CLI's store - history,
            // planning state, artifacts. Before `stop`, because this is
            // an RPC and a stopped client has nobody to send it to.
            await this.client.deleteSession(this.id);

        } finally {

            // The CLI server ends either way; a failed delete must not
            // leave its child process running.
            await this.client.stop?.().catch(() => []);
        }
    }

    public on(handler: (event: AgentEvent) => void): () => void {

        this.handlers.add(handler);

        return () => this.handlers.delete(handler);
    }

    /**
     * One SDK event in the engine's terms, republished to subscribers.
     *
     * The translation itself lives in {@link CopilotEventTranslator} -
     * it has to remember things across events, and a session should not
     * also be a state machine for somebody else's event stream.
     */
    private publish(event: SdkEvent): void {

        this.watchCommands(event);

        let translated = this.translator.translate(event);

        // A context reading says the Compact button can be offered - see
        // {@link compact}.
        if (translated.kind === "notice" && translated.context)
            translated = { ...translated, context: { ...translated.context, compactable: true } };

        // Autopilot is never kept: it runs to the end without a person.
        // Plan mode's own exit is held off it (`exitPlanAction`); this is
        // for any other way in.
        if (event.type === "session.mode_changed") {

            const mode = asText((event.data as { newMode?: unknown } | undefined)?.newMode);

            if (mode)
                this.agentMode = mode;

            if (mode === "autopilot")
                void this.setAgentMode("interactive").then(() => this.publishEvent({
                    name: "session.mode_changed", raw: event, kind: "notice",
                    text: "Copilot switched itself to autopilot - switched back to Agent."
                }), () => undefined);
        }

        if (translated.kind === "idle") {

            this.state = "idle";

            // What the turn left of the account's allowance.
            void this.reportQuota();

            // What fills the window, item by item.
            void this.reportContext();
        }

        // The event carries nothing: the list is read from the session.
        if (event.type === "session.todos_changed")
            this.readTodos(translated);

        this.publishEvent(translated);
    }

    /** The to-do reads in the order the changes came, so an older list never lands after a newer one. */
    private todoReads: Promise<void> = Promise.resolve();

    /**
     * The agent's plan after its to-do table changed, published as a
     * notice that carries it. `changed` is that change's own translation,
     * so a sub-agent's change stays marked as the sub-agent's.
     */
    private readTodos(changed: AgentEvent): void {

        this.todoReads = this.todoReads.then(async () => {

            if (this.state === "ended")
                return;

            try {

                const { rows } = await this.session.rpc.plan.readSqlTodos();

                const plan = planFromCopilotTodos(rows);

                this.publishEvent({ ...changed, kind: "notice", text: planText(plan), plan });

            } catch (error) {

                this.publishEvent({
                    ...changed,
                    kind: "notice",
                    text: `Could not read Copilot's to-do list: ${error instanceof Error ? error.message : String(error)}`
                });
            }
        });
    }

    /** A message has gone out - the first point a caller is listening. */
    private sent = false;

    /** On the first message: the account's allowance, before the first turn ends. */
    private started(): void {

        if (this.sent)
            return;

        this.sent = true;

        void this.reportQuota();
    }

    /** The mode this session is in - see {@link COPILOT_MODES}. */
    public agentMode?: string;

    /**
     * Puts the session in a mode from {@link COPILOT_MODES} - the compose
     * box's pick, between turns. Nothing picked, or the mode it is already
     * in, sends nothing. Any other mode (autopilot) is refused and logged.
     */
    public async setAgentMode(
        mode: string | undefined,
        log?: (text: string, stream?: "stdout" | "stderr" | "system") => void
    ): Promise<void> {

        const wanted = mode?.trim();

        if (!wanted || wanted === (this.agentMode ?? "interactive"))
            return;

        if (!COPILOT_MODES.some(one => one.id === wanted)) {

            log?.(`Mode '${wanted}' is not offered - only ${COPILOT_MODES.map(one => one.name).join(" and ")}.`, "system");

            return;
        }

        await this.session.rpc.mode.set({ mode: wanted as "interactive" | "plan" });

        this.agentMode = wanted;

        log?.(`Mode: ${COPILOT_MODES.find(one => one.id === wanted)!.name} (set on the session).`, "system");
    }

    /**
     * Copilot's own compaction (`history.compact`): it writes a summary of
     * the conversation and carries on from it. Costs a model call.
     * Refused while a turn runs.
     */
    public async compact(): Promise<{ ok: boolean; reason?: string }> {

        if (this.state === "ended")
            return { ok: false, reason: "The session has ended." };

        if (this.state === "working")
            return { ok: false, reason: "A turn is still running. Compact once it has finished." };

        try {

            const result = await this.session.rpc.history.compact({ trigger: "manual" });

            return result?.success
                ? { ok: true }
                : { ok: false, reason: "Copilot did not compact - there may be nothing to compact yet." };

        } catch (error) {

            return { ok: false, reason: `Copilot could not compact: ${error instanceof Error ? error.message : String(error)}` };
        }
    }

    /** Each running call's command, by `toolCallId` - what {@link stopCommand} looks for in Copilot's task list. */
    private readonly commands = new Map<string, string>();

    /** What the model is told for each stopped command, until the post-tool hook takes it. */
    private readonly stoppedResults: Array<{ command: string; text: string }> = [];

    /**
     * The Stop button on a running command's row: only that command
     * stops, and the turn goes on. With Copilot's own calls:
     *
     *   1. `tasks.list` - the running shell task for this call: the one
     *      whose id is the call's id, else the one running the same
     *      command. Copilot's tasks name no call id, so two running the
     *      same command cannot be told apart, and the stop is refused.
     *   2. `tasks.promoteToBackground` - the call returns at once, its
     *      result swapped for ours by the post-tool hook.
     *   3. `tasks.cancel` - the command, now in the background, ends.
     *
     * Read from the SDK's types, not yet seen working.
     */
    public async stopCommand(callId: string, reason?: string): Promise<{ ok: boolean; reason?: string }> {

        if (this.state !== "working")
            return { ok: false, reason: "The command has already ended." };

        const command = this.commands.get(callId);

        if (!command)
            return { ok: false, reason: "Copilot cannot stop this call on its own. Use Stop in the message box to stop the whole turn." };

        let id: string;

        try {

            const { tasks } = await this.session.rpc.tasks.list();
            const shells = tasks.filter(task => task.type === "shell" && task.status === "running");
            const own = shells.find(task => task.id === callId);
            const same = shells.filter(task => task.type === "shell" && task.command.trim() === command);

            if (!own && same.length > 1)
                return { ok: false, reason: "Copilot is running this same command more than once and cannot tell which one to stop." };

            const task = own ?? same[0];

            if (!task)
                return { ok: false, reason: "Copilot does not list this command as running." };

            id = task.id;

        } catch (error) {

            return { ok: false, reason: `Copilot cannot stop this command: ${error instanceof Error ? error.message : String(error)}` };
        }

        const stopped = { command, text: stoppedCommandText(reason) };

        this.stoppedResults.push(stopped);

        const forget = () => {

            const at = this.stoppedResults.indexOf(stopped);

            if (at >= 0)
                this.stoppedResults.splice(at, 1);
        };

        try {

            if (!(await this.session.rpc.tasks.promoteToBackground({ id })).promoted) {

                forget();

                return { ok: false, reason: "Copilot cannot move this command off the turn - it may have just ended." };
            }

        } catch (error) {

            forget();

            return { ok: false, reason: `Copilot cannot stop this command: ${error instanceof Error ? error.message : String(error)}` };
        }

        try {

            if (!(await this.session.rpc.tasks.cancel({ id })).cancelled)
                return { ok: false, reason: "Copilot moved the command to the background but did not stop it." };

        } catch (error) {

            return { ok: false, reason: `Copilot moved the command to the background but did not stop it: ${error instanceof Error ? error.message : String(error)}` };
        }

        return { ok: true };
    }

    /**
     * The result for a stopped command, once - the post-tool hook's read.
     * Matched on the call's `command` argument: the hook has no call id.
     */
    public takeStoppedResult(_toolName: string, args: unknown): string | undefined {

        const command = commandOf(args);
        const at = command ? this.stoppedResults.findIndex(one => one.command === command) : -1;

        return at < 0 ? undefined : this.stoppedResults.splice(at, 1)[0].text;
    }

    /** Keeps {@link commands} current from each call's start and end. */
    private watchCommands(event: SdkEvent): void {

        const data = event.data as { toolCallId?: unknown; arguments?: unknown } | undefined;
        const callId = asText(data?.toolCallId);

        if (!callId)
            return;

        if (event.type === "tool.execution_start") {

            const command = commandOf(data?.arguments);

            if (command)
                this.commands.set(callId, command);
        }

        if (event.type === "tool.execution_complete")
            this.commands.delete(callId);
    }

    /** The CLI said it has no quota call - not asked again. */
    private noQuota = false;

    /**
     * The account's request allowance - `account.getQuota`, a call to
     * GitHub, not to a model - as account usage, the same card Kiro's
     * fills. Asked on the first message and after each turn. Quiet on
     * failure: a missing figure is not a failed turn.
     */
    private async reportQuota(): Promise<void> {

        if (this.noQuota || this.state === "ended")
            return;

        try {

            const result = await this.client.rpc.account.getQuota({});

            const found = copilotAccount(result, Date.now(), this.hidePremiumRequests);

            if (found)
                this.publishEvent({ name: "account.getQuota", raw: result, kind: "notice", progress: true, text: found.summary, account: { ...found.account, runtime: "ghcp" } });

        } catch {

            this.noQuota = true;
        }
    }

    /** The CLI has no context breakdown call - not asked again. */
    private noContext = false;

    /**
     * The context window item by item, after each turn - the same data
     * as the CLI's `/context`: every tool definition (built-in and MCP
     * apart) and the heaviest messages. Three calls to the CLI, none to
     * a model. Replaces the `session.usage_info` reading, which only has
     * three totals. Quiet on failure: a missing breakdown is not a
     * failed turn, and that reading is still there.
     */
    private async reportContext(): Promise<void> {

        if (this.noContext || this.state === "ended")
            return;

        const metadata = this.session.rpc.metadata as Partial<typeof this.session.rpc.metadata> | undefined;

        if (!metadata?.getContextAttribution) {

            this.noContext = true;

            return;
        }

        try {

            const [attribution, tools, heaviest] = await Promise.all([
                withTimeout(metadata.getContextAttribution(), CONTEXT_TIMEOUT_MS),
                withTimeout(this.session.rpc.tools.getCurrentMetadata(), CONTEXT_TIMEOUT_MS).catch(() => undefined),
                withTimeout(metadata.getContextHeaviestMessages?.({ limit: HEAVIEST_MESSAGES }) ?? Promise.resolve(undefined), CONTEXT_TIMEOUT_MS).catch(() => undefined)
            ]);

            const context = copilotAttributionContext(attribution.contextAttribution, tools?.tools, heaviest?.messages);

            if (!context)
                return;

            this.publishEvent({
                name: "metadata.getContextAttribution",
                raw: { attribution, tools, heaviest },
                kind: "notice",
                progress: true,
                text: `Context ${Math.round((context.used / context.size) * 100)}% of ${tokens(context.size)} tokens used`,
                context: { ...context, compactable: true }
            });

        } catch {

            this.noContext = true;
        }
    }

    /** An event this session raised itself - a question, rather than one the CLI sent. */
    private publishEvent(event: AgentEvent): void {

        for (const handler of [...this.handlers])
            handler(event);
    }
}

/** How many of the heaviest messages the Messages row lists. */
export const HEAVIEST_MESSAGES = 20;

/** How long a finished turn waits for the CLI's context breakdown. A local call; this is only the ceiling for one that never answers. */
export const CONTEXT_TIMEOUT_MS = 3000;

export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {

    return new Promise<T>((resolve, reject) => {

        const timer = setTimeout(() => reject(new Error(`No answer in ${ms} ms.`)), ms);

        work.then(
            value => { clearTimeout(timer); resolve(value); },
            error => { clearTimeout(timer); reject(error); });
    });
}

export function sdkMessage(message: AgentMessage) {

    return {
        prompt: message.prompt,

        // `displayName` is what the agent sees an attachment called, so
        // a prompt can say "read `how`" and mean a specific file.
        ...(message.attachments?.length
            ? {
                attachments: message.attachments.map(attachment => ({
                    type: "file" as const,
                    path: attachment.path,
                    ...(attachment.name ? { displayName: attachment.name } : {})
                }))
            }
            : {})
    };
}

/**
 * Backstop against waiting forever on a session that never reports
 * idle. The task's own `timeout:` is the real policy.
 */
export const IDLE_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * The session settings, with the task's own `extra` applied last - the
 * order is the contract: {@link AgentSessionConfig.extra} promises that
 * naming a key there overrides what the provider set itself.
 *
 * Exported so the tests can reach it. Building the object is pure - no
 * client is started.
 *
 * @param mcp The engine's own MCP configuration, resolved from the
 *            merged `settings.json` scopes by {@link resolveMcpServers} -
 *            the servers plus the session-level tool denials. The one
 *            sanctioned source - see the deletion below for why `extra`
 *            is not allowed to be another.
 */
/** A shell call's `command` argument, trimmed - empty for any other call. */
export function commandOf(args: unknown): string {

    const command = (args as { command?: unknown } | null | undefined)?.command;

    return typeof command === "string" ? command.trim() : "";
}
