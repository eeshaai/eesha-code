import type { AcpMcpServer } from "../mcpServers";
import {
    ELICITATION_CREATE, INITIALIZE, REQUEST_PERMISSION, SET_CONFIG_OPTION,
    type AcpActiveSession, type AcpAgentContext, type AcpClientApp, type AcpConfigOption, type AcpConnection, type AcpContentBlock,
    type AcpPromptResponse, type AcpRequestOptions, type AcpSdk, type AcpSessionBuilder, type AcpSessionMessage, type AcpSessionUpdate,
    type AcpStream, type AcpUsage
} from "./acpSdk";

/*
 * ACP v2, behind the `acpV2` feature flag (off by default).
 *
 * The SDK calls ACP v2 a preview: "ready to build on" but "not frozen",
 * and its wire protocol and API "may change incompatibly in any SDK
 * release". So it is not wired through the session code. This file
 * wraps the SDK's v2 client in the same narrow shapes the v1 code reads
 * (`acpSdk.ts`), and turns each v2 message into its v1 form:
 *
 *   1. `initialize` sends `info` and `capabilities`, and its answer's
 *      capabilities are read back into the v1 places.
 *   2. Config options carry `configId`, not `id`; setting one names its
 *      `type`.
 *   3. A permission request names its call in `subject`.
 *   4. A prompt's answer only says the message was taken. The turn ends
 *      when the agent reports `idle` after it reported `running`, and
 *      that idle report is the turn's `stop`.
 *   5. A tool call has no separate start: the first update for an id is
 *      read as its start.
 *
 * Not covered yet: reopening a chat (`session/resume`), sub agents,
 * the agent's own terminals, and markdown plans. A chat that is
 * reopened goes over v1 - see `createSession`.
 */

/** The SDK's v2 client entry, as far as this file uses it. */
interface V2Sdk {

    PROTOCOL_VERSION: number;

    ndJsonStream(output: WritableStream<Uint8Array>, input: ReadableStream<Uint8Array>): AcpStream;

    client(options: { name: string }): V2ClientApp;
}

type V2Handler = (ctx: { params: unknown; signal?: AbortSignal }) => Promise<unknown>;

interface V2ClientApp {

    /** A method ACP v2 defines: the SDK reads its params itself and refuses a parser of ours. */
    onRequest(method: string, handler: V2Handler): V2ClientApp;

    onRequest(method: string, parse: (raw: unknown) => unknown, handler: V2Handler): V2ClientApp;

    onNotification(method: string, handler: (ctx: { params: unknown }) => void): V2ClientApp;

    onNotification(method: string, parse: (raw: unknown) => unknown, handler: (ctx: { params: unknown }) => void): V2ClientApp;

    connect(stream: AcpStream): { agent: V2Context; close(error?: unknown): void };
}

interface V2Context {

    request(method: string, params?: unknown): Promise<unknown>;

    notify(method: string, params?: unknown): Promise<void>;

    buildSession(request: string | Record<string, unknown>): V2Builder;
}

interface V2Builder {

    withAdditionalDirectories(directories: string[]): V2Builder;

    withMcpServer(server: unknown): V2Builder;

    start(): Promise<V2Session>;
}

/** The SDK's v2 `ActiveSession`, as far as this file uses it. Exported for tests. */
export interface V2Session {

    readonly sessionId: string;

    readonly newSessionResponse: { sessionId: string; configOptions?: unknown[] | null };

    /** The config options as they stand: the newest of every update and every `setConfigOption` answer. */
    readonly configOptions?: unknown[];

    setConfigOption(request: { configId: string; type: string; value: string | boolean }): Promise<{ configOptions?: unknown[] | null }>;

    prompt(prompt: string | AcpContentBlock[], options?: AcpRequestOptions): Promise<unknown>;

    nextUpdate(signal?: AbortSignal): Promise<V2Message>;

    dispose(): void;
}

/** What the v2 `ActiveSession` reads out. An idle `state_update` comes as `stop`. */
export type V2Message =
    | { kind: "session_update"; update: Record<string, unknown> }
    | { kind: "stop"; update: Record<string, unknown>; stopReason?: string | null };

/** The ACP version this file speaks. */
export const ACP_V2 = 2;

/**
 * What ACP v2 lets an agent send a client. The SDK reads these itself
 * and refuses a parser for them ("Cannot replace the built-in ACP v2
 * request parser"), so they are registered without one.
 */
const V2_CLIENT_METHODS = new Set([
    REQUEST_PERMISSION, ELICITATION_CREATE, "elicitation/complete", "session/update",
    "mcp/message", "auth/status_update", "quota/status_update"
]);

