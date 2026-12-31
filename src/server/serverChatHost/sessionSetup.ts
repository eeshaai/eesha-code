import * as fs from "fs";
import * as os from "os";

import { agentRuntime, AgentSessions, coreProviders } from "../../core/agent";
import { type PermissionGate } from "../../core/agent/permissions";
import { toolHooks } from "../../core/hooks/hooks";
import { logger } from "../../core/logging/logger";
import { PluginHost } from "../../core/plugins/PluginHost";
import { buildRegistry } from "../../plugins";
import type { FileMatch, PathMatch } from "../../shared/composeFiles";
import { CONNECTORS_SERVER_NAME, connectorsServer } from "../connectors/mcpBridge";
import { SPEC_PATH } from "../../shared/specPaths";
import { readServerSettings } from "../settings";
import { searchFolders } from "../folders";
import { type WorkspaceLink } from "../protocol";
import { shellEnv } from "../shellEnv";
import { workspaceByKey } from "../workspaces";
import type { ServerChatHost } from "../ServerChatHost";

/*
 * What a session of this chat gets: plugins, its folders, tool hooks, MCP servers, skills, and `>` paths in messages.
 */

export function plugins(chatHost: ServerChatHost): PluginHost {

    if (chatHost.pluginHost)
        return chatHost.pluginHost;

    // The registry, with no folder open: the bundled
    // plugins, user plugins from ~/.eesha/plugins only. Folders
    // are read when a session starts, so a session opened after a
    // folder change gets the new ones.
    const { registry, failures } = buildRegistry(
        chatHost.server.workerPath,
        [],
        agentRuntime(
            coreProviders({
                workspaceFolder: () => undefined,

                // The connector tools, when a connector is connected:
                // our own MCP server, reached through `eesha mcp`,
                // which passes each call to this server with the
                // session's id. Read when a session starts.
                mcpServers: (_provider, options) => hostServers(chatHost, options),

                // The runtime's own memory, off unless the person picked it - see memory/runtimeMemory.ts.
                sessionEnv: provider => chatHost.sessionEnv(provider),
                runtimeMemory: provider => chatHost.runtimeMemory(provider),

                // The runtime's own tools the settings turn off.
                toolsOff: provider => readServerSettings().runtimes[provider]?.toolsOff ?? [],
                directories: () => sessionDirectories(chatHost),

                // One check per session, made when it starts: the chat
                // and its working folder are fixed for its life.
                permissions: (provider, workingDirectory) => chatHost.gate(provider, workingDirectory)
            }),
            chatHost.server.sessions),
        { workspaceFolder: () => undefined });

    for (const failure of failures)
        logger.warning(`Eesha Code: plugin at ${failure.sourcePath} did not load: ${failure.message}`);

    chatHost.pluginHost = new PluginHost(registry);

    return chatHost.pluginHost;
}

export function sessions(chatHost: ServerChatHost): AgentSessions {

    return chatHost.server.sessions;
}

/** Every folder a session of this chat may use: its folders, its scratch folder, its artifacts folder, and the system temp folder when its workspace allows it. */
export function sessionDirectories(chatHost: ServerChatHost): string[] {

    const scratch = chatHost.scratchFolder();

    fs.mkdirSync(scratch, { recursive: true });

    const folders = chatHost.folders();
    const all = folders.includes(scratch) ? [...folders] : [...folders, scratch];

    const artifacts = chatHost.artifactsFolder();

    if (artifacts) {

        fs.mkdirSync(artifacts, { recursive: true });
        all.push(artifacts);
    }

    // The workspace allowed the system temp folder when this session was made.
    return chatHost.tempFolder ? [...all, os.tmpdir()] : all;
}

/**
 * The person's `beforeTool` and `afterTool` hooks for a session of
 * this chat. The list is read on every call, so a change on the
 * settings page holds at once, a running session included. Empty when
 * the server has no hooks.
 */
export function sessionToolHooks(chatHost: ServerChatHost, provider: string, workingDirectory: string): Pick<PermissionGate, "beforeTool" | "afterTool"> {

    const chat = chatHost.chat;

    if (!chat || !chatHost.server.hooks)
        return {};

    return toolHooks(() => chatHost.server.hooks?.() ?? [], () => ({
        chatId: chat.chatId,
        title: chat.title(),
        ...(chatHost.workspaceName() ? { workspace: chatHost.workspaceName() } : {}),
        folder: workingDirectory,
        runtime: provider,
        env: shellEnv
    }));
}

/**
 * The MCP servers Eesha Code adds to a session - see `ProviderDeps.mcpServers`.
 * `askTool`: the runtime asked for our question tool too (Kiro).
 */
export function hostServers(chatHost: ServerChatHost, options: { askTool?: boolean } = {}): Record<string, unknown> {

    if (!chatHost.chat)
        return {};

    const { chatId } = chatHost.chat;
    const session = chatHost.session();

    // Nobody answers for an evaluation's variant.
    const ask = options.askTool === true && !session.unattended;

    // One server for every connector's tools, and the question tool.
    const servers = ask || chatHost.server.connectors.serves(session)
        ? { [CONNECTORS_SERVER_NAME]: connectorsServer(chatHost.server.cliPath, chatId, chatHost.server.chatProof(chatId), { ask }) }
        : {};

    // For the session panel's list of servers sent.
    chatHost.sentServers = Object.keys(servers);

    return servers;
}

/**
 * The work item or issue of the workspace this session is in - the one
 * it recorded. A session in no workspace has none, even in a
 * workspace's main folder.
 */
export function workItemLink(chatHost: ServerChatHost): WorkspaceLink | undefined {

    if (chatHost.inScratch())
        return undefined;

    return chatHost.workspaceId ? workspaceByKey(chatHost.store, chatHost.workspaceId)?.link : undefined;
}

/** The rows for a `>` path being typed - see `Connectors.search`. */
export async function searchPaths(chatHost: ServerChatHost, path: readonly string[], query: string, refresh?: boolean): Promise<PathMatch[]> {

    // `>spec>...`: the specs of this session's workspace.
    if (path[0]?.toLowerCase() === SPEC_PATH)
        return await chatHost.server.specPaths?.(chatHost.workspaceId, path, query) ?? [];

    const link = workItemLink(chatHost);
    const rows = await chatHost.server.connectors.search(path, query, { session: chatHost.session(), ...(refresh ? { refresh } : {}), ...(link ? { link } : {}) });

    if (path.length)
        return rows;

    // The first level: specs beside the connectors. With no
    // connector, their "connect one" row gives way to it.
    const specs = await chatHost.server.specPaths?.(chatHost.workspaceId, [], query) ?? [];

    return specs.length ? [...rows.filter(row => !row.disabled), ...specs] : rows;
}

/** One line per `>` path in a message - see `Connectors.references`. */
export function pathReferences(chatHost: ServerChatHost, text: string): Promise<{ lines: string[]; note?: string }> {

    // `>spec>name>design`: the document's path, for the agent to read.
    return chatHost.server.connectors.references(text, chatHost.session(), async path =>
        path[0]?.toLowerCase() === SPEC_PATH ? chatHost.server.specReference?.(chatHost.workspaceId, path) : undefined);
}

/** Over every folder of the chat, not only the working one. */
export function searchFiles(chatHost: ServerChatHost, _root: string, query: string): Promise<FileMatch[]> {

    return searchFolders(chatHost.folders(), query);
}
