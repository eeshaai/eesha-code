import { CopilotClient, type ResumeSessionOptions, RuntimeConnection } from "@microsoft/copilot-sdk";

import { AgentProvider, ModeList, ModelChoice, ProviderDeps, ToolChoice } from "../AgentProvider";
import { EnvService } from "../../env/envService";
import { loadEngineSettings } from "../../settings/engineSettings";
import { cliBinary, plainStartError, requireCli } from "./copilotCli";
import { resolveMcpServers, withHostServers } from "./mcpConfig";
import { copilotCharge } from "./copilotCharge";
import { COPILOT_MEMORY_TOOLS } from "./copilotCliAcpExtension";

import { homeDirectory } from "../../runner/runContext";
import { AgentSession, AgentSessionConfig, AskHook } from "../AgentSession";
import { CopilotAgentSession } from "./copilotProvider/agentSession";
import { describeOptions, sessionConfig } from "./copilotProvider/sessionConfig";
import { COPILOT_MODES } from "./copilotProvider/modes";
import { sdkOptions } from "./copilotProvider/sdkOptions";

export { copilotCharge };

export { CopilotAgentSession } from "./copilotProvider/agentSession";
export { COPILOT_MODES, exitPlanAction } from "./copilotProvider/modes";
export { copilotAccount, copilotContext, type CopilotAttribution, copilotAttributionContext } from "./copilotProvider/usage";
export { CopilotEventTranslator } from "./copilotProvider/eventTranslator";
export { describeOutcome, outcomeText } from "./copilotProvider/outcomes";
export { type SettleableSession, settleTurn } from "./copilotProvider/settleTurn";
export { sessionConfig, describeOptions } from "./copilotProvider/sessionConfig";

/**
 * GitHub Copilot, as an {@link AgentProvider}.
 * https://github.com/microsoft/copilot-sdk/tree/main/nodejs
 *
 * The only file in the engine that imports the SDK, which keeps the
 * rest testable without loading the CLI and its native modules.
 *
 * A client per session rather than one shared: a session carries the
 * working directory, and two tasks can be running in different ones at
 * the same time.
 */
export class CopilotProvider implements AgentProvider {

    constructor(private readonly deps: ProviderDeps = {}) { }

