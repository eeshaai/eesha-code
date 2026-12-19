import * as fs from "fs";
import * as os from "os";

import { agentRuntime, AgentSessions, coreProviders } from "../../core/agent";
import { type PermissionGate } from "../../core/agent/permissions";
import { toolHooks } from "../../core/hooks/hooks";
import { logger } from "../../core/logging/logger";
import { PluginHost } from "../../core/plugins/PluginHost";
import { buildRegistry } from "../../plugins";
import type { FileMatch, PathMatch } from "../../shared/composeFiles";
import { pathsIn } from "../connectors/Connectors";
import { CONNECTORS_SERVER_NAME, connectorsServer } from "../connectors/mcpBridge";
import { MEMORY_PATH } from "../memory/Memory";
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
                mcpServers: () => hostServers(chatHost),

                // Claude's own memory, off while ours is on - see claudeMemory.ts.
                sessionEnv: provider => chatHost.sessionEnv(provider),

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

/** The MCP servers Eesha Code adds to a session - see `ProviderDeps.mcpServers`. */
export function hostServers(chatHost: ServerChatHost): Record<string, unknown> {

    if (!chatHost.chat)
        return {};

    const servers: Record<string, unknown> = {};

    // One server for all of them: the connectors' tools, the memory's,
    // the background ones and skill_read.
    if (chatHost.server.connectors.connected() || chatHost.ownMemory() || chatHost.server.background?.tools().length || ownSkills(chatHost))
        servers[CONNECTORS_SERVER_NAME] = connectorsServer(chatHost.server.cliPath, chatHost.chat.chatId, chatHost.server.chatProof(chatHost.chat.chatId));

    return servers;
}

/**
 * Whether this session gets the skill_read tool: there is at least
 * one skill in its folders or the home folder.
 */
export function ownSkills(chatHost: ServerChatHost): boolean {

    return !!chatHost.server.skills && chatHost.server.skills.any(chatHost.memoryPlace().folders);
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

    const memory = chatHost.server.memory;

    // `>memory>...`: the saved memories this session can use.
    if (path[0]?.toLowerCase() === MEMORY_PATH)
        return memory.search(path.slice(1), query, chatHost.memoryPlace());

    // `>spec>...`: the specs of this session's workspace.
    if (path[0]?.toLowerCase() === SPEC_PATH)
        return await chatHost.server.specPaths?.(chatHost.workspaceId, path, query) ?? [];

    const link = workItemLink(chatHost);
    const rows = await chatHost.server.connectors.search(path, query, { ...(refresh ? { refresh } : {}), ...(link ? { link } : {}) });

    if (path.length)
        return rows;

    // The first level: memory beside the connectors. With no
    // connector, their "connect one" row gives way to it.
    const own = [...memory.rootRow(query), ...await chatHost.server.specPaths?.(chatHost.workspaceId, [], query) ?? []];

    return own.length ? [...rows.filter(row => !row.disabled), ...own] : rows;
}

/**
 * One line per `>` path in a message - see `Connectors.references`.
 * A `>memory>level>id` path is read here: it is this session's own.
 */
export async function pathReferences(chatHost: ServerChatHost, text: string): Promise<{ lines: string[]; note?: string }> {

    const found = await chatHost.server.connectors.references(text);
    const lines = [...found.lines];
    const problems: string[] = [];

    for (const path of pathsIn(text)) {

        // `>spec>name>design`: the document's path, for the agent to read.
        if (path[0]?.toLowerCase() === SPEC_PATH) {

            const one = await chatHost.server.specReference?.(chatHost.workspaceId, path);

            if (one?.line)
                lines.push(one.line);
            else if (one?.problem)
                problems.push(`>${path.join(">")}: ${one.problem}`);

            continue;
        }

        if (path[0]?.toLowerCase() !== MEMORY_PATH)
            continue;

        const one = chatHost.server.memory.reference(path.slice(1), chatHost.memoryPlace());

        if (one.line)
            lines.push(one.line);
        else if (one.problem)
            problems.push(`>${path.join(">")}: ${one.problem}`);
    }

    const note = [found.note, problems.length ? `Sent as plain text - ${problems.join("; ")}.` : undefined].filter(Boolean).join(" ");

    return { lines, ...(note ? { note } : {}) };
}

/** Over every folder of the chat, not only the working one. */
export function searchFiles(chatHost: ServerChatHost, _root: string, query: string): Promise<FileMatch[]> {

    return searchFolders(chatHost.folders(), query);
}