/** JSON-RPC's "request cancelled" - the same code the v1 SDK gives up on a turn with. */
const REQUEST_CANCELLED = -32800;

/** Loads the SDK's v2 entry, wrapped in the v1 shapes. `name` is the client's name in `initialize`. */
export async function loadSdkV2(name: string): Promise<AcpSdk> {

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const v2 = await (import("@agentclientprotocol/sdk/experimental/v2/unstable") as unknown as Promise<V2Sdk>);

    return wrapSdkV2(v2, name);
}

/** The v2 SDK in the v1 shapes. Exported for tests, which hand in a fake. */
export function wrapSdkV2(v2: V2Sdk, name: string): AcpSdk {

    return {

        PROTOCOL_VERSION: v2.PROTOCOL_VERSION,

        ndJsonStream: (output, input) => v2.ndJsonStream(output, input),

        client: () => wrapClientApp(v2.client({ name }), name)
    };
}

function wrapClientApp(inner: V2ClientApp, name: string): AcpClientApp {

    const app: AcpClientApp = {

        onRequest(method: string, parseOrHandler: unknown, handler?: unknown): AcpClientApp {

            const handle = (handler ?? parseOrHandler) as V2Handler;

            // A v2 method: the SDK's own reading, made v1 where it
            // differs. Anything else is a vendor's, with its parser.
            if (V2_CLIENT_METHODS.has(method))
                inner.onRequest(method, method === REQUEST_PERMISSION
                    ? ctx => handle({ ...ctx, params: v1Permission(ctx.params) })
                    : handle);

            else
                inner.onRequest(method, handler === undefined ? (raw => raw) : parseOrHandler as (raw: unknown) => unknown, handle);

            return app;
        },

        onNotification(method, parse, handler) {

            if (V2_CLIENT_METHODS.has(method))
                inner.onNotification(method, handler);

            else
                inner.onNotification(method, parse, handler);

            return app;
        },

        connect(stream) {

            const connection = inner.connect(stream);

            const wrapped: AcpConnection = {
                agent: wrapContext(connection.agent, name),
                close: error => connection.close(error)
            };

            return wrapped;
        }
    } as AcpClientApp;

    return app;
}

function wrapContext(inner: V2Context, name: string): AcpAgentContext {

    // The sessions started here, by id - a config option is set through
    // its session, see `SET_CONFIG_OPTION` below.
    const sessions = new Map<string, V2Session>();

    const ctx = {

        async request(method: string, params?: unknown): Promise<unknown> {

            if (method === INITIALIZE) {

                const asked = params as { clientCapabilities?: Record<string, unknown> };

                const answer = await inner.request(INITIALIZE, {
                    protocolVersion: ACP_V2,
                    // ACP v2 wants a version. Core code has no way to
                    // read the package's own, and the agent only shows it.
                    info: { name, version: "unknown" },
                    capabilities: asked.clientCapabilities ?? {}
                }) as { protocolVersion?: unknown; info?: unknown; capabilities?: unknown; authMethods?: unknown };

                return {
                    protocolVersion: answer.protocolVersion,
                    agentCapabilities: v1AgentCapabilities(answer.capabilities),
                    ...(answer.info ? { agentInfo: answer.info } : {}),
                    ...(answer.authMethods ? { authMethods: answer.authMethods } : {})
                };
            }

            if (method === SET_CONFIG_OPTION) {

                const asked = params as { sessionId: string; configId: string; value: string | boolean };
                const type = typeof asked.value === "boolean" ? "boolean" : "id";

                // Through the session when it is one of ours: the SDK
                // then keeps the answer as the session's current list.
                // Over v2, claude-agent-acp also sends a
                // `config_option_update` after each change. The one
                // after the model change still had the mode at Auto, and
                // it was read only after the mode was changed to Manual
                // - so it looked like the agent switching back to Auto.
                const session = sessions.get(asked.sessionId);

                const answer = (session
                    ? await session.setConfigOption({ configId: asked.configId, type, value: asked.value })
                    : await inner.request(SET_CONFIG_OPTION, { ...asked, type })) as { configOptions?: unknown[] | null };

                return { ...answer, configOptions: v1ConfigOptions(answer.configOptions) ?? [] };
            }

            return inner.request(method, params);
        },

        notify: (method: string, params?: unknown) => inner.notify(method, params),

        // The MCP servers go as they are: each already names its type,
        // as v2 wants, and v2 has no `sse` - which `v1AgentCapabilities`
        // says the agent does not take, so none is sent.
        buildSession: (request: string | { cwd: string; mcpServers: AcpMcpServer[] }): AcpSessionBuilder =>
            wrapBuilder(inner.buildSession(request as string | Record<string, unknown>), sessions)
    };

    return ctx as unknown as AcpAgentContext;
}