    public async createSession(config: AgentSessionConfig): Promise<AgentSession> {

        // The CLI keeps its own credential store - without a token here
        // it fails every turn even on a
        // machine visibly signed in to Copilot elsewhere. Never fatal: with no
        // token the CLI falls back to its own sign-in.
        let token: string | undefined;

        try {

            token = await this.deps.token?.();

        } catch {

            // The CLI's own sign-in is the remaining path.
        }

        // Before the client, so a malformed settings.json costs nothing
        // and no CLI child is started for it. Read fresh per session:
        // the file can change while the provider lives.
        const settings = await loadEngineSettings(this.deps.workspaceFolder?.());

        // The one authority on the environment - the machine's env is
        // never read directly here. It answers two questions below:
        // what a `${{ env.NAME }}` may read, and what the CLI child
        // inherits (`spawnEnv`).
        const envs = new EnvService({
            denied: settings.env.denied,
            taskEnv: config.env
        });

        // The environment the CLI child process gets: the machine's
        // without the denied names, task values layered on top - see
        // `spawnEnv`.
        //
        // `copilotEnv` adds what the CLI itself needs.
        const env = copilotEnv(envs);

        // Before the client, because the client's own failure for a
        // missing CLI is a spawn error naming nothing actionable.
        requireCli(env);

        const mcp = resolveMcpServers(withHostServers(settings.ai.mcpServers, this.deps.mcpServers?.("ghcp")), envs, config.mcp);

        const client = copilotClient(config.workingDirectory, env, token);

        try {

            await client.start();

        } catch (error) {

            await client.stop().catch(() => []);

            throw plainStartError(error);
        }

        try {

            // The handlers need a session to raise a question on, and
            // the session does not exist until `createSession` returns -
            // so they reach it through a variable assigned below.
            // Nothing calls it before the first turn, and there is no
            // first turn before the session exists.
            let session: CopilotAgentSession | undefined;

            const ask: AskHook = request => {

                if (!session)
                    throw new Error("The Copilot session asked a question before it was built.");

                return session.ask(request);
            };

            // Our own permission check, when the host hands one in.
            const gate = this.deps.permissions?.("ghcp", config.workingDirectory, config.chat);

            const options = sessionConfig(
                config, this.deps.directories?.(), mcp, ask, settings.debug, this.deps.resources?.(),
                (permission, raw, callId) => session?.allowedWithoutAsking(permission, raw, callId),
                gate,
                (toolName, args) => session?.takeStoppedResult(toolName, args));

            // Copilot's own memory, when the host says what it may do with it.
            const runtimeMemory = this.deps.runtimeMemory?.("ghcp");

            if (runtimeMemory)
                options.memory = { enabled: runtimeMemory !== "off" };

            // The tools the settings take away, and those that change
            // Copilot's memory when it may only read it: added to the
            // excluded list, never replacing it.
            const off = [...this.deps.toolsOff?.("ghcp") ?? [], ...(runtimeMemory === "read" ? COPILOT_MEMORY_TOOLS : [])];

            // A tool set (not a list) from elsewhere is left as it is.
            if (off.length && (options.excludedTools === undefined || Array.isArray(options.excludedTools)))
                options.excludedTools = [...new Set([...options.excludedTools ?? [], ...off])];
            else if (off.length)
                config.log?.("The tools to turn off in the settings were not applied: this session's excluded tools are a tool set, not a list.", "system");

            const grouped = sdkOptions(options);

            config.log?.(`Session options:\n${describeOptions(grouped)}`, "system");

            // Carrying an earlier conversation on, when the caller named
            // one and the CLI still has it. Checked before it is
            // attempted: `resumeSession` on an id the store has
            // forgotten throws, and a phase that fails because a
            // conversation expired is far worse than one that starts
            // cold. `getSessionMetadata` answers `undefined` for an id
            // it does not know.
            //
            // The config is the same object a new session gets, plus
            // `suppressResumeEvent`: without it the CLI announces the
            // resume as an event, which would reach the panel as a line
            // about plumbing rather than about the work.
            const resumeCheck: { resumed: boolean; reason?: string } = config.resume
                ? await knows(client, config.resume, config.log)
                : { resumed: false };

            const resumed = resumeCheck.resumed;

            const created = resumed && config.resume
                ? await client.resumeSession(config.resume, { ...grouped, suppressResumeEvent: true } as ResumeSessionOptions)
                : await client.createSession(grouped);

            session = new CopilotAgentSession(
                client,
                created,
                config.signal,
                resumed,
                resumeCheck.reason,
                settings.features.hideCopilotPremiumRequests);

            // The person's afterTool hooks, told as each call completes.
            if (gate?.afterTool)
                session.afterTool = (call, outcome) => gate.afterTool?.(call, outcome);

            // The mode picked in the compose box - see `COPILOT_MODES`.
            await session.setAgentMode(config.agentMode, config.log);

            return session;

        } catch (error) {

            // A session that never came into being has nobody to stop
            // the client child process later.
            await client.stop?.().catch(() => []);

            throw error;
        }
    }

    /**
     * The modes the compose box offers - see {@link COPILOT_MODES}. Fixed:
     * they are the CLI's own, the same for every model, so nothing is
     * started to ask.
     */
    public async modes(): Promise<ModeList | undefined> {

        return { current: "interactive", modes: COPILOT_MODES.map(mode => ({ ...mode })) };
    }

    /**
     * The CLI's own model catalogue, as the signed-in account sees it.
     *
     * A client is started and stopped for the call, which is why this
     * is only ever reached from a surface offering a choice - never
     * from a run. Everything about it fails quietly: no token, no CLI,
     * no network, a vendor that changed the RPC - all mean "no
     * suggestions", and a missing suggestion is not worth a broken
     * completion list.
     *
     * Not cached here: what is on offer changes with the account's plan,
     * and this is called when somebody opens a completion list rather
     * than in a loop, so a stale answer would cost more than the call.
     */
    public async models(): Promise<ModelChoice[] | undefined> {

        let token: string | undefined;

        try {

            token = await this.deps.token?.();

        } catch {

            // The CLI's own sign-in is the remaining path, as in createSession.
        }

        let client: CopilotClient | undefined;

        try {

            client = await this.listingClient(token);

            await client.start();

            return (await client.listModels()).map(model => ({
                id: model.id,
                name: model.name,

                // Present only when the model supports effort at all,
                // which is the distinction a surface needs - so it is
                // carried through as the vendor states it rather than
                // defaulted to the full list.
                reasoningEfforts: model.supportedReasoningEfforts,
                multiplier: model.billing?.multiplier,
                ...(model.policy?.state === "disabled" ? { disabled: true } : {})
            }));

        } catch {

            return undefined;

        } finally {

            await client?.stop().catch(() => []);
        }
    }

