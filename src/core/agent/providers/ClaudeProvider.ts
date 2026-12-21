import { AgentProvider, ModeList, ModelChoice, ProviderDeps, ToolChoice } from "../AgentProvider";
import { EnvService } from "../../env/envService";
import { cliBinary, requireCli } from "./claudeCli";
import { homeDirectory } from "../../runner/runContext";
import { loadEngineSettings } from "../../settings/engineSettings";
import { resolveMcpServers, withHostServers } from "./mcpConfig";
import { builtInTools, readClaudeTools, writeClaudeTools } from "./claudeTools";
import { lastAccount, rememberAccount } from "../accountCache";

/*
 * The SDK's types. The value import must stay dynamic (the package is
 * ESM-only and this file is bundled as CommonJS), but a type-only
 * import is erased before emit, so it can be static. Naming the real
 * module means a field the SDK renames is a build error here.
 */
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { ASK_SERVER_NAME, ASK_TOOL_DESCRIPTION, ASK_TOOL_NAME, AskToolInput, askQuestions, askToolShape } from "./askTool";
import { TIME_NOW_DESCRIPTION, TIME_NOW_TOOL_NAME, timeNow, timeToolShape, UTC_NOW_DESCRIPTION, UTC_NOW_TOOL_NAME, utcNow } from "./timeTools";
import { CHECK_PLAN_DESCRIPTION, CHECK_PLAN_TOOL_NAME, checkPlan, checkPlanShape, markTaskDone, PlanToolInput, planToolShape, TASK_DONE_DESCRIPTION, TASK_DONE_TOOL_NAME } from "./planTools";
import { answerSteering, STEERING_TOOL_NAME, steeringDescription, SteeringToolInput, steeringToolShape } from "./steeringTool";
import { AgentSession, AgentSessionConfig, AskHook } from "../AgentSession";
import { CLAUDE_MODES, claudeEffort, claudeMode, claudeModelChoices } from "./claudeProvider/aiSettings";
import { loadSdk, resumable } from "./claudeProvider/claudeSdk";
import { ClaudeAgentSession, MessageQueue } from "./claudeProvider/agentSession";
import { describeOptions, sessionOptions, withToolsOff } from "./claudeProvider/sessionOptions";

export { resumable } from "./claudeProvider/claudeSdk";
export { ClaudeAgentSession, MessageQueue } from "./claudeProvider/agentSession";
export { ClaudeEventTranslator, describeToolResult, toolResultText, claudeMcpText } from "./claudeProvider/eventTranslator";
export { type ContextReport, contextUsageOf } from "./claudeProvider/contextUsage";
export { chosenModel, withToolsOff, sessionOptions, sandboxState, claudePermission, describeOptions } from "./claudeProvider/sessionOptions";
export { claudeModelChoices, CLAUDE_MODES, claudeMode, CLAUDE_EFFORTS, claudeEffort } from "./claudeProvider/aiSettings";

/**
 * Anthropic's Claude, as an {@link AgentProvider}.
 * https://code.claude.com/docs/en/agent-sdk
 *
 * Two structural differences from {@link CopilotProvider}, both forced
 * by the SDK:
 *
 *   1. The SDK's value is imported dynamically, inside `createSession`.
 *      It ships ESM-only and this file is bundled as CommonJS, so a
 *      static import would be a build error. It also keeps the package
 *      out of agentless runs.
 *
 *   2. One `query()` per session, driven by a queue. The SDK has no
 *      session object: `query()` returns an async generator, and the
 *      conversation lives as long as the prompt iterable it was handed
 *      stays open. See {@link ClaudeAgentSession}. Streaming-input mode
 *      is required because `interrupt()` exists only there, and
 *      {@link AgentSession.abort} is in the contract.
 */
export class ClaudeProvider implements AgentProvider {

    constructor(private readonly deps: ProviderDeps = {}) { }

    /**
     * The modes the compose box offers - see {@link CLAUDE_MODES}. Fixed,
     * so nothing is started to ask.
     */
    public async modes(): Promise<ModeList | undefined> {

        return { current: "default", modes: CLAUDE_MODES.map(mode => ({ ...mode })) };
    }