function wrapBuilder(inner: V2Builder, sessions: Map<string, V2Session>): AcpSessionBuilder {

    return {

        withAdditionalDirectories: directories => wrapBuilder(inner.withAdditionalDirectories(directories), sessions),

        withMcpServer: server => wrapBuilder(inner.withMcpServer(server), sessions),

        start: async () => {

            const started = await inner.start();

            sessions.set(started.sessionId, started);

            return new V2ActiveSession(started);
        }
    };
}

/**
 * The agent's v2 capabilities, put where the v1 code reads them -
 * `promptCapabilities.image`, `mcpCapabilities.http`,
 * `sessionCapabilities.systemPrompt` and `auth.status`. `loadSession` is
 * false: v2 reopens a chat with `session/resume`, which this does not
 * speak. Exported for tests.
 */
export function v1AgentCapabilities(capabilities: unknown): Record<string, unknown> {

    const caps = (capabilities ?? {}) as { session?: Record<string, unknown> | null; auth?: unknown };
    const session = caps.session ?? {};

    const prompt = (session.prompt ?? {}) as Record<string, unknown>;
    const mcp = (session.mcp ?? {}) as Record<string, unknown>;

    return {
        loadSession: false,
        promptCapabilities: { image: isObject(prompt.image), embeddedContext: isObject(prompt.embeddedContext) },
        mcpCapabilities: { http: isObject(mcp.http), sse: false },
        sessionCapabilities: isObject(session.systemPrompt) ? { systemPrompt: session.systemPrompt } : {},
        ...(caps.auth ? { auth: caps.auth } : {}),
        v2: capabilities
    };
}

/** v2 config options in their v1 shape: `configId` → `id`, a group's `groupId` → `group`. Exported for tests. */
export function v1ConfigOptions(options: unknown[] | null | undefined): AcpConfigOption[] | undefined {

    if (!Array.isArray(options))
        return undefined;

    return options.map(raw => {

        const option = raw as Record<string, unknown>;
        const { configId, options: choices, ...rest } = option;

        return {
            ...rest,
            id: configId as string,
            ...(Array.isArray(choices)
                ? {
                    options: choices.map(choice => {

                        const { groupId, ...group } = choice as Record<string, unknown>;

                        return groupId === undefined ? group : { ...group, group: groupId };
                    })
                }
                : {})
        } as unknown as AcpConfigOption;
    });
}

/** A v2 permission request in v1's shape: the call it is about as `toolCall`. Exported for tests. */
export function v1Permission(params: unknown): unknown {

    const asked = params as {
        title?: string;
        subject?: { type?: string; toolCall?: Record<string, unknown>; command?: string; cwd?: string; toolCallId?: string | null } | null;
        [key: string]: unknown;
    };

    const { subject, title, ...rest } = asked;

    const toolCall = subject?.type === "tool_call" && subject.toolCall
        ? { ...subject.toolCall, title: subject.toolCall.title ?? title }
        : subject?.type === "command"
            ? {
                ...(subject.toolCallId ? { toolCallId: subject.toolCallId } : {}),
                title,
                kind: "execute",
                rawInput: { command: subject.command, cwd: subject.cwd }
            }
            : { title };

    return { ...rest, toolCall };
}

