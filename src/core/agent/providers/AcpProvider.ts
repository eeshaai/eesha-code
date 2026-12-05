import { Readable, Writable } from "stream";
import { SecretMasker } from "../../runner/SecretMasker";

import { AgentProvider, ModelChoice, ModeList, ProviderDeps } from "../AgentProvider";
import { homeDirectory } from "../../runner/runContext";
import { extensionsFor } from "./acpExtensions";
import { EnvService } from "../../env/envService";
import { loadEngineSettings } from "../../settings/engineSettings";
import { appName } from "../../loader/profilePaths";
import { resolveAcpAgent } from "./acpConfig";
import { AgentSession, AgentSessionConfig } from "../AgentSession";
import { CONFIG_OPTIONS_WAIT_MS, awaitConfigOptions, choicesOf, effortsByModel, modeGuardOf, modeOption, modelChoices, modelList, type AcpListing } from "./acpProvider/aiSettings";
import { logRawAcp, registerRawSecret, spawnAgent } from "./acpProvider/agentProcess";
import { INITIALIZE, loadSdk, type AcpStream } from "./acpProvider/acpSdk";
import { loadSession } from "./acpProvider/sessionStart";
import { createSession } from "./acpProvider/createSession";

export { type AcpConnection, type AcpAgentContext, type AcpSessionResponse, type AcpModelState, type AcpConfigOption, type AcpConfigChoice, type AcpActiveSession, type AcpRequestOptions, type AcpSessionMessage, type AcpPromptResponse, type AcpUsage, type AcpCost, type AcpToolCallUpdate, type AcpSessionUpdate } from "./acpProvider/acpSdk";
export { describeAcpSession, agentTitle, prefaceOf, type AcpSystemPrompt, offersSystemPrompt, systemPromptOf, sessionSetupRequest, offersLoad, loadSession, startTimesLine, extraFolders } from "./acpProvider/sessionStart";
export { localMcpServers, startMcpFile, forwardableMcpServers } from "./acpProvider/mcpServers";
export { modelOption, choicesOf, type AcpModelList, modelList, modelChoices, applyModel, awaitConfigOptions, type WantedSettings, settingsStillMissing, modeOption, effortOption, effortsByModel, applyEffort, modeGuardOf, blockedCommandIn, applyAgentMode } from "./acpProvider/aiSettings";
export { turnedOffTool, refusedWrite, gatedAcpAnswer, applyPermissionOption } from "./acpProvider/permissions";
export { logRawAcp, registerRawSecret, mcpSecretValues, isKnownAcpNoise, acpStderrStream } from "./acpProvider/agentProcess";
export { withToolName, readTerminalOutput, withLiveOutput, acpFailureReason, acpOutputText } from "./acpProvider/toolUpdates";
export { AcpAgentSession, takesImages, sdkMessage } from "./acpProvider/agentSession";
export { MAIN_SPEAKER, AcpEventTranslator, describeAcpUsage, acpTokens, acpContext, describeAcpCost, describeCharge, describeStopReason } from "./acpProvider/eventTranslator";

