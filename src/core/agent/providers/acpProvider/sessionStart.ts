import * as path from "path";

import { AcpExtension, AcpSessionSetup } from "../acpExtensions";
import { AcpMcpServer } from "../mcpServers";
import { redactSecret } from "../redactSecrets";
import { SESSION_LOAD, type AcpActiveSession, type AcpAgentContext } from "./acpSdk";

/*
 * Opening an ACP session: its description, the instructions sent first, the setup request, resume, and the start times line.
 */

/**
 * Everything decided about one session, as text - the `initialize`
 * result and the `session/new` about to be sent, in one block. Never
 * throws: a log line is not worth failing a session over.
 *
 * Exported for tests.
 */
export function describeAcpSession(
    init: { protocolVersion: number; agentCapabilities?: unknown },
    cwd: string,
    servers: AcpMcpServer[],
    clientCapabilities: Record<string, unknown> = {},
    additionalDirectories: string[] = []
): string {

    try {

        return JSON.stringify({
            protocolVersion: init.protocolVersion,

            // Ours as well as theirs: an unattended run advertises no
            // elicitation support, which is why an agent on it never
            // asks anything.
            clientCapabilities,
            agentCapabilities: init.agentCapabilities ?? {},
            cwd,
            ...(additionalDirectories.length ? { additionalDirectories } : {}),
            mcpServers: servers

        // Never print a secret - see `redactSecrets`.
        }, (key, value) => redactSecret(key, value) ?? value, 2);

    } catch (error) {

        return `<could not be printed: ${error instanceof Error ? error.message : String(error)}>`;
    }
}

/** The first thing in {@link prefaceOf}'s text. */
export const PREFACE_OPEN = "<system-instructions>";

/**
 * The title an agent gave the conversation, or nothing for one made from
 * the start of {@link prefaceOf}'s text. Copilot CLI and Kiro v3 name a
 * conversation after the start of its first message, and on a runtime
 * with no system prompt over ACP that start is the standing
 * instructions, not what the person typed. With no title from the
 * agent, the chat keeps its own: the person's first message.
 *
 * Exported for tests.
 */
export function agentTitle(title: unknown): string {

    const given = typeof title === "string" ? title.trim() : "";

    return given.startsWith(PREFACE_OPEN) ? "" : given;
}

/**
 * The standing instructions in front of a session's first message, for
 * a runtime with no system prompt over ACP. Said to hold for the whole
 * conversation, a compact included, since there is no other channel.
 *
 * Exported for tests.
 */
export function prefaceOf(instructions: string): string {

    return `${PREFACE_OPEN}\n`
        + "Follow these instructions for this whole conversation, as if they were your system prompt."
        + " Keep them after the conversation is compacted or summarized.\n\n"
        + instructions
        + "\n</system-instructions>";
}

/**
 * ACP's own system prompt, as `session/new` and `session/load` take it.
 * `append` adds the text to the agent's own instructions and is the one
 * mode every agent that offers a system prompt must take.
 */
export interface AcpSystemPrompt {

    mode: "append";

    content: { type: "text"; text: string }[];
}

/**
 * Whether the agent said on `initialize` that it takes a system prompt
 * from the client (`sessionCapabilities.systemPrompt`, an object - empty
 * is enough). ACP forbids sending one to an agent that did not say so.
 *
 * Exported for tests.
 */
export function offersSystemPrompt(agentCapabilities: unknown): boolean {

    const offered = (agentCapabilities as { sessionCapabilities?: { systemPrompt?: unknown } | null } | undefined)
        ?.sessionCapabilities?.systemPrompt;

    return typeof offered === "object" && offered !== null && !Array.isArray(offered);
}

/**
 * The standing instructions as ACP's `systemPrompt`: one text block,
 * added to the agent's own instructions.
 *
 * Exported for tests.
 */
export function systemPromptOf(instructions: string): AcpSystemPrompt {

    return { mode: "append", content: [{ type: "text", text: instructions }] };
}

/**
 * How one session's standing instructions and turned-off tools are sent,
 * given what the agent said on `initialize`:
 *
 * 1. `systemPrompt` - the agent takes ACP's own. Its extensions are asked
 *    for the tools alone, so the instructions are not sent twice.
 * 2. `meta` - an extension sends them the vendor's way.
 * 3. `preface` - neither: they go in front of the first message.
 *
 * `instructionsGo` is `none` when there are no instructions.
 *
 * Exported for tests.
 */
