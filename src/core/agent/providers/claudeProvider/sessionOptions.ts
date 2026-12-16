import { HOOKS_WAIT_SECONDS } from "../../../hooks/hooks";
import { McpResolution } from "../mcpConfig";
import { claudeWrites, createJail, engineDirectories, openJail } from "../pathJail";
import { projectMemory } from "../projectMemory";
import { normalizeMcpServers } from "../mcpServers";
import { redactSecret } from "../redactSecrets";
import { targetSystemPrompt } from "../targetPrompt";
import type { AskPermission } from "../../../models/run";
import { askCard, claudeCall, deniedText, gatePermission, UNANSWERED_NOTE, UNANSWERED_TEXT } from "../../permissions";
import type { PermissionGate } from "../../permissions";

import type { Options, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { ASK_SERVER_NAME, ASK_SYSTEM_PROMPT } from "../askTool";
import { AgentSessionConfig, AskHook } from "../../AgentSession";
import { claudeEffort, claudeMode } from "./aiSettings";

/*
 * The options a Claude session starts with, how its tools ask for permission, and how the options are written to the log.
 */

/**
 * The session options, with the task's own `extra` applied last:
 * {@link AgentSessionConfig.extra} promises that a key named there
 * overrides what the provider set. Exported for the tests; building the
 * object starts no process.
 */
/**
 * The model to name to the SDK, or nothing. Unset, blank and "auto" all
 * leave the choice to the CLI: "auto" is the picker's word for "no
 * choice", the same as the ACP runtimes read it, and sent as a name the
 * API refuses it as a model that does not exist (`model_not_found`).
 */
export function chosenModel(model: string | undefined): string | undefined {

    const name = model?.trim();

    return name && name !== "auto" ? name : undefined;
}

/**
 * The only tools of Claude's own a side chat gets - see
 * `GateOptions.readOnly`. Everything else is left out, so a tool Claude
 * adds later is too. Skills and helper agents are out because both can
 * run commands.
 */
export const READ_ONLY_TOOLS: readonly string[] = ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "ToolSearch"];

/**
 * Adds the host's tools to take away (see `ProviderDeps.toolsOff`) to
 * the options' blocked list, keeping what is already there.
 *
 * Exported for tests.
 */
export function withToolsOff(options: Record<string, unknown>, off: readonly string[] | undefined): void {

    if (!off?.length)
        return;

    const blocked = Array.isArray(options.disallowedTools) ? options.disallowedTools as string[] : [];

    options.disallowedTools = [...new Set([...blocked, ...off])];
}