/**
 * Any agent that speaks the Agent Client Protocol, as an
 * {@link AgentProvider}.
 * https://agentclientprotocol.com
 *
 * One file for every ACP agent rather than one per vendor. Which binary
 * runs is `ai.acpAgents.<id>` in settings.json (`{ command, args?, env?
 * }`); this provider is registered once per configured id by
 * `coreProviders`'s fallback (see `AgentProviders.registerFallback`),
 * and spawns that command instead of importing a vendor SDK.
 *
 * Covers only what this build's SDD flow needs:
 *
 *   1. **The agent's response** - `session/prompt` plus the
 *      `agent_message_chunk` / `agent_thought_chunk` updates it streams,
 *      buffered per turn and flushed as one `message` / `reasoning`
 *      event when the turn stops, so a task log gets whole lines, not
 *      word fragments. The buffer is also published as it fills, as an
 *      ephemeral `delta`, so a panel can paint the answer while it is
 *      written - see `AcpEventTranslator.painting`.
 *   2. **Permissions** - `session/request_permission`, answered the same
 *      way `onPermissionRequest` answers it in `CopilotProvider`: approve
 *      once, unattended, so a tool call never hangs a headless task.
 *   3. **Questions** - `elicitation/create`, answered by asking the
 *      person, exactly as `ClaudeProvider` answers `AskUserQuestion`:
 *      one `ask` event per form field, settled by `respond`. See
 *      {@link askElicitation} for what it declines rather than guesses
 *      at, and note the capability is advertised only when
 *      `config.interactive` says somebody is watching.
 *
 *      Not every question arrives that way. An agent that cannot
 *      proceed may just end its turn with the question in its message
 *      and no file written - Claude's ACP wrapper does this: the model
 *      asks clarifying questions in prose rather than calling
 *      `elicitation/create`. Turning that into
 *      "waiting on you" would be a provider-agnostic change to
 *      `aiV1/index.ts`, not something this file should special-case.
 *
 * **MCP servers** declared under `ai.mcpServers` are forwarded on
 * `session/new`, same as `ghcp`/`claude` - resolved and env-gated the
 * same way (`resolveMcpServers`), but reshaped: ACP's `mcpServers` is an
 * array of self-naming objects, not an object keyed by name, and `env`/
 * `headers` are `{ name, value }` pairs rather than a plain object - see
 * {@link AcpMcpServer}. A server whose transport (`http`/`sse`) the
 * agent did not advertise in its own `initialize` response is left out
 * and logged, rather than sent and left to fail inside the agent;
 * `stdio` is assumed baseline, since ACP's own capability flags never
 * name it. A task's per-server tool allowlist (`mcp.tools`) has no ACP
 * equivalent at `session/new`, so it is silently dropped here rather
 * than logged - see `forwardableMcpServers`'s own doc for why.
 *
 * **The model** - ACP has two ways for an agent to list its models,
 * and both are read (see {@link modelList}):
 *
 *   - Session config options: `session/new` answers with
 *     `configOptions`, and the select whose `category` is `model` lists
 *     them. Set with `session/set_config_option`. Claude's wrapper.
 *   - The `models` field (`availableModels`, `currentModelId`), set
 *     with `session/set_model`. Kiro CLI.
 *
 * A `model:` other than `auto` is set right after the session opens -
 * only when the agent offers it, and said in the log either way, so
 * "which model did it run on" is never a guess. {@link AcpProvider.models}
 * reads the same list for the picker. An agent that lists no models
 * picks its own, and `model:` is logged as ignored.
 *
 * **Resume** - `session/load`, when the agent says `loadSession: true`
 * on `initialize`. See {@link loadSession}. An agent without it starts
 * fresh and says why, which `ai@1` turns into a refusal.
 *
 * **Vendor extras** - a vendor's own notifications, its data inside
 * standard updates, and its own requests after a turn are handled by the
 * extensions in `acpExtensions.ts`. Which ones a runtime gets is its
 * `ai.acpAgents.<id>.extensions` - nothing here checks which agent is
 * running.
 *
 * Session list/fork/delete are out of scope: nothing in the SDD
 * flow uses them.
 * `session/request_permission` and `elicitation/create` are the only
 * client-side requests this file answers itself - besides a vendor's
 * own, which its extension answers (`AcpExtension.requests`); `fs/*` and `terminal/*`
 * capabilities are left undeclared because Claude (via
 * `claude-agent-acp`) does its own file and shell I/O as ordinary tool
 * calls rather than asking the client to do it. An unhandled client request is the SDK's to reject, not this
 * file's to guess at.
 */
export class AcpProvider implements AgentProvider {

    constructor(
        readonly agentId: string,
        readonly deps: ProviderDeps = {}
    ) { }

    /**
     * The models this agent offers, off a throwaway session's
     * `session/new` response (see {@link modelList}) - the protocol's
     * only way to ask. One agent
     * start per call, which is why this is only reached from a surface
     * offering a choice and cached there, never from a run.
     *
     * Fails quietly, like the other two: no command on PATH, an agent
     * that lists no models, a changed protocol - all mean "no
     * list", and the picker then offers `auto` alone.
     */
    public async models(): Promise<ModelChoice[] | undefined> {

        const listed = await this.listing();

        const list = listed && modelList(listed.response);

        if (!list)
            return undefined;

        return modelChoices(list).map(choice => {

            const multiplier = listed.extensions
                .map(extension => extension.modelMultiplier?.(choice))
                .find(rate => rate !== undefined);

            const price = listed.extensions
                .map(extension => extension.modelPrice?.(choice))
                .find(text => text !== undefined);

            const efforts = listed.efforts?.[choice.value];

            return {
                id: choice.value,
                name: choice.name,
                ...(multiplier !== undefined ? { multiplier } : {}),
                ...(price ? { price } : {}),
                ...(efforts?.length ? { efforts } : {})
            };
        });
    }