    /** Gets the SDK, downloading it the first time. Not without a CLI: there is no list to ask for then. */
    public async prepareModels(): Promise<void> {

        const settings = await loadEngineSettings(this.deps.workspaceFolder?.());

        if (cliBinary(new EnvService({ denied: settings.env.denied }).spawnEnv()))
            await loadSdk();
    }

    /**
     * The models this account can run, as the CLI reports them.
     *
     * The SDK answers `supportedModels()` off its start-up handshake,
     * which happens the moment `query()` is called - no prompt has to
     * be sent. So a query is opened with an input stream that yields
     * nothing until the list is in, then the process is aborted. One
     * CLI start per call, which is why this is only reached from a
     * surface offering a choice and cached there - never from a run.
     *
     * Fails quietly, like Copilot's: no CLI, not signed in, a changed
     * SDK - all mean "no list", and the picker then offers `auto`
     * alone rather than a broken panel.
     */
    public async models(): Promise<ModelChoice[] | undefined> {

        const settings = await loadEngineSettings(this.deps.workspaceFolder?.());

        // The same environment the session child gets, so the CLI finds
        // its sign-in and PATH the same way. No task env here: nothing
        // is being run.
        const env = new EnvService({ denied: settings.env.denied }).spawnEnv();

        // Found the same way a session finds it. Left unset, the SDK
        // looks beside itself, where the package ships no CLI, and the
        // list would fail at once.
        const binary = cliBinary(env);

        if (!binary)
            return undefined;

        const { query } = await loadSdk();

        const abort = new AbortController();

        // Held open until the list is in. An input that ended at once
        // would end the CLI's input too, and it could exit before the
        // handshake finished.
        let release: () => void = () => { };
        const gate = new Promise<void>(resolve => { release = resolve; });

        async function* held(): AsyncGenerator<SDKUserMessage> {

            await gate;
        }

        const started = query({
            prompt: held(),
            options: {
                cwd: this.deps.workspaceFolder?.() ?? homeDirectory(),
                env,
                pathToClaudeCodeExecutable: binary,
                abortController: abort,

                // No settings files, as for a session: a repo's
                // `.claude/settings.json` could otherwise run its
                // start-up hooks just from opening the model picker.
                settingSources: []
            }
        });

        try {

            return claudeModelChoices(await started.supportedModels());

        } finally {

            release();
            abort.abort();
        }
    }

    /**
     * The built-in tools the last full-set session listed - see
     * `claudeTools.ts`. Nothing until one has run.
     */
    public async tools(): Promise<ToolChoice[] | undefined> {

        return readClaudeTools()?.map(id => ({ id }));
    }

