import { AcpMcpServer } from "../mcpServers";
import { AcpElicitationRequest, AcpElicitationResponse } from "../acpElicitation";
import type { AcpSystemPrompt } from "./sessionStart";

/*
 * The ACP SDK: the request names, the shapes of its objects and messages, and loading it.
 */

/** ACP method names this file uses, spelled once. */
export const REQUEST_PERMISSION = "session/request_permission";

export const ELICITATION_CREATE = "elicitation/create";

export const INITIALIZE = "initialize";

export const SET_CONFIG_OPTION = "session/set_config_option";

export const SET_MODEL = "session/set_model";

export const SESSION_LOAD = "session/load";

export const SESSION_CANCEL = "session/cancel";

/** The event name for a message the running turn did not take - see `AcpExtension.steer`. */
export const STEER = "steer";

/** The name every turn-end event carries - the ACP method that produced it, spelled once. */
export const PROMPT = "session/prompt";

/**
 * Only the shape this file uses out of `@agentclientprotocol/sdk`. The
 * package's own types are far wider - a generated union of every ACP
 * method - and this stays deliberately narrow so a test can hand in a
 * plain object satisfying these few methods without loading the SDK.
 */
export interface AcpSdk {

    PROTOCOL_VERSION: number;

    ndJsonStream(output: WritableStream<Uint8Array>, input: ReadableStream<Uint8Array>): AcpStream;

    client(options: { name: string }): AcpClientApp;
}

export type AcpStream = unknown;

export interface AcpClientApp {

    onRequest(method: typeof REQUEST_PERMISSION, handler: (ctx: AcpPermissionRequestContext) => Promise<AcpPermissionResponse>): AcpClientApp;

    onRequest(
        method: typeof ELICITATION_CREATE,
        handler: (ctx: { params: AcpElicitationRequest; signal?: AbortSignal }) => Promise<AcpElicitationResponse>
    ): AcpClientApp;

    /**
     * A request the protocol does not define - a vendor's own. `parse`
     * hands the raw params through; a throw from `handler` goes back to
     * the agent as an error.
     */
    onRequest(method: string, parse: (raw: unknown) => unknown, handler: (ctx: { params: unknown }) => Promise<unknown>): AcpClientApp;

    /** A notification the protocol does not define - a vendor's own. `parse` hands the raw params through. */
    onNotification(method: string, parse: (raw: unknown) => unknown, handler: (ctx: { params: unknown }) => void): AcpClientApp;

    connect(stream: AcpStream): AcpConnection;
}

export interface AcpPermissionRequestContext {

    params: {

        /*
         * `locations` and `rawInput` are the protocol's two ways of
         * naming the files a call touches, and the jail reads both -
         * an agent fills in whichever its own tool schema produced.
         */
        toolCall?: {

            title?: string;

            /** The protocol's own `ToolKind` - `read`, `edit`, `execute` and the rest. */
            kind?: string | null;

            locations?: { path: string }[] | null;

            rawInput?: unknown;
        };

        options: { optionId: string; kind: string; name?: string }[];
    };
}

export interface AcpPermissionResponse {

    // `cancelled` is what a refusal falls back to when the agent
    // offered no rejecting option of its own.
    outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" };
}

/** Exported for tests - the few methods this file calls on the real `ClientConnection`. */
export interface AcpConnection {

    readonly agent: AcpAgentContext;

    close(error?: unknown): void;
}

/** Exported for tests - the few methods this file calls on the real `ClientContext`. */
export interface AcpAgentContext {

    request(method: typeof INITIALIZE, params: { protocolVersion: number; clientCapabilities: Record<string, unknown> })
        : Promise<{ protocolVersion: number; agentCapabilities?: unknown }>;

    request(method: typeof SET_CONFIG_OPTION, params: { sessionId: string; configId: string; value: string })
        : Promise<{ configOptions: AcpConfigOption[] }>;

    request(method: typeof SET_MODEL, params: { sessionId: string; modelId: string }): Promise<unknown>;

    /** Answers with what `session/new` would have, minus the id - which the caller already has. */
    request(method: typeof SESSION_LOAD, params: { sessionId: string; cwd: string; additionalDirectories?: string[]; mcpServers: AcpMcpServer[]; systemPrompt?: AcpSystemPrompt; _meta?: Record<string, unknown> })
        : Promise<Omit<AcpSessionResponse, "sessionId"> | null | undefined>;

    request(method: string, params?: unknown): Promise<never>;

    notify(method: typeof SESSION_CANCEL, params: { sessionId: string }): Promise<void>;

    buildSession(cwd: string): AcpSessionBuilder;

    /** The whole `session/new` request - for `_meta`, see `AcpExtension.sessionMeta`; for `systemPrompt`, `offersSystemPrompt`. */
    buildSession(request: { cwd: string; mcpServers: AcpMcpServer[]; systemPrompt?: AcpSystemPrompt; _meta?: Record<string, unknown> }): AcpSessionBuilder;

    /**
     * The SDK's own step after `session/new`: routes one session id's
     * updates into a queue and wraps it as an active session. Private in
     * the SDK's types, public in its JavaScript - see {@link loadSession}
     * for why it is used and what happens if it goes away.
     */
    attachSession?(response: AcpSessionResponse): AcpActiveSession;
}