function isObject(value: unknown): boolean {

    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The turn waiting for the agent's idle report - see {@link V2ActiveSession}. */
interface V2Turn {

    resolve(response: AcpPromptResponse): void;

    reject(error: unknown): void;

    /** The agent reported `running` since the prompt went out. Only an idle after that ends the turn. */
    running: boolean;
}

/**
 * The v2 `ActiveSession` in the v1 shape: `prompt()` resolves when the
 * turn ends, and `nextUpdate()` gives v1 updates and one `stop` per
 * turn. Exported for tests.
 */
export class V2ActiveSession implements AcpActiveSession {

    private turn?: V2Turn;

    /** A give-up the next read throws once, in place of the `stop` that never came - as the v1 SDK does. */
    private failNext?: unknown;

    private reading?: AbortController;

    /** The text sent so far per message id, so a whole `agent_message` after its chunks repeats nothing. */
    private readonly said = new Map<string, string>();

    /** Tool call ids already started. */
    private readonly calls = new Set<string>();

    /** A tool call's content sent in pieces, kept for its end. */
    private readonly pieces = new Map<string, unknown[]>();

    /** v1 messages made from one v2 message that did not fit in one read. */
    private readonly queued: AcpSessionMessage[] = [];

    constructor(private readonly inner: V2Session) {}

    get sessionId(): string {

        return this.inner.sessionId;
    }

    get newSessionResponse(): { sessionId: string; configOptions?: AcpConfigOption[] } {

        const response = this.inner.newSessionResponse;
        const configOptions = v1ConfigOptions(response.configOptions);

        return { sessionId: response.sessionId, ...(configOptions ? { configOptions } : {}) };
    }

    async prompt(prompt: string | AcpContentBlock[], options?: AcpRequestOptions): Promise<AcpPromptResponse> {

        let turn: V2Turn | undefined;

        const ended = new Promise<AcpPromptResponse>((resolve, reject) => {

            turn = this.turn = { resolve, reject, running: false };
        });

        // Settled by the give-up below even when nobody waits on it.
        ended.catch(() => undefined);

        const signal = options?.cancellationSignal;
        const giveUp = (): void => this.giveUp();

        signal?.addEventListener("abort", giveUp, { once: true });

        try {

            // Resolves once the agent has taken the message, not when
            // the turn is over.
            await this.inner.prompt(prompt, options);

            return await ended;

        } catch (error) {

            // Not taken: no turn is running.
            if (this.turn === turn)
                this.turn = undefined;

            throw error;

        } finally {

            signal?.removeEventListener("abort", giveUp);
        }
    }

    /** Stops waiting for the turn - see `AcpAgentSession.giveUpAfter`. A late idle report is then not this turn's. */
    private giveUp(): void {

        const turn = this.turn;

        this.turn = undefined;

        const error = Object.assign(new Error("Stopped waiting for the turn."), { code: REQUEST_CANCELLED });

        turn?.reject(error);

        this.failNext = error;
        this.reading?.abort();
    }

    async nextUpdate(): Promise<AcpSessionMessage> {

        for (;;) {

            const waiting = this.queued.shift();

            if (waiting)
                return waiting;

            if (this.failNext !== undefined) {

                const error = this.failNext;

                this.failNext = undefined;

                throw error;
            }

            const reading = this.reading = new AbortController();

            let message: V2Message;

            try {

                // eslint-disable-next-line no-await-in-loop
                message = await this.inner.nextUpdate(reading.signal);

            } catch (error) {

                // The read was stopped by a give-up: throw that instead.
                if (reading.signal.aborted && this.failNext !== undefined)
                    continue;

                throw error;

            } finally {

                if (this.reading === reading)
                    this.reading = undefined;
            }

            const converted = this.convert(message);

            if (converted)
                return converted;
        }
    }

    dispose(): void {

        this.inner.dispose();
    }

    /** One v2 message in v1 form, or nothing when v1 has no such message. */
    private convert(message: V2Message): AcpSessionMessage | undefined {

        if (message.kind === "stop") {

            const turn = this.turn;

            // An idle report with no turn running, or before the agent
            // started on it: a state snapshot, not this turn's end.
            if (!turn?.running)
                return undefined;

            this.turn = undefined;

            const response = v1Stop(message.update, message.stopReason);

            turn.resolve(response);

            return { kind: "stop", response };
        }

        const update = message.update;
        const kind = update.sessionUpdate;

        switch (kind) {

            case "state_update":

                if (this.turn && update.state !== "idle")
                    this.turn.running = true;

                return undefined;

            case "agent_message_chunk":
            case "agent_thought_chunk":

                return this.chunk(kind, update.messageId, update.content);

            case "agent_message":
            case "agent_thought":

                return this.whole(kind === "agent_message" ? "agent_message_chunk" : "agent_thought_chunk", update.messageId, update.content);

            case "tool_call_update":

                return this.toolCall(update);

            case "tool_call_content_chunk": {

                const id = String(update.toolCallId ?? "");

                if (id)
                    this.pieces.set(id, [...this.pieces.get(id) ?? [], update.content]);

                return undefined;
            }

            case "plan_update": {

                const plan = update.plan as { type?: string; entries?: unknown[] } | undefined;

                return plan?.type === "items"
                    ? session({ sessionUpdate: "plan", entries: plan.entries ?? [] })
                    : undefined;
            }

            case "plan_removed":

                return session({ sessionUpdate: "plan", entries: [] });

            // The list as it stands now, not as this update had it: by
            // the time an update is read, a newer change may have been
            // made - see `SET_CONFIG_OPTION` in `wrapContext`.
            case "config_option_update":

                return session({
                    ...update,
                    configOptions: v1ConfigOptions(this.inner.configOptions ?? update.configOptions as unknown[]) ?? []
                } as AcpSessionUpdate);

            // The same in both versions.
            case "usage_update":
            case "available_commands_update":
            case "session_info_update":
            case "compaction_update":
            case "compaction_summary_chunk":

                return session(update as unknown as AcpSessionUpdate);

            // Echoes of what was sent, and what this does not cover yet.
            default:

                return undefined;
        }
    }

    /** A piece of text, remembered so a whole message after it repeats nothing. */
    private chunk(kind: string, messageId: unknown, content: unknown): AcpSessionMessage | undefined {

        const block = content as { type?: string; text?: string } | undefined;

        if (block?.type === "text" && typeof messageId === "string")
            this.said.set(messageId, (this.said.get(messageId) ?? "") + (block.text ?? ""));

        return session({ sessionUpdate: kind, content: block } as AcpSessionUpdate);
    }

    /**
     * A whole message: only the text its chunks did not already send.
     * A message that changed what was already sent cannot be taken back,
     * so nothing is sent for it.
     */
    private whole(kind: string, messageId: unknown, content: unknown): AcpSessionMessage | undefined {

        const text = (Array.isArray(content) ? content : [])
            .map(block => (block as { type?: string; text?: string }).type === "text" ? (block as { text?: string }).text ?? "" : "")
            .join("");

        const id = typeof messageId === "string" ? messageId : "";
        const sent = this.said.get(id) ?? "";

        if (!text.startsWith(sent) || text === sent)
            return undefined;

        this.said.set(id, text);

        return session({ sessionUpdate: kind, content: { type: "text", text: text.slice(sent.length) } } as AcpSessionUpdate);
    }

    /**
     * The first update for a call is its start; the rest are its
     * updates. A call whose first update already ends it gets both. Its
     * pieces of content go on its end.
     */
    private toolCall(update: Record<string, unknown>): AcpSessionMessage {

        const id = String(update.toolCallId ?? "");
        const first = id !== "" && !this.calls.has(id);

        const status = update.status;
        const finished = status === "completed" || status === "failed" || status === "cancelled";

        const pieces = finished ? this.pieces.get(id) : undefined;

        if (finished) {

            this.calls.delete(id);
            this.pieces.delete(id);

        } else if (first)
            this.calls.add(id);

        const end = session({
            ...update,
            sessionUpdate: "tool_call_update",
            ...(pieces && update.content == null ? { content: pieces } : {})
        } as AcpSessionUpdate);

        if (!first)
            return end;

        if (!finished)
            return session({ ...update, sessionUpdate: "tool_call" } as AcpSessionUpdate);

        // The start without its result, then the end.
        const started: Record<string, unknown> = { ...update, sessionUpdate: "tool_call" };

        delete started.status;
        delete started.content;
        delete started.rawOutput;

        this.queued.push(end);

        return session(started as unknown as AcpSessionUpdate);
    }
}

function session(update: AcpSessionUpdate): AcpSessionMessage {

    return { kind: "session_update", update };
}

/**
 * The turn's tokens from claude-agent-acp's own copy of them. ACP took
 * `usage` out of the idle report, and since 2.16.0 the SDK drops it from
 * the report the adapter still sends (0.109.0). An adapter built on
 * 2.16.0 sends `token_usage` updates in its place, which are not read
 * here yet.
 */
function claudeUsage(update: Record<string, unknown>): AcpUsage | undefined {

    const counts = (update._meta as { quota?: { token_count?: Record<string, unknown> } } | null | undefined)?.quota?.token_count;

    if (typeof counts?.inputTokens !== "number" || typeof counts.outputTokens !== "number")
        return undefined;

    const count = (value: unknown): number | null => typeof value === "number" ? value : null;

    return {
        inputTokens: counts.inputTokens,
        outputTokens: counts.outputTokens,
        cachedReadTokens: count(counts.cachedInputTokens),
        cachedWriteTokens: count(counts.cachedWriteTokens),
        ...(typeof counts.totalTokens === "number" ? { totalTokens: counts.totalTokens } : {})
    };
}

/** The idle report as a v1 `PromptResponse`. An `error` stop names its message. Exported for tests. */
export function v1Stop(update: Record<string, unknown>, stopReason: string | null | undefined): AcpPromptResponse {

    const usage = (update.usage as AcpUsage | null | undefined) ?? claudeUsage(update);
    const error = (update.error as { message?: unknown } | null | undefined)?.message;

    const reason = stopReason === "error" && typeof error === "string" && error
        ? `error (${error})`
        : stopReason ?? undefined;

    return {
        ...(reason ? { stopReason: reason } : {}),
        ...(usage ? { usage } : {})
    };
}