    public async createSession(config: AgentSessionConfig): Promise<AgentSession> {

        /*
         * `deps.token()` is not used: it resolves a GitHub session, which
         * Claude cannot use. The vendor's own sign-in stands - whatever
         * `claude` is logged in as, or ANTHROPIC_API_KEY from the child's
         * environment. The SDK reports which on its `init` message as
         * `apiKeySource`, and that is logged.
         */

        // Read fresh per session, before anything is started: the file
        // can change while the provider lives, and a malformed one
        // should fail before any process is spawned.
        const settings = await loadEngineSettings(this.deps.workspaceFolder?.());

        // The only source of environment values here. It answers two
        // questions: what a `${{ env.NAME }}` may read, and what the CLI
        // child inherits (`spawnEnv`).
        const envs = new EnvService({
            denied: settings.env.denied,
            taskEnv: config.env
        });

        /*
         * The child's whole environment: the machine's without the
         * denied names, with task values on top (see `spawnEnv`). An
         * ANTHROPIC_API_KEY set on the machine reaches the CLI unless
         * `env.denied` lists it - and the CLI then uses it instead of
         * its own sign-in.
         *
         * The SDK spawns a native binary. The binary itself
         * is found by {@link cliBinary} below and handed over as
         * `pathToClaudeCodeExecutable` - the SDK's own lookup only sees
         * the platform package beside itself, which the package does not
         * ship.
         */
        const env = envs.spawnEnv();

        // What the program adds itself - see `ProviderDeps.sessionEnv`.
        // Throws when a Claude session may not start yet.
        Object.assign(env as Record<string, string>, this.deps.sessionEnv?.("claude") ?? {});

        /*
         * `claudeAiConnectors`: the connectors of the claude.ai account
         * the CLI is signed in with (Gmail, Drive and the like). They are
         * not in settings.json, so no `mcp:` selection reaches them; the
         * CLI's own switch is this variable. Taken out of `extra` so it
         * never reaches the SDK as an unknown option. Absent, the CLI's
         * own default stands.
         */
        const extra = { ...(config.extra ?? {}) };

        if (typeof extra.claudeAiConnectors === "boolean")
            (env as Record<string, string>).ENABLE_CLAUDEAI_MCP_SERVERS = extra.claudeAiConnectors ? "true" : "false";

        delete extra.claudeAiConnectors;

        config = { ...config, extra };

        // Before the SDK is even loaded: its own failure for a missing
        // binary tells the user to reinstall a package they never
        // installed.
        const binary = cliBinary(env);

        requireCli(binary);

        const mcp = resolveMcpServers(withHostServers(settings.ai.mcpServers, this.deps.mcpServers?.("claude")), envs, config.mcp);

        const { query, deleteSession, createSdkMcpServer, tool, getSessionInfo } = await loadSdk();

        const abort = new AbortController();

        const queue = new MessageQueue();

        /*
         * Checked before anything starts, because the answer decides the
         * id below. Checked rather than attempted: `resume` naming a
         * missing transcript is reported by the SDK as a failed turn,
         * which would fail the phase. A miss starts a new conversation.
         */
        const resumeCheck: { resumed: boolean; reason?: string } = config.resume
            ? await resumable(getSessionInfo, config.resume, config.workingDirectory, log)
            : { resumed: false };

        const resumed = resumeCheck.resumed;

        // Our own id, unless a conversation is being resumed - then it
        // keeps the id it had (`forkSession` is off). Pinning it means
        // the id exists before the first message: `AgentSession.id` is
        // read immediately by ai@1's `reportSession`, and `delete()`
        // hands it to `deleteSession`.
        const id = resumed && config.resume ? config.resume : randomUuid();

        // The options need a way to ask the session, and the session
        // needs the options first, so the hook reaches the session
        // through a variable assigned below. Nothing calls it before the
        // first turn.
        let session: ClaudeAgentSession | undefined;

        const ask: AskHook = request => {

            if (!session)
                throw new Error("The Claude session asked a question before it was built.");

            return session.ask(request);
        };

        /*
         * Our own tools, served in-process: `createSdkMcpServer` runs
         * inside this process, so a handler is a closure over
         * the session. `alwaysLoad` keeps them out of tool search.
         *
         * The question tool's interactive gate is inside its handler,
         * not around the registration: an unattended run should hand
         * the agent a sentence it can act on, not a missing tool.
         *
         * The two clocks beside it save a shell start for the date -
         * see `timeTools`.
         */
        const askServer = createSdkMcpServer({
            name: ASK_SERVER_NAME,
            alwaysLoad: true,
            tools: [
                tool(
                    ASK_TOOL_NAME,
                    ASK_TOOL_DESCRIPTION,
                    askToolShape,
                    async (input, extra) => ({
                        content: [{
                            type: "text" as const,
                            text: await askQuestions(
                                input as AskToolInput,
                                config.interactive === true ? ask : undefined,
                                (extra as { signal?: AbortSignal } | undefined)?.signal)
                        }]
                    })),
                tool(
                    TIME_NOW_TOOL_NAME,
                    TIME_NOW_DESCRIPTION,
                    timeToolShape,
                    async () => ({ content: [{ type: "text" as const, text: timeNow() }] })),
                tool(
                    UTC_NOW_TOOL_NAME,
                    UTC_NOW_DESCRIPTION,
                    timeToolShape,
                    async () => ({ content: [{ type: "text" as const, text: utcNow() }] })),

                // Only for a session handed a plan - see `planTools`.
                ...(config.plan
                    ? [tool(
                        TASK_DONE_TOOL_NAME,
                        TASK_DONE_DESCRIPTION,
                        planToolShape,
                        async input => ({ content: [{ type: "text" as const, text: markTaskDone(config.plan!, input as PlanToolInput) }] }))]
                    : []),

                // And for the session writing one.
                ...(config.checkPlan
                    ? [tool(
                        CHECK_PLAN_TOOL_NAME,
                        CHECK_PLAN_DESCRIPTION,
                        checkPlanShape,
                        async () => ({ content: [{ type: "text" as const, text: checkPlan(config.checkPlan!) }] }))]
                    : []),

                // Only when the project has tagged steering files - see `steeringTool`.
                ...(config.steering?.length
                    ? [tool(
                        STEERING_TOOL_NAME,
                        steeringDescription(config.steering),
                        steeringToolShape,
                        async input => ({
                            content: [{
                                type: "text" as const,
                                text: answerSteering(config.steering!, input as SteeringToolInput, text => log(text))
                            }]
                        }))]
                    : [])
            ]
        });

        // `resume` is dropped when the check above said no, so the
        // options match what was decided.
        // Our own permission check, when the host hands one in.
        const gate = this.deps.permissions?.("claude", config.workingDirectory, config.chat);

        const options = sessionOptions(
            resumed ? config : { ...config, resume: undefined },
            id, env, abort, this.deps.directories?.(), mcp, log, askServer,
            settings.debug, this.deps.resources?.(), binary,
            (permission, raw, callId) => session?.allowedWithoutAsking(permission, raw, callId),
            gate ? { gate, ...(config.interactive === true ? { ask } : {}) } : undefined,
            callId => session?.takeStoppedResult(callId));

        // The tools the settings take away: added to the blocked list,
        // never replacing it.
        withToolsOff(options, this.deps.toolsOff?.("claude"));

        function log(text: string, stream?: "stdout" | "stderr" | "system"): void {

            config.log?.(text, stream ?? "system");
        }

        log(`Session options:\n${describeOptions(options)}`);

        // Only a session with every built-in tool lists them all; one
        // started with a picked `tools` list would shrink the picker.
        const fullSet = (options as { tools?: unknown }).tools === undefined;

        // Nothing has been spawned yet - `query` is lazy, and the first
        // message the queue yields is what starts the child process.
        const stream = query({ prompt: queue.stream(), options });

        session = new ClaudeAgentSession(
            id, stream, queue, abort, deleteSession, config.signal, log, resumed, resumeCheck.reason,
            fullSet ? tools => writeClaudeTools(builtInTools(tools)) : undefined,

            // Claude's own title for the conversation. The SDK's
            // `customTitle` is a /rename if there was one, else the
            // title Claude wrote itself; `summary` would fall back to
            // the first prompt, which the chat already shows.
            async () => (await getSessionInfo(id, { dir: config.workingDirectory }))?.customTitle,

            // The account kept from the last session, shown until a
            // fresh one is read - see `accountCache.ts`.
            { remember: rememberAccount, last: lastAccount });

        session.agentMode = claudeMode(config.agentMode, log);
        session.effort = claudeEffort(config.effort);

        // The person's afterTool hooks, told as each call's result comes in.
        if (gate?.afterTool)
            session.afterTool = (call, outcome) => gate.afterTool?.(call, outcome);

        return session;
    }
}

/*
 * The ask contract lives in `AgentSession`, shared by all providers.
 * Re-exported here for importers of this file.
 */
export type { AskHook, AskRequest, PendingAsk } from "../AgentSession";

export { NOT_INTERACTIVE } from "../AgentSession";

/** `crypto.randomUUID`, via the global Node provides. */
function randomUuid(): string {

    return globalThis.crypto.randomUUID();
}