    /**
     * The CLI's built-in tools, for a tool picker. Same shape and same
     * quiet failure as {@link models}: a client started and stopped for
     * the call, and no list when anything goes wrong. The RPC is marked
     * experimental by the vendor, which is one more reason to fail
     * quietly.
     */
    public async tools(): Promise<ToolChoice[] | undefined> {

        let token: string | undefined;

        try {

            token = await this.deps.token?.();

        } catch {

            // The CLI's own sign-in is the remaining path.
        }

        let client: CopilotClient | undefined;

        try {

            client = await this.listingClient(token);

            await client.start();

            const listed = await client.rpc.tools.list({});

            return listed.tools
                .filter(tool => typeof tool.name === "string" && tool.name)
                .map(tool => ({ id: tool.name, ...(tool.description ? { description: tool.description } : {}) }));

        } catch {

            return undefined;

        } finally {

            await client?.stop().catch(() => []);
        }
    }

    /** The client {@link models} and {@link tools} ask - the same CLI and environment a session gets. */
    private async listingClient(token: string | undefined): Promise<CopilotClient> {

        const settings = await loadEngineSettings(this.deps.workspaceFolder?.());

        const env = copilotEnv(new EnvService({ denied: settings.env.denied }));

        requireCli(env);

        // The home directory when no working folder is set, not
        // `process.cwd()`: that can be the app's own install directory,
        // which is nobody's project. Listing does not read the tree -
        // this only has to be a real directory the CLI can start in.
        return copilotClient(this.deps.workspaceFolder?.() ?? homeDirectory(), env, token);
    }
}

/**
 * The environment the CLI starts with, plus two names of our own:
 *
 * 1. COPILOT_CLI_PATH must point at the platform package's native
 *    program. Otherwise the CLI resolves to `index.js` and is started
 *    with `process.execPath`, and the CLI's argument parser can misread
 *    argv when that is an Electron program, even with
 *    ELECTRON_RUN_AS_NODE set.
 * 2. ELECTRON_RUN_AS_NODE for the `index.js` path - without it an
 *    Electron executable starts as a browser and exits 0 having run
 *    nothing. Harmless under plain Node.
 */
function copilotEnv(envs: EnvService): Record<string, string> {

    const env = envs.spawnEnv();

    const binary = env.COPILOT_CLI_PATH ?? cliBinary(env);

    return { ...env, ...(binary ? { COPILOT_CLI_PATH: binary } : {}), ELECTRON_RUN_AS_NODE: "1" };
}

/**
 * A client that starts the CLI as its own process. Said outright because
 * SDK 2 otherwise loads Copilot inside this server's process, where a
 * crash in Copilot would end Eesha Code too.
 */
function copilotClient(workingDirectory: string, env: Record<string, string>, token: string | undefined): CopilotClient {

    return new CopilotClient({

        // Copilot's normal coding tools. SDK 2 has no default here.
        mode: "coding-agent",

        runtime: RuntimeConnection.forSpawnedStdio({ path: env.COPILOT_CLI_PATH, env, workingDirectory }),
        github: { token, useLoggedInUser: !token }
    });
}

/**
 * Whether the CLI still holds the conversation a caller named.
 *
 * Asked rather than assumed, because `resumeSession` throws on an
 * id it does not know and that would fail the phase behind it.
 *
 * A lookup that throws is not the same fact as one that answers "no
 * such conversation": the CLI may still have it, this call just
 * failed to say so. Retried a couple of times before giving up, and
 * the reason travels back either way, because `ai@1` fails the run
 * on a missed resume rather than starting cold - "gone" and "could
 * not check" are different refusals.
 */
export async function knows(
    client: CopilotClient,
    id: string,
    log: AgentSessionConfig["log"]
): Promise<{ resumed: true } | { resumed: false; reason: string }> {

    for (let attempt = 0; attempt <= KNOWS_RETRIES; attempt++) {

        try {

            if (await client.getSessionMetadata(id))
                return { resumed: true };

            const reason = `the CLI no longer has session ${id}`;

            log?.(`${reason}, so this starts a new conversation rather than carrying that one on.`, "system");

            return { resumed: false, reason };

        } catch (error) {

            const detail = error instanceof Error ? error.message : String(error);

            if (attempt < KNOWS_RETRIES) {

                log?.(`Could not look up session ${id}: ${detail}. Trying again.`, "system");

                await new Promise(resolve => setTimeout(resolve, KNOWS_RETRY_DELAY_MS));

                continue;
            }

            const reason = `the lookup for session ${id} failed: ${detail}`;

            log?.(`${reason}. Starting a new conversation.`, "system");

            return { resumed: false, reason };
        }
    }

    // Unreachable - the loop always returns.
    return { resumed: false, reason: "the lookup did not complete" };
}

/** Extra attempts `knows` gets when its lookup throws, before giving up. */
const KNOWS_RETRIES = 2;

/** The pause between those attempts - short, because this blocks starting the turn at all. */
const KNOWS_RETRY_DELAY_MS = 500;