export function sessionOptions(
    config: AgentSessionConfig,
    sessionId: string,
    env: Record<string, string>,
    abortController: AbortController,
    directories?: string[],
    mcp?: McpResolution,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void,
    askServer?: ReturnType<typeof createSdkMcpServer>,

    /** `debug` from the profile settings: the one thing that opens the jail. */
    debug = false,

    /** The app's `resources` directory, readable but not writable. See `createJail`. */
    resources?: string,

    /** The CLI executable, from {@link cliBinary}. Unset only in tests that never spawn. */
    binary?: string,

    /**
     * Told of each call `canUseTool` allows, with what it asked for, so
     * the chat thread can show calls that ran without a card. `callId`
     * is the SDK's `toolUseID`: the id the call's own row carries.
     */
    allowed?: (permission: AskPermission, raw: unknown, callId?: string) => void,

    /**
     * Our own permission check, and the way to put a card to
     * the person. With it, the `PreToolUse` hook decides every call and
     * `canUseTool` shows the card.
     */
    checked?: { gate: PermissionGate; ask?: AskHook },

    /**
     * The result to give the model for a command the person stopped, by
     * its `tool_use_id` - see `ClaudeAgentSession.stopCommand`. Read once:
     * it is gone after the `PostToolUse` hook takes it.
     */
    stoppedResult?: (callId: string) => string | undefined
): Record<string, unknown> {

    /*
     * Built from the same values the SDK is handed below, so the scope
     * the session is told about and the scope enforced cannot drift.
     *
     * `debug` opens it. It is profile-only (the loader rejects it in a
     * workspace file), so the switch cannot arrive with a repository.
     * The session logs which of the two it got.
     */
    const jail = debug
        ? openJail(config.workingDirectory, directories, engineDirectories(resources))
        : createJail(config.workingDirectory, directories, undefined, engineDirectories(resources));

    if (debug)
        log?.(
            "debug: true in your profile settings - this session may read and write anywhere,"
            + ` not only ${jail.roots.join(", ")}.`,
            "system");

    // The projects' own instructions first, so the task's situation
    // reads last and closest to the turn. `systemInstructions` last of
    // all: it is the caller's own words, the most specific thing here.
    const append = [
        projectMemory(jail.roots),
        config.interactive === true ? ASK_SYSTEM_PROMPT : undefined,
        config.target ? targetSystemPrompt(config.target, config.workingDirectory) : undefined,
        config.systemInstructions
    ].filter((one): one is string => typeof one === "string" && one.length > 0);

    /*
     * Typed as the SDK's own `Options`, the only thing that checks the
     * key names. The SDK silently ignores an option it does not
     * recognise.
     */
    const ours: Options = {

        cwd: config.workingDirectory,

        // The CLI this machine has - see `claudeCli`. Left unset, the
        // SDK looks beside itself, which only a source checkout can
        // satisfy.
        ...(binary ? { pathToClaudeCodeExecutable: binary } : {}),

        // The SDK rejects the two together unless `forkSession` is set,
        // and forking mints a new id, which a caller resuming a
        // conversation does not want.
        ...(config.resume ? { resume: config.resume } : { sessionId }),

        /*
         * `CLAUDE_CODE_ENABLE_TODO_TOOLS` turns on Claude's to-do tools,
         * which the chat's plan strip is built from. From CLI v2.1.268
         * they are on by default only for Opus 4.7, Sonnet 4.6, Haiku
         * 4.5 and older models; every newer model gets none unless this
         * is set. A value already in the environment wins.
         */
        env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "1", ...env },

        abortController,

        /*
         * No settings file on disk gets a say in what this session may
         * reach. Left unset, the SDK loads `~/.claude/settings.json`,
         * `.claude/settings.json` and `.claude/settings.local.json`,
         * each of which can widen the scope (`additionalDirectories`),
         * allow a tool call outright (`permissions.allow`), or set
         * `bypassPermissions`. All of those resolve before `canUseTool`
         * is called, and a file in the repository being worked on
         * arrives with a clone. The engine's own `settings.json` is the
         * only source.
         *
         * The cost: `project` is also what loads `CLAUDE.md`, so it is
         * read by {@link projectMemory} instead. Managed settings are
         * still read from disk.
         */
        settingSources: [],

        // Plan, when picked in the compose box - see `CLAUDE_MODES`. Held
        // against `extra` with the other permission keys below.
        ...(claudeMode(config.agentMode) === "plan" ? { permissionMode: "plan" as const } : {}),

        // How hard the model thinks, when picked - see `claudeEffort`.
        ...(claudeEffort(config.effort, log) ? { effort: claudeEffort(config.effort) } : {}),

        /*
         * No `sandbox` and no `managedSettings`: the shell's OS sandbox is
         * Claude's own, as it is Kiro's and Copilot's, and Eesha Code
         * does not switch it on. Where Claude could not start it - the
         * Windows sandbox is gated off on many machines - asking for it
         * with `allowUnsandboxedCommands: false` did not contain anything:
         * the Bash tool ran its commands uncontained anyway, and the
         * PowerShell tool refused every command. What holds a session is
         * ours on every machine: the permission gate and the hook below,
         * which keep the file tools to the roots (see pathJail.ts).
         *
         * Claude still reads a managed policy from disk itself, so a
         * sandbox an organisation sets there applies. The CLI says on
         * stderr when one could not start - see {@link sandboxState}.
         */

        additionalDirectories: directories,

        /*
         * The answer as it is written, for the AI Session tab. Deltas
         * are ephemeral (see the `delta` event); the complete
         * `assistant` message is still what the run records.
         */
        includePartialMessages: true,

        /*
         * The jail, at the layer that holds. `canUseTool` below is only
         * consulted for calls that reach a permission prompt; an `allow`
         * rule, a path already in scope, or `bypassPermissions` resolve
         * before it. A `PreToolUse` hook runs before the tool executes
         * whatever decided it, so this gate cannot be routed around and
         * `canUseTool` is the second line. Both read the same jail and
         * cannot disagree.
         */
        hooks: {
            PreToolUse: [{

                // The person's own hooks run in here, and each may take
                // up to its own timeout (docs/phase-2/1-hooks.md). The
                // SDK's shorter default would let a call through while a
                // hook is still deciding.
                timeout: HOOKS_WAIT_SECONDS,

                hooks: [async input => {

                    const call = input as { tool_name?: string; tool_input?: unknown; tool_use_id?: string };

                    // Our own check decides every call. "Ask" goes on to
                    // `canUseTool`, which has no time limit for a person.
                    // The person's hooks first: a block from one wins,
                    // and `canUseTool` does not run them again.
                    if (checked) {

                        const tool = call.tool_name ?? "tool";
                        const gateCall = claudeCall(tool, call.tool_input);
                        const decision = (await checked.gate.beforeTool?.(gateCall)) ?? checked.gate.decide(gateCall, jail);

                        if (decision.verdict === "ask")
                            return {
                                continue: true,
                                hookSpecificOutput: {
                                    hookEventName: "PreToolUse" as const,
                                    permissionDecision: "ask" as const,
                                    permissionDecisionReason: decision.card.title
                                }
                            };

                        const shown = claudePermission(tool, call.tool_input);

                        if (decision.verdict === "deny") {

                            log?.(`Denied ${tool}: ${decision.note}`, "system");

                            allowed?.(gatePermission(tool, shown.input, { note: decision.note, refused: true }), call, call.tool_use_id);

                            return {
                                continue: true,
                                hookSpecificOutput: {
                                    hookEventName: "PreToolUse" as const,
                                    permissionDecision: "deny" as const,
                                    permissionDecisionReason: decision.reason
                                }
                            };
                        }

                        if (decision.note)
                            allowed?.(gatePermission(tool, shown.input, { note: decision.note }), call, call.tool_use_id);

                        // No decision, not "allow": the SDK's own rules
                        // still run (plan mode stays read-only), and a
                        // call it would prompt for reaches `canUseTool`,
                        // which decides the same way and lets it through.
                        return { continue: true };
                    }

                    const escape = jail.escape(call.tool_input, undefined, claudeWrites(call.tool_name));

                    if (!escape)
                        return { continue: true };

                    log?.(
                        `Denied ${call.tool_name ?? "a tool call"}: `
                        + `${escape.asked} is outside ${jail.roots.join(", ")}`,
                        "system");

                    return {
                        continue: true,
                        hookSpecificOutput: {
                            hookEventName: "PreToolUse" as const,
                            permissionDecision: "deny" as const,
                            permissionDecisionReason: jail.refusal(escape)
                        }
                    };
                }]
            }],

            /*
             * A command the person stopped: Claude moved it to the
             * background and its result says so. The model gets ours
             * instead - "User stopped this command", and why.
             */
            PostToolUse: [{
                hooks: [async input => {

                    const id = (input as { tool_use_id?: string }).tool_use_id;
                    const text = id ? stoppedResult?.(id) : undefined;

                    return text
                        ? { continue: true, hookSpecificOutput: { hookEventName: "PostToolUse" as const, updatedToolOutput: text } }
                        : { continue: true };
                }]
            }]
        },

        /*
         * Approved unattended, but only inside the jail's roots. The SDK
         * turns an out-of-scope path into a permission request rather
         * than a refusal, so an unconditional allow would approve every
         * escape. Not `permissionMode: "bypassPermissions"`: the SDK
         * documents fall-throughs bypass does not cover (MCP tools
         * flagged as needing a person) and says the callback is never
         * invoked under it, so such a call would hang until `timeout:`.
         */
        canUseTool: async (tool, input, options) => {

            // Our own check: the hook said "ask", so this is where the
            // card goes. Decided again here, the same way, so a call that
            // reaches this some other way is held to the same rules.
            if (checked) {

                const call = claudeCall(tool, input);
                const shown = claudePermission(tool, input);
                const decision = checked.gate.decide(
                    options?.blockedPath ? { ...call, paths: [...(call.paths ?? []), options.blockedPath] } : call,
                    jail);

                // The hook already put the note on the call's row.
                if (decision.verdict === "allow")
                    return { behavior: "allow" as const };

                if (decision.verdict === "deny") {

                    log?.(`Denied ${tool}: ${decision.note}`, "system");

                    allowed?.(gatePermission(tool, shown.input, { note: decision.note, refused: true }), { tool, input }, options?.toolUseID);

                    return { behavior: "deny" as const, message: decision.reason };
                }

                // Nobody watching: the same fallback as Copilot and ACP. A
                // path outside the folders stays refused; the rest is
                // allowed once, and the log says so.
                if (!checked.ask) {

                    if (decision.card.type === "outside") {

                        log?.(`Denied ${tool}: ${decision.card.shown} is outside the chat's folders, and nobody is watching to ask.`, "system");

                        return { behavior: "deny" as const, message: `Denied: ${decision.card.shown} is outside the directories this session may use.` };
                    }

                    log?.("A permission card is due, but nobody is watching this session, so the request was allowed once.", "system");

                    return { behavior: "allow" as const };
                }

                const answer = await askCard(checked.ask, checked.gate, call, decision.card, shown.input);

                if (!answer) {

                    log?.(`${tool}: ${UNANSWERED_TEXT}`, "system");

                    allowed?.(gatePermission(tool, shown.input, { note: UNANSWERED_NOTE, refused: true }), { tool, input }, options?.toolUseID);

                    return { behavior: "deny" as const, message: UNANSWERED_TEXT };
                }

                allowed?.(
                    gatePermission(tool, shown.input, { note: answer.note, ...(answer.allow ? {} : { refused: true }) }),
                    { tool, input }, options?.toolUseID);

                log?.(`Permission card (${tool}) answered: ${answer.note}`, "system");

                return answer.allow
                    ? { behavior: "allow" as const }
                    : { behavior: "deny" as const, message: deniedText(answer) };
            }

            const escape = jail.escape(input, options?.blockedPath, claudeWrites(tool));

            if (!escape) {

                allowed?.(claudePermission(tool, input), { tool, input }, options?.toolUseID);

                return { behavior: "allow" as const };
            }

            log?.(`Denied ${tool}: ${escape.asked} is outside ${jail.roots.join(", ")}`, "system");

            // `interrupt` is left off: a refusal the agent can read is
            // one it can work around; ending the turn would kill a task
            // over a single wrong path.
            return { behavior: "deny" as const, message: jail.refusal(escape) };
        },

        /*
         * The vendor's question tool cannot ask for free text (its
         * schema demands two to four options), so a model holding it
         * asks open questions in prose instead. Ours takes its place.
         */
        disallowedTools: ["AskUserQuestion"],

        /*
         * Appended to the CLI's own preset. Either part can be absent:
         * the projects' `CLAUDE.md` (see {@link projectMemory}), and
         * that somebody is there to answer, only when a person really
         * is watching.
         */
        ...(append.length
            ? {
                systemPrompt: {
                    type: "preset" as const,
                    preset: "claude_code" as const,
                    append: append.join("\n\n")
                }
            }
            : {}),

        /*
         * The child's diagnostics go to the run log. The CLI says on
         * stderr when it wanted a sandbox and could not have one; see
         * {@link sandboxState}.
         */
        stderr: (text: string) => {

            log?.(text.trimEnd(), "stderr");

            const state = sandboxState(text);

            if (state)
                log?.(state, "system");
        },

        /*
         * A sub-agent's text and thinking, not just its tool calls. The
         * SDK's default forwards only tool_use and tool_result blocks.
         * Forwarded messages carry `parent_tool_use_id`, which is what
         * `ClaudeEventTranslator` credits them by. Free, unlike
         * `agentProgressSummaries`, which forks each sub-agent every
         * thirty seconds and is left off; a task can set it via `extra:`.
         */
        forwardSubagentText: true,

        // `model` is a first-class field and never arrives through
        // `extra`. Omitted when unset, or "auto", so the CLI's own
        // configured model stands - see `chosenModel`.
        ...(chosenModel(config.model) ? { model: chosenModel(config.model) } : {})
    };

    /*
     * `extra` applied last so it overrides anything above. It is
     * arbitrary YAML and cannot be checked against `Options`, so the
     * merged object is a plain record.
     */
    const options: Record<string, unknown> = { ...ours, ...(config.extra ?? {}) };

    // MCP servers are machine setup, not workflow definition. The only
    // source is `settings.json`'s `ai.mcpServers`, added below.
    delete options.mcpServers;

    /*
     * The jail cannot be unlocked from the file it confines. Each of
     * these keys is a way out: `canUseTool` replaces the check,
     * `permissionMode: "bypassPermissions"` stops it being called, and
     * the rest widen or move the roots.
     *
     * The second group gets past it too: `allowDangerouslySkipPermissions`
     * and `allowedTools` approve calls before `canUseTool` sees them,
     * `permissionPromptToolName` hands the question to another tool,
     * `extraArgs` passes raw CLI flags (`--permission-mode`, `--settings`,
     * `--add-dir`), `env` replaces the masked environment, the executable
     * keys run another program in the CLI's place, `projectConfigRoot`
     * loads another checkout's settings and hooks, and `plugins` bring
     * hooks of their own.
     */
    const ourKeys = ours as Record<string, unknown>;

    for (const key of [
        "canUseTool",
        "permissionMode",
        "additionalDirectories",
        "cwd",
        "settings",
        "settingSources",
        "hooks",
        "sandbox",
        "managedSettings",
        "allowDangerouslySkipPermissions",
        "allowedTools",
        "permissionPromptToolName",
        "extraArgs",
        "env",
        "executable",
        "executableArgs",
        "pathToClaudeCodeExecutable",
        "spawnClaudeCodeProcess",
        "projectConfigRoot",
        "plugins"
    ]) {

        if (!(key in options) || options[key] === ourKeys[key])
            continue;

        log?.(`Ignored ${key} from extra: it could let the agent past the folders this session may use.`, "system");

        // Put ours back where there was one, and delete the key where
        // there was not: an explicit `undefined` and an absent key are
        // different to the SDK.
        if (key in ourKeys)
            options[key] = ourKeys[key];
        else
            delete options[key];
    }

    /*
     * `systemInstructions` is the one channel for standing instruction -
     * see `AgentSessionConfig.systemInstructions`. It always appends,
     * into `ours.systemPrompt` above, so a passthrough naming either
     * provider's own field directly is ignored rather than merged:
     * `systemPrompt` would replace this provider's own guardrail append
     * outright, and `systemMessage` (the other provider's name for the
     * same idea) would do nothing here but silently promise otherwise.
     */
    for (const key of ["systemPrompt", "systemMessage"]) {

        if (!(key in options) || options[key] === ourKeys[key])
            continue;

        log?.(
            `Ignored '${key}' from extra: standing instructions go through 'systemInstructions', which `
            + "always appends rather than replaces.", "system");

        if (key in ourKeys)
            options[key] = ourKeys[key];
        else
            delete options[key];
    }

    // Normalized so a portably-written `command: npx` starts on Windows.
    const servers: Record<string, unknown> = mcp && Object.keys(mcp.servers).length
        ? normalizeMcpServers(mcp.servers, { dialect: "claude" }) as Record<string, unknown>
        : {};

    // Ours goes on after the settings-declared ones so a settings file
    // cannot displace the agent's only way to ask a question.
    if (askServer)
        servers[ASK_SERVER_NAME] = askServer;

    // Only when there is something to add; an empty record means
    // something else to the SDK.
    if (Object.keys(servers).length)
        options.mcpServers = servers;

    // After `extra`, so it cannot give a side chat more. The check above
    // refuses the rest anyway; without them the agent does not try.
    if (checked?.gate.readOnly) {

        options.tools = [...READ_ONLY_TOOLS];
        options.strictMcpConfig = true;
    }

    return options;
}