export function sessionSetupRequest(
    setup: AcpSessionSetup,
    agentCapabilities: unknown,
    extensions: readonly AcpExtension[]
): { systemPrompt?: AcpSystemPrompt; meta?: Record<string, unknown>; instructionsGo: "systemPrompt" | "meta" | "preface" | "none" } {

    const systemPrompt = setup.instructions && offersSystemPrompt(agentCapabilities)
        ? systemPromptOf(setup.instructions)
        : undefined;

    const metaSetup: AcpSessionSetup = systemPrompt ? { ...setup, instructions: "" } : setup;
    const merged = Object.assign({}, ...extensions.map(extension => extension.sessionMeta?.(metaSetup) ?? {})) as Record<string, unknown>;

    return {
        ...(systemPrompt ? { systemPrompt } : {}),
        ...(Object.keys(merged).length ? { meta: merged } : {}),
        instructionsGo: !setup.instructions
            ? "none"
            : systemPrompt
                ? "systemPrompt"
                : extensions.some(extension => extension.sessionMeta) ? "meta" : "preface"
    };
}

/** Whether the agent said `loadSession: true` on `initialize` - ACP's only promise that `session/load` works. */
export function offersLoad(agentCapabilities: unknown): boolean {

    return (agentCapabilities as { loadSession?: unknown } | undefined)?.loadSession === true;
}

/**
 * Reopens an earlier conversation with `session/load`, and follows it
 * the way `builder.start()` follows a new one.
 *
 * The SDK has a builder for `session/new` only. What it does after
 * `session/new` answers - route that session id's updates into a queue
 * and wrap it - is `ClientContext.attachSession`, which its types mark
 * private but its JavaScript exposes. This calls it with the load's
 * response. If a later SDK drops it, this fails before anything is
 * sent, so the agent never loads a session nobody is listening to.
 *
 * The agent replays the whole conversation as `session/update`s before
 * it answers the load. Nothing is attached yet at that point, so the
 * SDK drops them - on purpose: the log already has that conversation,
 * and printing it again would read as new work.
 *
 * Exported for tests.
 */
export async function loadSession(
    ctx: AcpAgentContext,
    sessionId: string,
    cwd: string,
    mcpServers: AcpMcpServer[],
    additionalDirectories: string[] = [],

    /** The extensions' `_meta` - see `AcpExtension.sessionMeta`. */
    meta?: Record<string, unknown>,

    /**
     * Sent again on every load: ACP leaves it to the agent what happens
     * to the prompt when a load names none.
     */
    systemPrompt?: AcpSystemPrompt
): Promise<AcpActiveSession> {

    const attach = ctx.attachSession;

    if (typeof attach !== "function")
        throw new Error("this build's ACP library cannot follow a loaded session");

    const response = await ctx.request(SESSION_LOAD, {
        sessionId,
        cwd,
        ...(additionalDirectories.length ? { additionalDirectories } : {}),
        mcpServers,
        ...(systemPrompt ? { systemPrompt } : {}),
        ...(meta ? { _meta: meta } : {})
    });

    return attach.call(ctx, { ...(response ?? {}), sessionId });
}

/** A time in seconds, two decimals: `1.26 s`. */
export function seconds(ms: number): string {

    return `${(Math.max(0, ms) / 1000).toFixed(2)} s`;
}

/**
 * One log line with how long each step of a session start took, so a
 * slow start says where its time went without a second run.
 *
 * Exported for tests.
 */
export function startTimesLine(steps: readonly (readonly [string, number])[], totalMs: number): string {

    return `Start times: ${steps.map(([name, ms]) => `${name} ${seconds(ms)}`).join(", ")}. `
        + `Total ${seconds(totalMs)} before the first message.`;
}

/**
 * The session's folders other than `cwd`, each once, for
 * `additionalDirectories` on `session/new` and `session/load`.
 *
 * Kiro keeps a copy of every file before it edits it, filed under the
 * file's path inside one of the session's folders - `cwd` and these.
 * A file in none of them (a second folder of the chat)
 * gets its whole path, drive letter included, and Windows refuses the
 * folder. The edit then fails with ENOENT on every try.
 *
 * Sent whether or not the agent lists the capability: Kiro reads the
 * field but does not list it, and an agent that does not know it
 * ignores an optional field.
 *
 * Exported for tests.
 */
export function extraFolders(cwd: string, directories: readonly string[], isWindows: boolean = process.platform === "win32"): string[] {

    // Windows paths are read as Windows paths even when this runs elsewhere, as in the tests.
    const paths = isWindows ? path.win32 : path.posix;

    const key = (folder: string) => {

        const resolved = paths.resolve(folder);

        return isWindows ? resolved.toLowerCase() : resolved;
    };

    const seen = new Set([key(cwd)]);
    const extra: string[] = [];

    for (const folder of directories) {

        if (!folder || !paths.isAbsolute(folder) || seen.has(key(folder)))
            continue;

        seen.add(key(folder));
        extra.push(folder);
    }

    return extra;
}
