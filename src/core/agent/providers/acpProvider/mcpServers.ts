import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";

import { AcpExtension, AcpLocalMcpServer } from "../acpExtensions";
import { appName } from "../../../loader/profilePaths";
import { McpResolution } from "../mcpConfig";
import { AcpMcpServer, toAcpMcpServers } from "../mcpServers";

/*
 * Which MCP servers are sent to the agent, and starting the ones that run from a file.
 */

/**
 * The session's local tool servers - the ones the runtime starts itself
 * as a program - in ACP's own shape.
 *
 * Exported for tests.
 *
 * @param pathEnv The PATH the agent's own process runs under - see
 *                `forwardableMcpServers`.
 */
export function localMcpServers(
    mcp: McpResolution,
    pathEnv: string = process.env.PATH ?? "",
    isWindows: boolean = process.platform === "win32"
): AcpLocalMcpServer[] {

    return toAcpMcpServers(mcp.servers, isWindows, pathEnv).filter((server): server is AcpLocalMcpServer => server.type === "stdio");
}

/**
 * Writes the file a runtime reads its local tool servers from when it
 * starts, and says the arguments that name it - see
 * `AcpExtension.startMcpServers`. Nothing for a runtime that takes them
 * at `session/new`, or with no local server.
 *
 * The file is in a new folder of its own under the system temp folder,
 * readable by this user only: a server's `env` values are in it. The
 * caller removes the folder when the program stops.
 *
 * Exported for tests.
 */
export async function startMcpFile(
    extensions: readonly AcpExtension[],
    servers: readonly AcpLocalMcpServer[]
): Promise<{ folder: string; args: string[] } | undefined> {

    const extension = extensions.find(one => one.startMcpServers);

    if (!extension?.startMcpServers || !servers.length)
        return undefined;

    const start = extension.startMcpServers(servers);
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), `${appName().toLowerCase().replace(/[^a-z0-9]+/g, "-")}-mcp-`));
    const file = path.join(folder, "mcp-config.json");

    await fs.writeFile(file, start.text, { encoding: "utf8", mode: 0o600 });

    return { folder, args: [...start.args(file)] };
}

/**
 * The resolved MCP servers this agent actually advertised support for,
 * converted to ACP's own shape - and a log line for every one left out,
 * naming why, rather than a session that silently has fewer tools than
 * `ai.mcpServers` promised.
 *
 * `stdio` is never filtered: ACP's `mcpCapabilities` names `http`, `sse`
 * and the experimental `acp` transport, never `stdio` - it is the
 * protocol's own baseline, assumed rather than negotiated.
 *
 * A per-server tool allowlist has no ACP equivalent at `session/new`,
 * so it is silently dropped rather than logged - see {@link AcpProvider}'s
 * own class doc for the same gap stated once.
 *
 * Exported for tests - `pathEnv`/`isWindows` are injectable so a
 * platform difference can be tested from either platform.
 *
 * @param pathEnv The PATH the *agent's* child process runs under - see
 *                `resolveMcpServerCommand` - not necessarily this
 *                process's own.
 */
export function forwardableMcpServers(
    mcp: McpResolution,
    agentCapabilities: unknown,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void,
    pathEnv: string = process.env.PATH ?? "",
    isWindows: boolean = process.platform === "win32"
): AcpMcpServer[] {

    const capabilities = agentCapabilities as { mcpCapabilities?: { http?: boolean; sse?: boolean } } | undefined;

    return toAcpMcpServers(mcp.servers, isWindows, pathEnv).filter(server => {

        if (server.type === "stdio")
            return true;

        const supported = server.type === "http"
            ? capabilities?.mcpCapabilities?.http === true
            : capabilities?.mcpCapabilities?.sse === true;

        if (!supported)
            log?.(
                `MCP server '${server.name}' declares type '${server.type}', which this agent did not `
                + "advertise support for on initialize - not forwarded.",
                "stderr");

        return supported;
    });
}
