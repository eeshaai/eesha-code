import { describe, expect, it } from "vitest";

import { ELICITATION_CREATE, INITIALIZE, REQUEST_PERMISSION, SET_CONFIG_OPTION } from "../acpProvider/acpSdk";
import { V2ActiveSession, type V2Message, type V2Session, v1AgentCapabilities, v1ConfigOptions, v1Permission, v1Stop, wrapSdkV2 } from "../acpProvider/acpV2";

/** A fake v2 `ActiveSession`: the test pushes messages and decides when a prompt is taken. */
function fakeV2Session(): {
    session: V2Session & { configOptions?: unknown[] };
    push(message: V2Message): void;
    prompts: unknown[];
    take(): void;
    refuse(error: Error): void;
    configSets: unknown[];
} {

    const queue: V2Message[] = [];
    let waiter: { resolve(message: V2Message): void; reject(error: unknown): void } | undefined;
    let taking: { resolve(value: unknown): void; reject(error: unknown): void } | undefined;
    const prompts: unknown[] = [];
    const configSets: unknown[] = [];

    const session: V2Session & { configOptions?: unknown[] } = {

        sessionId: "s1",

        newSessionResponse: { sessionId: "s1", configOptions: [{ configId: "model", name: "Model", category: "model", type: "select", currentValue: "a", options: [{ value: "a", name: "A" }] }] },

        configOptions: undefined,

        async setConfigOption(request) {

            configSets.push(request);

            session.configOptions = [{ configId: request.configId, name: "Set", type: "select", currentValue: request.value }];

            return { configOptions: session.configOptions };
        },

        prompt(prompt) {

            prompts.push(prompt);

            return new Promise((resolve, reject) => { taking = { resolve, reject }; });
        },

        nextUpdate(signal) {

            const next = queue.shift();

            if (next)
                return Promise.resolve(next);

            return new Promise((resolve, reject) => {

                waiter = { resolve, reject };

                signal?.addEventListener("abort", () => {

                    waiter = undefined;
                    reject(new Error("read aborted"));
                }, { once: true });
            });
        },

        dispose() { /* nothing */ }
    };

    return {
        session,
        prompts,
        configSets,
        push(message) {

            if (waiter) {

                const w = waiter;

                waiter = undefined;
                w.resolve(message);

            } else
                queue.push(message);
        },
        take() { taking?.resolve({ messageId: "m1" }); },
        refuse(error) { taking?.reject(error); }
    };
}

const update = (body: Record<string, unknown>): V2Message => ({ kind: "session_update", update: body });

const idle = (stopReason: string, extra: Record<string, unknown> = {}): V2Message =>
    ({ kind: "stop", update: { sessionUpdate: "state_update", state: "idle", stopReason, ...extra }, stopReason });

/** Reads `count` v1 messages. */
async function read(session: V2ActiveSession, count: number): Promise<unknown[]> {

    const out: unknown[] = [];

    for (let i = 0; i < count; i++)
        // eslint-disable-next-line no-await-in-loop
        out.push(await session.nextUpdate());

    return out;
}