/**
 * A sentence about the shell, from the CLI's own stderr, or `undefined`
 * when the line was about something else. Where the sandbox starts, a
 * shell command is confined to the session's directories; where it does
 * not, it can reach anywhere the user can, and only one stderr line
 * says which happened.
 *
 * Matched loosely: the wording is the vendor's and will change. A
 * missed line costs a log line, not a boundary.
 */
export function sandboxState(text: string): string | undefined {

    if (!/sandbox/i.test(text))
        return undefined;

    if (/unavailable|not active|could not|failed|disabled|unsupported/i.test(text))
        return "The OS sandbox did not start, so shell commands in this session are NOT confined to its"
            + " directories. File reads and writes still are. See pathJail.ts.";

    return undefined;
}

/**
 * What a `canUseTool` call asks to run: the tool, and its input as sent.
 * A shell command is shown as the command itself, since that is what a
 * person reads; anything else as its JSON.
 */
export function claudePermission(tool: string, input: unknown): AskPermission {

    const command = (input as { command?: unknown } | undefined)?.command;

    if (typeof command === "string")
        return { tool, input: command };

    let text: string | undefined;

    try {

        text = input === undefined ? undefined : JSON.stringify(input, null, 2);

    } catch {

        text = undefined;
    }

    return { tool, ...(text && text !== "{}" ? { input: text } : {}) };
}

/**
 * The session options as text, every key as sent. Handlers are named
 * rather than dropped, and an explicit `undefined` is shown as
 * `[unset]` because absent and undefined are different facts. Never
 * throws.
 *
 * A near-copy of CopilotProvider's, not imported from it: that module
 * loads the Copilot SDK at import time.
 */
export function describeOptions(options: unknown): string {

    try {

        return JSON.stringify(options, (key, value) => {

            /*
             * Private properties are skipped, and first, so a private
             * function is dropped rather than named. The in-process ask
             * server's `_registeredTools` hold zod schemas that point
             * back at themselves; `JSON.stringify` would throw on that
             * cycle and the whole log line would be lost.
             */
            if (key.startsWith("_"))
                return undefined;

            if (typeof value === "function")
                return "[handler]";

            if (value === undefined)
                return "[unset]";

            // AbortController would otherwise print as an empty object.
            if (value instanceof AbortController)
                return "[abort]";

            // Never print a secret - see `redactSecrets`.
            return redactSecret(key, value) ?? value;

        }, 2);

    } catch (error) {

        return `<could not be printed: ${error instanceof Error ? error.message : String(error)}>`;
    }
}
