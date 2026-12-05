import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import { StringDecoder } from "string_decoder";
import { logger } from "../../../logging/logger";
import { SecretMasker } from "../../../runner/SecretMasker";

import { McpResolution } from "../mcpConfig";
import { runnableCommand } from "../mcpServers";
import { hideSignInLinks } from "../redactSecrets";

/*
 * Starting the agent program, and handling its raw output, its secrets and its error lines.
 */

export function spawnAgent(
    declaredCommand: string,
    declaredArgs: string[],
    cwd: string,
    env: Record<string, string>,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void
): ChildProcessWithoutNullStreams {

    // Most `ai.acpAgents` commands are npm-installed CLIs - `kiro-cli`,
    // `claude-agent-acp`, `copilot` - and on Windows those resolve to a
    // `.cmd` shim, not a real executable. `CreateProcess` does not
    // consult `PATHEXT`, so `spawn("claude-agent-acp", ...)` fails with
    // ENOENT even though the same bare name works in any real shell.
    // Same fix `mcpServers.ts` applies to `command: npx`, applied here
    // for the same reason.
    const { command, args } = runnableCommand(declaredCommand, declaredArgs) ?? { command: declaredCommand, args: declaredArgs };

    // windowsHide: without it, Windows can open a terminal window for
    // the agent (or the `cmd` that wraps it) when the host has none.
    const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

    child.on("error", error => {

        // The declared command, not the (possibly `cmd`-wrapped) one
        // actually spawned - an implementation detail nobody
        // configuring `ai.acpAgents` should have to know.
        log?.(
            `Could not start ACP agent '${declaredCommand}': ${error instanceof Error ? error.message : String(error)}. `
            + "Check ai.acpAgents in settings.json and that the command is on PATH.",
            "stderr");
    });

    forwardStderr(child, log);

    return child;
}

/**
 * Every line the agent writes on stdout - each ACP response,
 * notification and request it sends - copied to Eesha Code's own log
 * file as `[ACP_RAW] <agent>: <line>`. For finding out what the agent
 * actually said when the chat shows nothing.
 *
 * The log file, not the run log: a turn streams hundreds of chunks, and
 * the run log is what the chat shows.
 *
 * Each line is masked first, with `masker`'s values - see
 * {@link registerRawSecret} for what goes in it. A secret the agent
 * picked up on its own (its own config, a file a tool read) is not
 * known here and prints as sent. Sign-in links are hidden by their
 * shape - see `hideSignInLinks`.
 *
 * Call it after `Readable.toWeb(child.stdout)`, so the SDK's own reader
 * is attached first and misses nothing. A second `data` listener gets
 * the same chunks and does not take any away from it.
 *
 * Exported for tests.
 */
export function logRawAcp(child: ChildProcessWithoutNullStreams, agentId: string, masker: SecretMasker): void {

    const decoder = new StringDecoder("utf8");

    const write = (lines: string[]) => {

        for (const line of lines) {

            const trimmed = line.trim();

            if (trimmed)
                logger.info(`[ACP_RAW] ${agentId}: ${hideSignInLinks(trimmed)}`);
        }
    };

    // The masker splits into lines before masking, so a secret cut in
    // half by a chunk boundary is still matched whole.
    child.stdout.on("data", (chunk: Buffer) => write(masker.push(decoder.write(chunk), RAW_STREAM)));

    child.stdout.once("end", () => {

        write(masker.push(decoder.end(), RAW_STREAM));
        write(masker.flush(RAW_STREAM));
    });
}

/** The masker buffer `logRawAcp` uses. */
export const RAW_STREAM = "acp-raw";

/**
 * A value for the raw log's masker, as written and as it appears inside
 * a JSON string. Every ACP line is JSON, so a secret with a quote or a
 * backslash in it arrives escaped and would not match as written.
 *
 * Exported for tests.
 */
export function registerRawSecret(masker: SecretMasker, value: string | undefined): void {

    if (!value)
        return;

    masker.register(value);
    masker.register(JSON.stringify(value).slice(1, -1));
}

/**
 * Every env and header value of the servers sent on `session/new`, in
 * either shape a server can be written in (`{ NAME: value }` or ACP's
 * `[{ name, value }]`).
 *
 * Exported for tests.
 */
export function mcpSecretValues(mcp: McpResolution | undefined): string[] {

    const values: string[] = [];

    for (const server of Object.values(mcp?.servers ?? {})) {

        if (!server || typeof server !== "object")
            continue;

        for (const key of ["env", "headers"]) {

            const held = (server as Record<string, unknown>)[key];

            const entries = Array.isArray(held)
                ? held.map(pair => (pair as { value?: unknown } | undefined)?.value)
                : held && typeof held === "object" ? Object.values(held) : [];

            for (const entry of entries)
                if (typeof entry === "string")
                    values.push(entry);
        }
    }

    return values;
}

/**
 * Chatter an ACP agent's own stderr is known to carry that names
 * nothing a person reading a task log can act on - Kiro CLI reports
 * a client capability it did not get
 * (`elicitation/create` forms) and an OAuth registration attempt
 * failing, both for state this engine never asked for. Matched on
 * substrings of the agent's own wording, not shortened, so a genuine
 * error sharing a keyword still gets through.
 *
 * The form-elicitation line is only half true, since an interactive
 * session does advertise form support. It is listed because an
 * unattended one does not (see the `initialize` call), and that is the
 * run where nobody is watching the log.
 */
export const KNOWN_STDERR_NOISE = [
    /does(?:n'|no)t support form elicitation/i,
    /dynamic client registration.*not supported/i,

    // Kiro's v3 engine runs on Node and prints Node's own warning about
    // its SQLite module on every start - at ERROR level, about nothing
    // the engine or a person can act on - plus Node's hint below it.
    /ExperimentalWarning: SQLite is an experimental feature/i,
    /^\s*\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\s*$/
];

/** Exported for tests - matched against one already-trimmed stderr line. */
export function isKnownAcpNoise(line: string): boolean {

    return KNOWN_STDERR_NOISE.some(pattern => pattern.test(line));
}

/**
 * Kiro's v3 engine writes its ordinary log lines to stderr too, each
 * one starting with its level in brackets (`[INFO] ...`,
 * `[ERROR] ...`). An info, debug or trace line is not an error, so it
 * goes to the log as a normal line. Every other line - `[WARN]`,
 * `[ERROR]`, or no tag at all - stays an error.
 *
 * Exported for tests.
 */
export function acpStderrStream(line: string): "stderr" | "system" {

    return /^\s*\[(?:INFO|DEBUG|TRACE)\]/i.test(line) ? "system" : "stderr";
}

/** The agent's own stderr, line by line, into the task's log - the same channel a shell task's stderr reaches. */
export function forwardStderr(
    child: ChildProcessWithoutNullStreams,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void
): void {

    if (!log)
        return;

    child.stderr.setEncoding("utf8");

    let buffered = "";

    child.stderr.on("data", (chunk: string) => {

        buffered += chunk;

        const lines = buffered.split("\n");

        buffered = lines.pop() ?? "";

        for (const line of lines)
            if (line.trim() && !isKnownAcpNoise(line))
                log(line, acpStderrStream(line));
    });
}