describe("ACP v2 in v1 shapes", () => {

    it("ends a turn on the idle report after running, not on an idle report before it", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);

        const turn = session.prompt("hi");

        fake.take();

        // A snapshot from before the agent started: not the end.
        fake.push(idle("end_turn"));
        fake.push(update({ sessionUpdate: "state_update", state: "running" }));
        fake.push(update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "Hel" } }));
        fake.push(update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "lo" } }));
        fake.push(idle("end_turn", { usage: { totalTokens: 3, inputTokens: 2, outputTokens: 1 } }));

        expect(await read(session, 3)).toEqual([
            { kind: "session_update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hel" } } },
            { kind: "session_update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "lo" } } },
            { kind: "stop", response: { stopReason: "end_turn", usage: { totalTokens: 3, inputTokens: 2, outputTokens: 1 } } }
        ]);

        expect(await turn).toEqual({ stopReason: "end_turn", usage: { totalTokens: 3, inputTokens: 2, outputTokens: 1 } });
        expect(fake.prompts).toEqual(["hi"]);
    });

    it("sends only the new text of a whole message that follows its chunks", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);

        fake.push(update({ sessionUpdate: "agent_message_chunk", messageId: "a1", content: { type: "text", text: "Hello" } }));
        fake.push(update({ sessionUpdate: "agent_message", messageId: "a1", content: [{ type: "text", text: "Hello" }] }));
        fake.push(update({ sessionUpdate: "agent_thought", messageId: "t1", content: [{ type: "text", text: "Hmm" }] }));
        fake.push(update({ sessionUpdate: "agent_message", messageId: "a1", content: [{ type: "text", text: "Hello there" }] }));

        expect(await read(session, 3)).toEqual([
            { kind: "session_update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } } },
            { kind: "session_update", update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Hmm" } } },
            { kind: "session_update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: " there" } } }
        ]);
    });

    it("reads a tool call's first update as its start, and puts its pieces of content on its end", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);

        fake.push(update({ sessionUpdate: "tool_call_update", toolCallId: "c1", title: "Read a.ts", kind: "read", status: "in_progress" }));
        fake.push(update({ sessionUpdate: "tool_call_content_chunk", toolCallId: "c1", content: { type: "content", content: { type: "text", text: "line 1" } } }));
        fake.push(update({ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" }));

        expect(await read(session, 2)).toEqual([
            { kind: "session_update", update: { sessionUpdate: "tool_call", toolCallId: "c1", title: "Read a.ts", kind: "read", status: "in_progress" } },
            {
                kind: "session_update",
                update: { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", content: [{ type: "content", content: { type: "text", text: "line 1" } }] }
            }
        ]);
    });

    it("gives a call whose first update already ends it both a start and an end", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);

        fake.push(update({ sessionUpdate: "tool_call_update", toolCallId: "c2", title: "ls", kind: "execute", status: "completed", rawOutput: "a.ts" }));

        expect(await read(session, 2)).toEqual([
            { kind: "session_update", update: { sessionUpdate: "tool_call", toolCallId: "c2", title: "ls", kind: "execute" } },
            { kind: "session_update", update: { sessionUpdate: "tool_call_update", toolCallId: "c2", title: "ls", kind: "execute", status: "completed", rawOutput: "a.ts" } }
        ]);
    });

    it("turns an item plan into a v1 plan, and leaves out markdown plans and echoes", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);

        const entries = [{ content: "Write tests", priority: "high", status: "pending" }];

        fake.push(update({ sessionUpdate: "user_message", messageId: "u1", content: [{ type: "text", text: "hi" }] }));
        fake.push(update({ sessionUpdate: "plan_update", plan: { type: "markdown", planId: "p0", content: "# Plan" } }));
        fake.push(update({ sessionUpdate: "plan_update", plan: { type: "items", planId: "p1", entries } }));
        fake.push(update({ sessionUpdate: "config_option_update", configOptions: [{ configId: "effort", name: "Effort", type: "select", currentValue: "low", options: [] }] }));

        expect(await read(session, 2)).toEqual([
            { kind: "session_update", update: { sessionUpdate: "plan", entries } },
            { kind: "session_update", update: { sessionUpdate: "config_option_update", configOptions: [{ id: "effort", name: "Effort", type: "select", currentValue: "low", options: [] }] } }
        ]);
    });

    it("gives up on a turn when its signal aborts: the read throws once, and a late idle report is not a turn's end", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);
        const stop = new AbortController();

        const turn = session.prompt("hi", { cancellationSignal: stop.signal, stopWaitingOnCancel: true });

        fake.take();
        fake.push(update({ sessionUpdate: "state_update", state: "running" }));

        const reading = session.nextUpdate();

        await Promise.resolve();

        stop.abort();

        await expect(turn).rejects.toMatchObject({ code: -32800 });
        await expect(reading).rejects.toMatchObject({ code: -32800 });

        // The agent's late answer to the cancel, then the next turn.
        fake.push(idle("cancelled"));

        const next = session.prompt("again");

        fake.take();
        fake.push(update({ sessionUpdate: "state_update", state: "running" }));
        fake.push(idle("end_turn"));

        expect(await session.nextUpdate()).toEqual({ kind: "stop", response: { stopReason: "end_turn" } });
        expect(await next).toEqual({ stopReason: "end_turn" });
    });

    it("leaves no turn waiting when the agent does not take the prompt", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);

        const turn = session.prompt("hi");

        fake.refuse(new Error("busy"));

        await expect(turn).rejects.toThrow("busy");

        fake.push(update({ sessionUpdate: "state_update", state: "running" }));
        fake.push(idle("end_turn"));
        fake.push(update({ sessionUpdate: "usage_update", used: 10, size: 100 }));

        // No turn was running, so the idle report is not a `stop`.
        expect(await session.nextUpdate()).toEqual({ kind: "session_update", update: { sessionUpdate: "usage_update", used: 10, size: 100 } });
    });

    it("gives a config update the options as they stand now, not as the update had them", async () => {

        const fake = fakeV2Session();
        const session = new V2ActiveSession(fake.session);

        // The update came before a later change was answered.
        fake.push(update({ sessionUpdate: "config_option_update", configOptions: [{ configId: "mode", name: "Mode", type: "select", currentValue: "auto" }] }));

        await fake.session.setConfigOption({ configId: "mode", type: "id", value: "default" });

        expect(await session.nextUpdate()).toEqual({
            kind: "session_update",
            update: { sessionUpdate: "config_option_update", configOptions: [{ id: "mode", name: "Set", type: "select", currentValue: "default" }] }
        });
    });

    it("gives the session/new config options in v1 shape", () => {

        const fake = fakeV2Session();

        expect(new V2ActiveSession(fake.session).newSessionResponse).toEqual({
            sessionId: "s1",
            configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "a", options: [{ value: "a", name: "A" }] }]
        });
    });
});