/** What `session/new` and `session/load` answer with, as far as this file reads it. */
export interface AcpSessionResponse {

    sessionId: string;

    configOptions?: AcpConfigOption[] | null;

    models?: AcpModelState | null;
}

/**
 * ACP's `models` list, marked unstable in its schema: what the agent
 * runs, and which it is on. Set with `session/set_model`. Kiro CLI
 * lists its models this way.
 */
export interface AcpModelState {

    currentModelId: string;

    availableModels: { modelId: string; name?: string | null; description?: string | null }[];
}

/**
 * One session configuration option, as `session/new` returns them -
 * the protocol's "session config options". The one this provider
 * reads is the select with `category: "model"`: its choices are the
 * agent's model list, and `session/set_config_option` on its `id`
 * picks one. Every other option is the agent's own business.
 */
export interface AcpConfigOption {

    id: string;

    name: string;

    category?: string | null;

    type: "select" | "boolean";

    currentValue: string | boolean;

    /** Flat, or grouped - either way each choice has a `value` and a `name`. */
    options?: AcpConfigChoice[] | { group: string; name: string; options: AcpConfigChoice[] }[];
}

export interface AcpConfigChoice {

    value: string;

    name: string;

    description?: string | null;
}

export interface AcpSessionBuilder {

    withAdditionalDirectories(directories: string[]): AcpSessionBuilder;

    withMcpServer(server: AcpMcpServer): AcpSessionBuilder;

    start(): Promise<AcpActiveSession>;
}

/** Exported for tests - the few methods this file calls on the real `ActiveSession`. */
export interface AcpActiveSession {

    readonly sessionId: string;

    /** The whole `session/new` (or `session/load`) response - read for its model list. */
    readonly newSessionResponse: Partial<AcpSessionResponse>;

    prompt(prompt: string | AcpContentBlock[], options?: AcpRequestOptions): Promise<AcpPromptResponse>;

    nextUpdate(): Promise<AcpSessionMessage>;

    dispose(): void;
}

/** The SDK's options for one request, as far as this file uses them - see `AcpAgentSession.giveUpAfter`. */
export interface AcpRequestOptions {

    /** Aborting it gives up on the request - with `stopWaitingOnCancel`, at once. */
    cancellationSignal?: AbortSignal;

    /** `true`: an abort rejects the request right away with `REQUEST_CANCELLED`, and a late answer is dropped. */
    stopWaitingOnCancel?: boolean;
}

export type AcpSessionMessage =
    | { kind: "session_update"; update: AcpSessionUpdate }
    | { kind: "stop"; response: AcpPromptResponse };

/** ACP's `PromptResponse` - what `session/prompt` resolves with. `usage` is marked unstable in its own schema. */
export interface AcpPromptResponse {

    stopReason?: string;

    usage?: AcpUsage;
}

/** ACP's `Usage`, every field optional here for the reason {@link describeAcpUsage} states. */
export interface AcpUsage {

    totalTokens?: number;

    inputTokens?: number;

    outputTokens?: number;

    thoughtTokens?: number | null;

    cachedReadTokens?: number | null;

    cachedWriteTokens?: number | null;

    /**
     * Not ACP's own: cache reads an extension found already counted
     * inside `inputTokens` (Copilot CLI's). Shown as the cached share
     * and never added to "in" a second time, unlike `cachedReadTokens`.
     */
    cachedInsideTokens?: number;
}

/** ACP's `Cost`, as a `usage_update` carries it. */
export interface AcpCost {

    amount?: number;

    currency?: string;
}

export interface AcpContentBlock {

    type: string;

    text?: string;

    uri?: string;

    name?: string;

    mimeType?: string;

    /** An `image` block's bytes, base64. */
    data?: string;
}

export interface AcpToolCallUpdate {

    toolCallId?: string;

    title?: string;

    kind?: string;

    status?: string;

    rawInput?: unknown;

    rawOutput?: unknown;

    locations?: { path?: string }[];
}

export interface AcpSessionUpdate extends AcpToolCallUpdate {

    sessionUpdate: string;

    content?: { type: string; text?: string };

    entries?: unknown[];

    currentModeId?: string;

    /** `usage_update` only - ACP flattens its `UsageUpdate` into the update itself. */
    cost?: AcpCost;

    /** `usage_update` only: tokens in the window now, and the window's size. */
    used?: number;

    size?: number;

    /** `config_option_update` only: every config option, as they stand now. */
    configOptions?: AcpConfigOption[] | null;

    /** `available_commands_update` only: the agent's slash commands - see `commandListFile.ts`. */
    availableCommands?: unknown[];
}

export let sdk: Promise<AcpSdk> | undefined;

export function loadSdk(): Promise<AcpSdk> {

    // The `/unstable` entry, not the default one. Since SDK 2.0 the default
    // entry knows only the parts of ACP marked stable, and the SDK's own
    // migration guide says it can drop unstable fields from what it reads.
    // This file reads parts marked unstable, such as a turn's `usage`.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    return sdk ??= (import("@agentclientprotocol/sdk/unstable") as unknown as Promise<AcpSdk>);
}
