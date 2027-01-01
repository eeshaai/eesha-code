import { agentRuntime, AgentSessions, coreProviders } from "../core/agent";
import type { PermissionGate } from "../core/agent/permissions";
import { EnvService } from "../core/env/envService";
import { logger } from "../core/logging/logger";
import { PluginHost } from "../core/plugins/PluginHost";
import { buildRegistry } from "../plugins";
import { runSession } from "../sdd/phase/runPhase";

/*
 * One hidden session for a short job beside the chat: the git panel's
 * commit message (gitMessage.ts) and a failed command block's check
 * (commandCheck.ts). It never touches a chat: its own session list, its
 * own permission check, nothing written to a chat's history, no MCP
 * server and none of Claude's own connectors. The runtime's record of it
 * is deleted once it answered. Nobody is watching it, so its check must
 * never answer "ask".
 */

export interface HiddenJob {

    /** The runtime and model, as `ai@1` takes them. */
    ai: { uses: string; args: Record<string, unknown> };

    /** The folders it works in. The first is where it starts. */
    folders: string[];

    /** What it may do. */
    gate: PermissionGate;

    prompt: string;

    /** The session's name inside the run - `commit-message`. */
    session: string;

    /** Its name in the runtime's own list, while it lives. */
    title: string;

    /** The run's id starts with this - `eesha:git`. */
    kind: string;

    /** dist/pluginWorker.js. */
    workerPath: string;

    /** Given the session's stop, for the person's Stop. */
    onStop(stop: () => void): void;

    /** The person stopped it. */
    stopped(): boolean;
}

/** How the session ended: the last thing the main agent said, and the runtime's reason when it failed. */
export interface HiddenAnswer {

    success: boolean;

    /** The main agent's last message. Empty when it said nothing. */
    text: string;

    /** The last line the runtime wrote to stderr, when there was one. */
    problem?: string;
}

/** Runs the hidden session to its end. */
export async function runHidden(job: HiddenJob): Promise<HiddenAnswer> {

    const { registry, failures } = buildRegistry(
        job.workerPath,
        [],
        agentRuntime(
            coreProviders({
                workspaceFolder: () => undefined,
                directories: () => job.folders,
                permissions: () => job.gate
            }),

            // Its own list: never held, never seen by a chat.
            new AgentSessions()),
        { workspaceFolder: () => undefined });

    for (const failure of failures)
        logger.warning(`Eesha Code: plugin at ${failure.sourcePath} did not load: ${failure.message}`);

    const messages: string[] = [];

    let problem: string | undefined;

    const outcome = await runSession(
        {
            session: job.session,
            prompt: job.prompt,
            attachments: [],
            title: job.title,
            ai: {
                uses: job.ai.uses,
                args: {
                    ...job.ai.args,

                    // Deleted once it answered.
                    cleanup: true,

                    // No MCP server is started for it, and none of Claude's
                    // own connectors.
                    mcp: { servers: [] },
                    claudeAiConnectors: false
                }
            },
            verbatim: true
        },
        {
            specId: job.kind,
            workspace: job.folders[0],
            runId: `${job.kind}:${Date.now()}`,
            processEnv: EnvService.machine(),
            onOutput: (line, stream, meta) => {

                if (meta?.kind === "message" && !meta.agent)
                    messages.push(line);
                else if (stream === "stderr" && !meta?.kind && line.trim())
                    problem = line.trim();
            },
            registerKill: kill => job.onStop(() => { void kill(); }),
            isCancelled: () => job.stopped()
        },
        new PluginHost(registry));

    return { success: outcome.success, text: messages.at(-1) ?? "", ...(problem ? { problem } : {}) };
}