describe("v1Stop", () => {

    it("names the message of an error stop", () => {

        expect(v1Stop({ error: { code: -32603, message: "API overloaded" } }, "error")).toEqual({ stopReason: "error (API overloaded)" });
        expect(v1Stop({}, "error")).toEqual({ stopReason: "error" });
        expect(v1Stop({}, null)).toEqual({});
    });

    /* As claude-agent-acp 0.109.0 sends it, after SDK 2.16.1 dropped the report's own `usage`. */
    it("takes the turn's tokens from the Claude adapter's own copy when the report has no usage", () => {

        const meta = { quota: { token_count: { totalTokens: 44431, inputTokens: 2, cachedInputTokens: 29488, cachedWriteTokens: 14937, outputTokens: 4, reasoningOutputTokens: 0 } } };
        const usage = { totalTokens: 44431, inputTokens: 2, outputTokens: 4, cachedReadTokens: 29488, cachedWriteTokens: 14937 };

        expect(v1Stop({ _meta: meta }, "end_turn")).toEqual({ stopReason: "end_turn", usage });

        // The report's own counts come first, and another agent's `_meta` is not read as tokens.
        expect(v1Stop({ usage: { inputTokens: 1, outputTokens: 1 }, _meta: meta }, "end_turn").usage).toEqual({ inputTokens: 1, outputTokens: 1 });
        expect(v1Stop({ _meta: { quota: "x" } }, "end_turn")).toEqual({ stopReason: "end_turn" });
    });
});

describe("v1ConfigOptions", () => {

    it("renames configId to id, and a group's groupId to group", () => {

        expect(v1ConfigOptions([{
            configId: "model", name: "Model", type: "select", currentValue: "a",
            options: [{ groupId: "fast", name: "Fast", options: [{ value: "a", name: "A" }] }]
        }])).toEqual([{
            id: "model", name: "Model", type: "select", currentValue: "a",
            options: [{ group: "fast", name: "Fast", options: [{ value: "a", name: "A" }] }]
        }]);

        expect(v1ConfigOptions(undefined)).toBeUndefined();
    });
});

