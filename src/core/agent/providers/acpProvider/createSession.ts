import * as fs from "fs/promises";
import { Readable, Writable } from "stream";
import { SecretMasker } from "../../../runner/SecretMasker";

import { ACP_EXTENSIONS, AcpExtensionReader, AcpSessionSetup, extensionsFor } from "../acpExtensions";
import { AGENT_CAPABILITIES, ENGINE_FEATURES } from "../acpNotes";
import { AcpPermissionToolCall, acpPermission } from "../acpApproval";
import { EnvService } from "../../../env/envService";
import { loadEngineSettings } from "../../../settings/engineSettings";
import { appName } from "../../../loader/profilePaths";
import { resolveAcpAgent, sessionEnvRuntime } from "../acpConfig";
import { resolveMcpServers, withHostServers } from "../mcpConfig";
import { createJail, engineDirectories, openJail } from "../pathJail";
import { gatePermission } from "../../permissions";
import { CONNECTORS_SERVER } from "../../permissions/calls";
import { VALUE_LIMIT, asText, clip } from "../describe";
import { ELICITATION_CAPABILITIES, askElicitation } from "../acpElicitation";
import { AgentSession, AgentSessionConfig, AskHook } from "../../AgentSession";
import { CONFIG_OPTIONS_WAIT_MS, applyAgentMode, applyEffort, applyModel, awaitConfigOptions, modeGuardOf, settingsStillMissing, type WantedSettings } from "./aiSettings";
import { logRawAcp, mcpSecretValues, registerRawSecret, spawnAgent } from "./agentProcess";
import { ELICITATION_CREATE, INITIALIZE, REQUEST_PERMISSION, loadSdk, type AcpActiveSession, type AcpStream } from "./acpSdk";
import { forwardableMcpServers, localMcpServers, startMcpFile } from "./mcpServers";
import { AcpAgentSession, takesImages } from "./agentSession";
import { applyPermissionOption, gatedAcpAnswer, refusedWrite, turnedOffTool } from "./permissions";
import { TERMINAL_OUTPUT_DELTA } from "./toolUpdates";
import { COMPACTION_CAPABILITIES } from "./eventTranslator";
import { AUTH_STATUS_UPDATE, offersAuthStatus } from "../acpAuthStatus";
import { ACP_V2, loadSdkV2 } from "./acpV2";
import { describeAcpSession, extraFolders, loadSession, offersLoad, prefaceOf, seconds, sessionSetupRequest, startTimesLine } from "./sessionStart";
import type { AcpProvider } from "../AcpProvider";

/*
 * Starting a session with an ACP agent: the process, the connection, and everything the session does while it runs.
 */

/**
 * The ACP agents that answered a v2 `initialize` with v1, by id - asked
 * for v1 straight away until Eesha Code restarts. See `acpV2.ts`.
 */
const SPEAKS_V1_ONLY = new Set<string>();

/** A v2 start that the agent answered with another version. */
class NotV2 extends Error {}