    /**
     * The agent's modes, off the same throwaway session as {@link models}
     * - the session config option whose `category` is `mode` (Kiro v3).
     * Undefined when it lists none.
     */
    public async modes(): Promise<ModeList | undefined> {

        const listed = await this.listing();

        const option = modeOption(listed?.response.configOptions);

        if (!option)
            return undefined;

        // Modes that run tools without asking are never offered - see
        // `AcpExtension.modeGuard`.
        const guard = modeGuardOf(listed!.extensions);
        const hidden = new Set(guard?.hidden ?? []);
        const current = typeof option.currentValue === "string" && !hidden.has(option.currentValue)
            ? option.currentValue
            : guard?.fallback;

        return {
            ...(current !== undefined ? { current } : {}),
            modes: choicesOf(option).filter(choice => !hidden.has(choice.value)).map(choice => ({
                id: choice.value,
                name: choice.name,
                ...(choice.description ? { description: choice.description } : {})
            }))
        };
    }

    /**
     * One throwaway session's `session/new` response, shared by
     * {@link models} and {@link modes} while it is in flight, so asking
     * for both starts the agent once. Not kept after it lands: each
     * surface caches its own answer.
     */
    private listingInFlight?: Promise<AcpListing | undefined>;

    private listing(): Promise<AcpListing | undefined> {

        if (!this.listingInFlight) {

            const fetching = this.openListing();

            this.listingInFlight = fetching;

            const clear = () => { if (this.listingInFlight === fetching) this.listingInFlight = undefined; };

            fetching.then(clear, clear);
        }

        return this.listingInFlight;
    }

    private async openListing(): Promise<AcpListing | undefined> {

        const settings = await loadEngineSettings(this.deps.workspaceFolder?.());

        const declared = settings.ai.acpAgents[this.agentId];

        if (!declared)
            return undefined;

        const envs = new EnvService({ denied: settings.env.denied });
        const agent = resolveAcpAgent(this.agentId, declared, envs);
        // No run to mask for, but the raw log still must not print the agent's own env values.
        const masker = new SecretMasker();
        const env = envs.spawnEnv();

        Object.assign(env, agent.env);

        for (const value of Object.values(agent.env))
            registerRawSecret(masker, value);

        const acp = await loadSdk();

        // The home directory when no working folder is set - see the same
        // choice in CopilotProvider.models. Listing reads no tree either way.
        const cwd = this.deps.workspaceFolder?.() ?? homeDirectory();

        const child = spawnAgent(agent.command, agent.args, cwd, env);

        const stream: AcpStream = acp.ndJsonStream(
            Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
            Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);

        logRawAcp(child, this.agentId, masker);

        try {

            // No request handlers: nothing is prompted, so nothing asks
            // for permission or raises a question.
            const connection = acp.client({ name: appName() }).connect(stream);

            child.once("exit", (code, signal) => connection.close(
                new Error(`'${agent.command}' exited (code ${code ?? "null"}, signal ${signal ?? "null"}).`)));

            await connection.agent.request(INITIALIZE, { protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: {} });

            // A cold start can answer before the model list is in - see
            // `awaitConfigOptions`. Waited for, so the picker is not left
            // with Auto alone.
            const opened = await awaitConfigOptions(
                await connection.agent.buildSession(cwd).start(),
                response => modelList(response) !== undefined,
                CONFIG_OPTIONS_WAIT_MS);

            const response = opened.newSessionResponse;

            // Each model's effort levels, when the agent has an effort
            // option - see `effortsByModel`. Nothing is prompted.
            const efforts = await effortsByModel(connection.agent, opened.sessionId, response);

            opened.dispose();

            // Quietly: a listing has no log to name an unknown id in.
            return { response, extensions: extensionsFor(agent.extensions), ...(efforts ? { efforts } : {}) };

        } finally {

            child.kill();
        }
    }

    /** See createSession in acpProvider/createSession.ts. */
    public createSession(config: AgentSessionConfig): Promise<AgentSession> {
        return createSession(this, config);
    }
}