describe("v1AgentCapabilities", () => {

    it("puts v2 capabilities where the v1 code reads them", () => {

        expect(v1AgentCapabilities({
            session: { prompt: { image: {} }, mcp: { stdio: {}, http: {} }, systemPrompt: {} },
            auth: { status: {} }
        })).toEqual({
            loadSession: false,
            promptCapabilities: { image: true, embeddedContext: false },
            mcpCapabilities: { http: true, sse: false },
            sessionCapabilities: { systemPrompt: {} },
            auth: { status: {} },
            v2: { session: { prompt: { image: {} }, mcp: { stdio: {}, http: {} }, systemPrompt: {} }, auth: { status: {} } }
        });

        expect(v1AgentCapabilities(undefined)).toMatchObject({ promptCapabilities: { image: false }, mcpCapabilities: { http: false } });
    });
});

describe("v1Permission", () => {

    it("takes the call from a tool call subject, keeping the request's title when the call has none", () => {

        expect(v1Permission({ sessionId: "s1", title: "Edit a.ts", subject: { type: "tool_call", toolCall: { toolCallId: "c1", kind: "edit" } }, options: [] }))
            .toEqual({ sessionId: "s1", toolCall: { toolCallId: "c1", kind: "edit", title: "Edit a.ts" }, options: [] });
    });

    it("makes a command subject a call that runs it", () => {

        expect(v1Permission({ sessionId: "s1", title: "Run npm test", subject: { type: "command", command: "npm test", cwd: "/repo", toolCallId: "c2" }, options: [] }))
            .toEqual({ sessionId: "s1", toolCall: { toolCallId: "c2", title: "Run npm test", kind: "execute", rawInput: { command: "npm test", cwd: "/repo" } }, options: [] });
    });

    it("keeps only the title when there is no subject", () => {

        expect(v1Permission({ sessionId: "s1", title: "Go on?", options: [] })).toEqual({ sessionId: "s1", toolCall: { title: "Go on?" }, options: [] });
    });
});