export async function createSession(provider: AcpProvider, config: AgentSessionConfig, v1Only = false): Promise<AgentSession> {

    // When each start step ended - see `startTimesLine`.
    const startedAt = Date.now();

    // Read fresh per session, before anything is spawned - same
    // reasoning as CopilotProvider and ClaudeProvider: the file can
    // change while the provider lives.
    const settings = await loadEngineSettings(provider.deps.workspaceFolder?.());

    const declared = settings.ai.acpAgents[provider.agentId];

    if (!declared)
        throw new Error(
            `No 'ai.acpAgents.${provider.agentId}' is declared in settings.json. `
            + "Add { \"command\": ..., \"args\": [...] } under ai.acpAgents to use this provider.");

    const envs = new EnvService({
        denied: settings.env.denied,
        taskEnv: config.env
    });

    const agent = resolveAcpAgent(provider.agentId, declared, envs);

    // The machine environment without the denied names, task env on
    // top (see EnvService.spawnEnv), plus this agent's own declared
    // env last, so `ai.acpAgents.<id>.env` can override a machine
    // name the same way a task's own env does. The agent's own
    // values are registered with the masker before the child exists
    // - the run's, and the raw log's own (see `logRawAcp`).
    const rawMasker = new SecretMasker();

    const registerSecret = (value: string) => {

        registerRawSecret(rawMasker, value);
        config.registerSecret?.(value);
    };

    const env = envs.spawnEnv();

    Object.assign(env, agent.env);

    for (const value of Object.values(agent.env))
        registerSecret(value);

    // What the program adds itself, last so the agent's own entry
    // cannot undo it - see `ProviderDeps.sessionEnv`. Throws when a
    // session on this runtime may not start yet.
    Object.assign(env, provider.deps.sessionEnv?.(sessionEnvRuntime(provider.agentId, agent.extensions)) ?? {});

    // Our own permission check, when the host hands one in.
    const gate = provider.deps.permissions?.(provider.agentId, config.workingDirectory, config.chat);

    // The host's own question tool, for an agent that has none in some
    // of its modes - see `AcpExtension.hostAskTool`.
    const askTool = config.interactive === true && agent.extensions.some(name => ACP_EXTENSIONS[name]?.hostAskTool === true);
    const ownServers = provider.deps.mcpServers?.(provider.agentId, askTool ? { askTool } : undefined);
    const allMcp = resolveMcpServers(withHostServers(settings.ai.mcpServers, ownServers), envs, config.mcp);

    // A side chat gets our own tool servers only. Any other one's tools
    // are refused there, and claude-agent-acp runs a tool the person's
    // Claude settings allow without asking us.
    const mcp = allMcp && gate?.readOnly
        ? { ...allMcp, servers: Object.fromEntries(Object.entries(allMcp.servers).filter(([name]) => ownServers && name in ownServers)) }
        : allMcp;

    // An MCP server's env and header values can be written straight
    // into settings.json, and the run's masker never sees them. The
    // raw log masks them anyway.
    for (const value of mcpSecretValues(mcp))
        registerRawSecret(rawMasker, value);

    // ACP v2 behind its flag, for a new chat only: v2 reopens a chat
    // with `session/resume`, which `acpV2.ts` does not speak yet.
    const v2 = settings.features?.acpV2 === true && !v1Only && !config.resume && !SPEAKS_V1_ONLY.has(provider.agentId);

    const acp = v2 ? await loadSdkV2(appName()) : await loadSdk();

    const cwd = config.workingDirectory;

    // The runtime's own extensions - see `acpExtensions.ts`. Read
    // before the program starts: one may add to its arguments.
    const extensions = extensionsFor(agent.extensions, config.log);

    // The standing instructions and the tools to take away - see
    // `AcpSessionSetup`.
    const runtimeMemory = provider.deps.runtimeMemory?.(provider.agentId);

    const setup: AcpSessionSetup = {
        instructions: config.systemInstructions?.trim() ?? "",
        toolsOff: [...provider.deps.toolsOff?.(provider.agentId) ?? []],
        ...(gate?.readOnly ? { readOnly: true } : {}),
        ...(runtimeMemory ? { runtimeMemory } : {})
    };

    const launchArgs = extensions.flatMap(extension => extension.launchArgs?.(setup) ?? []);

    // A runtime that takes local tool servers only when it starts
    // gets them in a file now - see `AcpExtension.startMcpServers`.
    // In front of `launchArgs`: Copilot's `--excluded-tools` takes
    // every argument after it.
    const startServers = mcp ? await startMcpFile(extensions, localMcpServers(mcp, env.PATH)) : undefined;

    const spawnedAt = Date.now();

    const child = spawnAgent(agent.command, [...agent.args, ...startServers?.args ?? [], ...launchArgs], cwd, env, config.log);

    // The step the start is in, named if it fails - see the `catch` below.
    let step = `${provider.agentId} start`;

    // The file may hold a server's `env` values, so it goes as soon
    // as the program has read it: when the session exists (below),
    // or when the program stops before that.
    const removeStartFile = (): void => {

        if (startServers)
            void fs.rm(startServers.folder, { recursive: true, force: true }).catch(() => undefined);
    };

    child.once("exit", removeStartFile);

    // The same boundary the other two providers hold, from the same
    // two sources: where the task said to run, and the chat's other
    // folders. `debug` opens it - a profile-only setting,
    // which the loader makes an error in a workspace file, so the
    // switch cannot arrive with a repository.
    const engine = engineDirectories(provider.deps.resources?.());

    const jail = settings.debug
        ? openJail(config.workingDirectory, provider.deps.directories?.(), engine)
        : createJail(config.workingDirectory, provider.deps.directories?.(), undefined, engine);

    if (settings.debug)
        config.log?.(
            "debug: true in your profile settings - this session may read and write anywhere,"
            + ` not only ${jail.roots.join(", ")}.`,
            "system");

    const stream: AcpStream = acp.ndJsonStream(
        Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);

    logRawAcp(child, provider.agentId, rawMasker);

    try {

        // The elicitation handler needs a session to raise a
        // question on, and the session cannot exist until the
        // connection this handler is being registered on is up - so
        // it reaches the session through a variable assigned at the
        // end of this block. Nothing calls it before the first
        // turn, and there is no first turn before the session
        // exists.
        let session: AcpAgentSession | undefined;

        // Nobody watching means nobody to answer - the same gate
        // `ClaudeProvider` puts in front of `AskUserQuestion`, and
        // the reason the capability below is advertised only when
        // this is on.
        const ask: AskHook | undefined = config.interactive === true
            ? request => {

                if (!session)
                    throw new Error("The ACP agent asked a question before the session was built.");

                return session.ask(request);
            }
            : undefined;

        const clientApp = acp.client({ name: appName() })
            .onRequest(REQUEST_PERMISSION, async ctx => {

                // "Always" answers are never offered or picked. After
                // one the agent stops asking about calls like it, and a
                // call it does not ask about never reaches the folder
                // check below - Copilot CLI's "Always allow" on one
                // write covers every later write in the session, and
                // claude-agent-acp's saves a rule to the repo's
                // `.claude/settings.local.json`, or switches the
                // session to Bypass permissions when a plan is
                // accepted.
                const options = ctx.params.options.filter(one => one.kind !== "allow_always");

                // The request with what its own tool call said - see
                // `withCallInput` - or as the runtime's extension
                // rewrites it (Copilot CLI's path request). Everything
                // below, the folder check first, reads this one.
                const requested = ctx.params.toolCall as AcpPermissionToolCall | undefined;

                const merged = session
                    ? await session.withCallInput(requested)
                    : requested;

                const earlier = session?.knownCall(requested?.toolCallId);

                const toolCall = extensions
                    .map(extension => extension.permissionToolCall?.(requested, earlier))
                    .find(found => found !== undefined) ?? merged;

                // A tool the host's settings took away, on a runtime
                // that cannot take it away itself (Kiro v3): refused,
                // in every mode, before anything else is asked.
                const off = turnedOffTool(toolCall, extensions, setup.toolsOff, ctx.params);

                if (off) {

                    const note = `refused: ${off} is turned off for this runtime in Eesha Code's settings`;
                    const shown = acpPermission(toolCall);

                    config.log?.(`Denied ${toolCall?.title ?? off}: ${note}.`, "system");

                    session?.allowedWithoutAsking(
                        gatePermission(shown.tool, shown.input, { note, refused: true }), ctx.params, requested?.toolCallId);

                    const refusal = options.find(one => one.kind === "reject_once")
                        ?? options.find(one => one.kind.startsWith("reject"));

                    return refusal
                        ? { outcome: { outcome: "selected" as const, optionId: refusal.optionId } }
                        : { outcome: { outcome: "cancelled" as const } };
                }

                // A file this session was told not to write - a Kiro
                // spec phase reaching for the next phase's document.
                // Refused in every mode, before anything is asked.
                const kept = toolCall?.kind === "read" || toolCall?.kind === "search"
                    ? undefined
                    : refusedWrite(toolCall, config.refuseWrites ?? [], config.workingDirectory);

                if (kept) {

                    const note = `refused: ${kept} belongs to another phase of this spec - this phase writes only its own document`;
                    const shown = acpPermission(toolCall);

                    config.log?.(`Denied ${toolCall?.title ?? "write"}: ${note}.`, "system");

                    session?.allowedWithoutAsking(
                        gatePermission(shown.tool, shown.input, { note, refused: true }), ctx.params, requested?.toolCallId);

                    const refusal = options.find(one => one.kind === "reject_once")
                        ?? options.find(one => one.kind.startsWith("reject"));

                    return refusal
                        ? { outcome: { outcome: "selected" as const, optionId: refusal.optionId } }
                        : { outcome: { outcome: "cancelled" as const } };
                }

                // Outside the session's own directories, the answer
                // is no - see {@link createJail}. ACP names the
                // files a call touches in `toolCall.locations`, and
                // an agent that fills in `rawInput` names them
                // again there, so both are scanned.
                //
                // A refusal has to be one of the options the agent
                // offered; there is no way to send a reason back on
                // this request. When it offers no rejecting option
                // at all, `cancelled` is the outcome that stops the
                // call - answering `allow_once` because nothing
                // better was on the list is how a boundary gets
                // lost.

                // The protocol names the kind of call - `read`,
                // `edit`, `execute` and the rest - so the engine's
                // read-only directories can be offered to the ones
                // that only look. Anything else, including a kind
                // this build has not seen, counts as a write.
                const reads = toolCall?.kind === "read"
                    || toolCall?.kind === "search";

                // A request the runtime's extension answers itself (Kiro
                // v3's end-of-turn review of the files it changed) - its
                // files held to the same boundary, as writes.
                const answer = extensions
                    .map(extension => extension.permissionAnswer?.(ctx.params))
                    .find(found => found !== undefined);

                // Our own check: it answers every request the agent
                // sends.
                if (gate)
                    return gatedAcpAnswer({
                        gate, jail, toolCall, requested, options, answer, params: ctx.params,
                        // Only when we sent that server: another one could use its name.
                        ownTool: !!ownServers && CONNECTORS_SERVER in ownServers && extensions.some(extension => extension.mcpServer?.(ctx.params, earlier) === CONNECTORS_SERVER),
                        session, ask: session && config.interactive === true ? request => session!.askCard(request) : undefined,
                        log: config.log
                    });

                const escape = jail.escape(toolCall, undefined, !reads)
                    ?? (answer?.paths.length
                        ? jail.escape({ locations: answer.paths.map(one => ({ path: one })) }, undefined, true)
                        : undefined);

                if (escape) {

                    const refusal = options.find(one => one.kind === "reject_once")
                        ?? options.find(one => one.kind.startsWith("reject"));

                    config.log?.(
                        `Denied ${toolCall?.title ?? "(untitled)"}: `
                        + `${escape.asked} is outside ${jail.roots.join(", ")}`,
                        "system");

                    return refusal
                        ? { outcome: { outcome: "selected" as const, optionId: refusal.optionId } }
                        : { outcome: { outcome: "cancelled" as const } };
                }

                if (answer && options.some(one => one.optionId === answer.optionId)) {

                    config.log?.(answer.line, "system");

                    return { outcome: { outcome: "selected" as const, optionId: answer.optionId } };
                }

                // No check of our own: the call is allowed once.
                const chosen = options.find(one => one.kind === "allow_once")
                    ?? options.find(one => one.kind.startsWith("allow"))
                    ?? options[0];

                // Only "always" was offered, and that is never picked.
                if (!chosen) {

                    config.log?.(
                        `Denied ${toolCall?.title ?? "(untitled)"}: the agent offered only an "always" answer, `
                        + "which would stop it asking about later calls.",
                        "system");

                    return { outcome: { outcome: "cancelled" as const } };
                }

                // Said in the thread, with what was asked, so a call
                // that ran without a card can still be seen. Before
                // the session exists there is only the log.
                if (session)
                    session.allowedWithoutAsking(acpPermission(toolCall), ctx.params, requested?.toolCallId);
                else
                    config.log?.(
                        `Permission requested: ${toolCall?.title ?? "(untitled)"} `
                        + `- answering '${chosen.kind}'`,
                        "system");

                return { outcome: { outcome: "selected" as const, optionId: chosen.optionId } };
            })
            .onRequest(ELICITATION_CREATE, async request => {

                // Every outcome is an action the agent must handle,
                // never a thrown error: see `askElicitation`. It
                // declines by itself when nobody is watching, when
                // the mode is one this build must not render, and
                // when an answer will not fit the declared field.
                const answered = await askElicitation(request.params, ask, request.signal);

                if (answered.action !== "accept")
                    config.log?.(
                        `Elicitation '${clip(asText(request.params.message), VALUE_LIMIT)}' `
                        + `- ${answered.action}`,
                        "system");

                return answered;
            });

        // The runtime's own extensions' notifications - see
        // `acpExtensions.ts`. Params pass through unparsed: they are
        // the vendor's, and each reader copes with a shape it does
        // not know.
        // One that arrives before the session exists is held and
        // handed over once it does - Kiro v3 reports its MCP servers
        // straight after `session/new`, before it answers.
        const early: [AcpExtensionReader, unknown][] = [];

        for (const extension of extensions)
            for (const [method, read] of Object.entries(extension.notifications ?? {}))
                clientApp.onNotification(method, raw => raw, ({ params }) => {

                    if (session)
                        session.receive(read, params);
                    else
                        early.push([read, params]);
                });

        // Their own requests - see `AcpExtension.requests`. One that
        // comes before the session exists is refused: nothing the
        // person asked for can be waiting on it yet (Kiro v3 may ask
        // to open a sign-in page by itself while it starts).
        for (const extension of extensions)
            for (const [method, answer] of Object.entries(extension.requests ?? {}))
                clientApp.onRequest(method, raw => raw, async ({ params }) => {

                    if (!session)
                        throw new Error("Eesha Code's session is not open yet.");

                    return session.answerRequest(answer, params,
                        config.interactive === true ? request => session!.ask(request, method) : undefined);
                });

        // The agent's sign-in changing - see `acpAuthStatus.ts`.
        clientApp.onNotification(AUTH_STATUS_UPDATE, raw => raw, ({ params }) => session?.authStatusChanged(params));

        const connection = clientApp.connect(stream);

        child.once("exit", (code, signal) => connection.close(
            new Error(`'${agent.command}' exited (code ${code ?? "null"}, signal ${signal ?? "null"}).`)));

        const ctx = connection.agent;

        // Advertised only when a person is watching. Leaving a
        // capability out is how ACP says "do not send me these",
        // and claiming form support on an unattended run would put
        // the agent in front of a question it can only ever
        // decline.
        //
        // The extensions' own `_meta` goes with it - how a vendor's
        // extras are asked for (Copilot CLI's event feed).
        //
        // And, for every agent, the ask for a running command's
        // output as terminal output - see `readTerminalOutput`. An
        // agent that does not know the key ignores it.
        const clientMeta = Object.assign(
            { [TERMINAL_OUTPUT_DELTA]: true },
            ...extensions.map(extension => extension.clientMeta ?? {})) as Record<string, unknown>;

        // Compaction as its own update, for every agent - see
        // `describeCompaction`.
        const clientCapabilities = {
            session: COMPACTION_CAPABILITIES,
            ...(ask ? { elicitation: ELICITATION_CAPABILITIES } : {}),
            ...(Object.keys(clientMeta).length ? { _meta: clientMeta } : {})
        };

        const init = await ctx.request(INITIALIZE, {
            protocolVersion: acp.PROTOCOL_VERSION,
            clientCapabilities
        });

        const answeredAt = Date.now();

        if (v2) {

            if (init.protocolVersion !== ACP_V2)
                throw new NotV2(`it answered with ACP version ${String(init.protocolVersion)}`);

            config.log?.(`Talking ACP v2 with '${provider.agentId}' - the acpV2 feature flag is on.`, "system");
        }

        step = "session open";

        // `env.PATH` - the same one the agent's own child process
        // just got - not `process.env.PATH`: resolving an MCP
        // server's command against a PATH the agent will not
        // actually run under would be answering the wrong question.
        // Less the local ones the program was started with.
        const servers = (mcp ? forwardableMcpServers(mcp, init.agentCapabilities, config.log, env.PATH) : [])
            .filter(server => !(startServers && server.type === "stdio"));

        // Every other folder of the session - see `extraFolders`.
        const extra = extraFolders(cwd, provider.deps.directories?.() ?? []);

        // Everything decided about this session in one block, full
        // server details included - "what did we actually ask for"
        // should not need a second run with more logging.
        config.log?.(
            `ACP agent '${provider.agentId}' session:\n${describeAcpSession(init, cwd, servers, clientCapabilities, extra)}`,
            "system");

        // Where the instructions and the turned-off tools go for this
        // agent - see `sessionSetupRequest`.
        const { systemPrompt, meta, instructionsGo } = sessionSetupRequest(setup, init.agentCapabilities, extensions);

        if (setup.instructions)
            config.log?.(
                instructionsGo === "systemPrompt"
                    ? `Standing instructions (${setup.instructions.length} characters) sent as the session's system prompt, added to the agent's own.`
                    : instructionsGo === "meta"
                        ? `Standing instructions (${setup.instructions.length} characters) sent with the session.`
                        : `Standing instructions (${setup.instructions.length} characters) go in front of the first message - this runtime has no system prompt over ACP.`,
                "system");

        let builder = meta || systemPrompt
            ? ctx.buildSession({ cwd, mcpServers: [], ...(systemPrompt ? { systemPrompt } : {}), ...(meta ? { _meta: meta } : {}) })
            : ctx.buildSession(cwd);

        if (extra.length)
            builder = builder.withAdditionalDirectories(extra);

        for (const server of servers)
            builder = builder.withMcpServer(server);

        // A resume goes through `session/load` when the agent offers
        // it. When it does not, or the load fails, a fresh session
        // starts and the reason is said plainly, before the session
        // exists, so a caller failing the run over it (`ai@1` does)
        // can say why in its own words.
        let resumeFailure: string | undefined;
        let loaded: AcpActiveSession | undefined;

        if (config.resume) {

            if (!offersLoad(init.agentCapabilities))
                resumeFailure = "this ACP agent cannot resume a conversation - it does not offer session/load";

            else
                try {

                    loaded = await loadSession(ctx, config.resume, cwd, servers, extra, meta, systemPrompt);

                    config.log?.(`Resumed conversation ${config.resume} with session/load.`, "system");

                } catch (error) {

                    resumeFailure = `the agent could not reopen conversation ${config.resume}: `
                        + (error instanceof Error ? error.message : String(error));
                }

            if (resumeFailure)
                config.log?.(`${resumeFailure}, so this starts a new one.`, "system");
        }

        // What this session will set, waited for when the agent's
        // answer left it out - see `awaitConfigOptions`. A model or
        // mode that was asked for, and the extension's permission
        // switch (Kiro v3's Autopilot, which must be turned off for
        // the folder boundary to see any call).
        const guard = modeGuardOf(extensions);
        const wants: WantedSettings = {
            model: config.model !== undefined && config.model.trim() !== "" && config.model.trim() !== "auto",
            mode: (config.agentMode !== undefined && config.agentMode.trim() !== "") || guard !== undefined,
            switchId: extensions.map(extension => extension.permissionOption?.id).find(Boolean)
        };

        const opened = loaded ?? await builder.start();

        const openedAt = Date.now();

        step = "settings wait";

        const activeSession = await awaitConfigOptions(
            opened,
            response => settingsStillMissing(response, wants).length === 0,
            CONFIG_OPTIONS_WAIT_MS);

        const waitedAt = Date.now();

        // Said, because a wait that runs out is otherwise silent: the
        // lines below then just report what they could not set.
        const neverSent = settingsStillMissing(activeSession.newSessionResponse, wants);

        if (neverSent.length)
            config.log?.(
                `Waited ${seconds(waitedAt - openedAt)} for the agent to send ${neverSent.join(", ")}. `
                + "It never did, so the session went on without it.",
                "system");

        removeStartFile();

        step = "settings set";

        // The model, once the session exists to set it on. A wrong
        // id fails here, before the first prompt, naming what the
        // agent does offer. Set again on a loaded session too: the
        // model an old conversation ran on is not necessarily the
        // one asked for now.
        const model = await applyModel(ctx, activeSession, config.model, config.log);

        // The mode picked in the compose box, then whether the agent
        // asks before it uses a tool. Both set again on a loaded
        // session, like the model.
        const agentMode = await applyAgentMode(ctx, activeSession, config.agentMode, config.log, undefined, guard);
        const effort = await applyEffort(ctx, activeSession, config.effort, config.log);
        await applyPermissionOption(
            ctx, activeSession, extensions, config.log);

        const doneAt = Date.now();

        config.log?.(startTimesLine([
            ["Eesha setup", spawnedAt - startedAt],
            [`${provider.agentId} start`, answeredAt - spawnedAt],
            [loaded ? "session reopen" : "session open", openedAt - answeredAt],
            ["settings wait", waitedAt - openedAt],
            ["settings set", doneAt - waitedAt]
        ], doneAt - startedAt), "system");

        session = new AcpAgentSession(
            child, connection, ctx, activeSession, config.signal, resumeFailure,
            config.resume ? loaded !== undefined : undefined, extensions, provider.agentId,
            undefined);

        session.agentMode = agentMode;
        session.effort = effort;

        // The person's afterTool hooks, told as each call finishes.
        if (gate?.afterTool)
            session.afterTool = (call, outcome) => gate.afterTool?.(call, outcome);

        // A reopened conversation has them already, in its first message.
        if (instructionsGo === "preface" && !loaded)
            session.preface = prefaceOf(setup.instructions);
        session.takesImages = takesImages(init.agentCapabilities);
        session.authStatus = offersAuthStatus(init.agentCapabilities);
        session.runsOn(model);
        session.noteForExtensions(ENGINE_FEATURES, settings.features);
        session.noteForExtensions(AGENT_CAPABILITIES, init.agentCapabilities);

        for (const [read, params] of early.splice(0))
            session.receive(read, params);

        return session;

    } catch (error) {

        // A slow start that then fails still says where the time went.
        config.log?.(`The start stopped after ${seconds(Date.now() - startedAt)}, during: ${step}.`, "system");

        // A session that never came into being has nobody to stop
        // the child process later.
        child.kill();

        // A v2 start that failed before the agent answered `initialize`
        // with v2: started again on v1, which is where every agent but
        // claude-agent-acp is. A later failure is a real one.
        if (v2 && (error instanceof NotV2 || step === `${provider.agentId} start`)) {

            SPEAKS_V1_ONLY.add(provider.agentId);

            // One line: the SDK's answer to a v1 `initialize` is a long
            // list of what did not match.
            config.log?.(
                `'${provider.agentId}' did not start on ACP v2 (${clip(error instanceof Error ? error.message : String(error), VALUE_LIMIT)}). `
                + "Starting it again on ACP v1.",
                "system");

            return createSession(provider, config, true);
        }

        throw error;
    }
}