describe("wrapSdkV2", () => {

    /** A fake v2 SDK that records what goes over the wire. */
    function fakeSdk(answers: Record<string, unknown>) {

        const sent: { method: string; params: unknown }[] = [];
        const handlers = new Map<string, (ctx: { params: unknown }) => Promise<unknown>>();
        const built: unknown[] = [];

        /** Each method registered, and whether it came with a parser - the real SDK refuses one for its own methods. */
        const parsed = new Map<string, boolean>();

        type Handler = (ctx: { params: unknown }) => Promise<unknown>;

        const builder = {
            withAdditionalDirectories: () => builder,
            withMcpServer: (server: unknown) => { built.push(server); return builder; },
            start: async () => fakeV2Session().session
        };

        const sdk = {
            PROTOCOL_VERSION: 2,
            ndJsonStream: () => "stream",
            client: () => {

                const app = {
                    onRequest: (method: string, parseOrHandler: unknown, handler?: Handler) => {
                        parsed.set(method, handler !== undefined);
                        handlers.set(method, handler ?? parseOrHandler as Handler);
                        return app;
                    },
                    onNotification: (method: string, _parseOrHandler: unknown, handler?: unknown) => {
                        parsed.set(method, handler !== undefined);
                        return app;
                    },
                    connect: () => ({
                        agent: {
                            request: async (method: string, params?: unknown) => { sent.push({ method, params }); return answers[method]; },
                            notify: async () => undefined,
                            buildSession: (request: unknown) => { built.push(request); return builder; }
                        },
                        close: () => undefined
                    })
                };

                return app;
            }
        };

        return { sdk, sent, handlers, built, parsed };
    }

    it("sends initialize in v2 shape and reads its answer back in v1 shape", async () => {

        const { sdk, sent } = fakeSdk({ [INITIALIZE]: { protocolVersion: 2, info: { name: "claude", version: "1" }, capabilities: { auth: { status: {} } } } });

        const ctx = wrapSdkV2(sdk, "eesha").client({ name: "eesha" }).connect("stream").agent;

        const init = await ctx.request(INITIALIZE, { protocolVersion: 2, clientCapabilities: { session: { compaction: {} } } });

        expect(sent).toEqual([{ method: INITIALIZE, params: { protocolVersion: 2, info: { name: "eesha", version: "unknown" }, capabilities: { session: { compaction: {} } } } }]);
        expect(init).toMatchObject({ protocolVersion: 2, agentCapabilities: { loadSession: false, auth: { status: {} } }, agentInfo: { name: "claude", version: "1" } });
    });

    it("names the value's type when it sets a config option, and reads the options back in v1 shape", async () => {

        const { sdk, sent } = fakeSdk({ [SET_CONFIG_OPTION]: { configOptions: [{ configId: "model", name: "Model", type: "select", currentValue: "b" }] } });

        const ctx = wrapSdkV2(sdk, "eesha").client({ name: "eesha" }).connect("stream").agent;

        const answer = await ctx.request(SET_CONFIG_OPTION, { sessionId: "s1", configId: "model", value: "b" });

        expect(sent[0].params).toEqual({ sessionId: "s1", configId: "model", value: "b", type: "id" });
        expect(answer).toEqual({ configOptions: [{ id: "model", name: "Model", type: "select", currentValue: "b" }] });
    });

    it("sets a config option of a session it started through that session", async () => {

        const { sdk, sent } = fakeSdk({});

        const ctx = wrapSdkV2(sdk, "eesha").client({ name: "eesha" }).connect("stream").agent;

        const active = await ctx.buildSession("/repo").start();

        const answer = await ctx.request(SET_CONFIG_OPTION, { sessionId: active.sessionId, configId: "mode", value: "default" });

        expect(sent).toEqual([]);
        expect(answer).toEqual({ configOptions: [{ id: "mode", name: "Set", type: "select", currentValue: "default" }] });
    });

    it("hands the session's MCP servers on as they are", () => {

        const { sdk, built } = fakeSdk({});

        const ctx = wrapSdkV2(sdk, "eesha").client({ name: "eesha" }).connect("stream").agent;

        ctx.buildSession({ cwd: "/repo", mcpServers: [{ type: "stdio", name: "eesha", command: "node", args: [], env: [] }] })
            .withMcpServer({ type: "http", name: "web", url: "http://x", headers: [] });

        expect(built).toEqual([
            { cwd: "/repo", mcpServers: [{ type: "stdio", name: "eesha", command: "node", args: [], env: [] }] },
            { type: "http", name: "web", url: "http://x", headers: [] }
        ]);
    });

    it("hands the permission handler a v1 request, and the elicitation handler the request as sent", async () => {

        const { sdk, handlers } = fakeSdk({});

        const seen: unknown[] = [];

        wrapSdkV2(sdk, "eesha").client({ name: "eesha" })
            .onRequest(REQUEST_PERMISSION, async ctx => { seen.push(ctx.params); return { outcome: { outcome: "cancelled" } }; })
            .onRequest(ELICITATION_CREATE, async ctx => { seen.push(ctx.params); return { action: "decline" }; });

        await handlers.get(REQUEST_PERMISSION)!({ params: { sessionId: "s1", title: "Edit", subject: { type: "tool_call", toolCall: { toolCallId: "c1" } }, options: [] } });
        await handlers.get(ELICITATION_CREATE)!({ params: { mode: "form", message: "Name?" } });

        expect(seen).toEqual([
            { sessionId: "s1", toolCall: { toolCallId: "c1", title: "Edit" }, options: [] },
            { mode: "form", message: "Name?" }
        ]);
    });

    it("registers v2's own methods without a parser, and a vendor's with one", () => {

        const { sdk, parsed } = fakeSdk({});

        const nothing = async () => undefined;

        wrapSdkV2(sdk, "eesha").client({ name: "eesha" })
            .onRequest(REQUEST_PERMISSION, nothing as never)
            .onRequest("_kiro/ask", raw => raw, nothing)
            .onNotification("auth/status_update", raw => raw, () => undefined)
            .onNotification("_kiro/mcp/status", raw => raw, () => undefined);

        expect(Object.fromEntries(parsed)).toEqual({
            [REQUEST_PERMISSION]: false,
            "_kiro/ask": true,
            "auth/status_update": false,
            "_kiro/mcp/status": true
        });
    });
});
