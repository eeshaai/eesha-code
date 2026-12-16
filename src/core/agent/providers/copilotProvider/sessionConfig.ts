import type { PermissionHandler, PermissionRequest, PermissionRequestResult, SessionHooks } from "@microsoft/copilot-sdk";

import { appName } from "../../../loader/profilePaths";
import { McpResolution } from "../mcpConfig";
import { normalizeMcpServers } from "../mcpServers";
import { copilotRequestPaths, copilotRequestWrites, copilotWrites, createJail, engineDirectories, openJail } from "../pathJail";
import type { PathJail } from "../pathJail";
import { askCard, copilotRequestCall, copilotToolCall, deniedText, gatePermission, UNANSWERED_NOTE, UNANSWERED_TEXT } from "../../permissions";
import type { PermissionGate } from "../../permissions";
import { approvalPermission } from "../copilotApproval";
import { redactSecret } from "../redactSecrets";

import { targetSystemPrompt } from "../targetPrompt";
import type { AskPermission } from "../../../models/run";
import { AcpElicitationRequest, askElicitation } from "../acpElicitation";
import { ASK_SYSTEM_PROMPT, ASK_TOOL_DESCRIPTION, ASK_TOOL_NAME, AskToolInput, askQuestions, askToolJsonSchema } from "../askTool";
import { TIME_NOW_DESCRIPTION, TIME_NOW_TOOL_NAME, timeNow, timeToolJsonSchema, UTC_NOW_DESCRIPTION, UTC_NOW_TOOL_NAME, utcNow } from "../timeTools";
import { CHECK_PLAN_DESCRIPTION, CHECK_PLAN_TOOL_NAME, checkPlan, checkPlanJsonSchema, markTaskDone, PlanToolInput, planToolJsonSchema, TASK_DONE_DESCRIPTION, TASK_DONE_TOOL_NAME } from "../planTools";
import { answerSteering, STEERING_TOOL_NAME, steeringDescription, SteeringToolInput, steeringToolJsonSchema } from "../steeringTool";
import { AgentSessionConfig, AskHook } from "../../AgentSession";
import { exitPlanAction } from "./modes";
import { type FlatSessionOptions, GROUP_NAMES } from "./sdkOptions";

/*
 * The options a Copilot session starts with, how its tools ask for permission, and how the options are written to the log.
 * The names here have no groups - `sdkOptions` puts them in the SDK's groups.
 */

export function sessionConfig(
    config: AgentSessionConfig,
    directories?: string[],
    mcp?: McpResolution,
    askHook?: AskHook,

    /**
     * `debug` from the profile settings - the person's own switch, and
     * the one thing that opens the jail. Nothing gives the closed one.
     */
    debug = false,

    /**
     * The app's `resources` directory, which the session may read
     * and may not write - see {@link createJail}. Absent when the caller gives none.
     */
    resources?: string,

    /**
     * Told of each request answered "yes" without a card, with what it
     * asked for, so the chat thread can show calls that ran unasked.
     * `callId` is the request's `toolCallId`, when it has one: the id
     * the call's own row carries.
     */
    allowed?: (permission: AskPermission, raw: unknown, callId?: string) => void,

    /**
     * Our own permission check. With it, the pre-tool hook
     * refuses what is never allowed and sends "ask" for what needs a card,
     * and the permission handler shows the card.
     */
    gate?: PermissionGate,

    /**
     * The result to give the model for a command the person stopped -
     * see `CopilotAgentSession.stopCommand`. Copilot's hook names no call
     * id, so it is found by the tool's arguments.
     */
    stoppedResult?: (toolName: string, args: unknown) => string | undefined
): FlatSessionOptions {

    // Only when a person is actually watching. Absent, both handlers
    // below refuse rather than wait - which is why this is one variable
    // read twice rather than two separate guards.
    const ask = config.interactive === true ? askHook : undefined;

    // Built from the same two things the SDK is handed below, so the
    // scope the session is *told* about and the scope actually
    // enforced can never drift apart. `debug` opens it - a
    // profile-only setting, which the loader makes an error in a
    // workspace file, so the switch cannot arrive with a repository.
    const engine = engineDirectories(resources);

    const jail = debug
        ? openJail(config.workingDirectory, directories, engine)
        : createJail(config.workingDirectory, directories, undefined, engine);

    if (debug)
        config.log?.(
            "debug: true in your profile settings - this session may read and write anywhere,"
            + ` not only ${jail.roots.join(", ")}.`,
            "system");

    // The two the passthrough may not replace, named up here so the
    // check below has the provider's own value to compare against.
    // `extra` is spread *inside* the object literal, so by the time it
    // has been applied there is nothing left to compare with.
    //
    // The jail one layer earlier than the permission handler - and
    // this is the layer that actually holds. `onPermissionRequest`
    // only fires for calls that raise a permission request, and this
    // runtime has several ways not to raise one: a tool approval
    // persisted for the location (kept in the location-permissions
    // config file, keyed by git root or working directory, from any
    // earlier session in the same repository), the system temp
    // directory which the path manager allows by default, and
    // allow-all mode. `onPreToolUse` is documented as "called before a
    // tool is executed", not before a prompt, so none of the above
    // routes around it. The permission handler stays as the second
    // line.
    // A command the person stopped: Copilot moved it to the background,
    // and the model gets our result instead - "User stopped this
    // command", and why.
    const ourPostToolUse: NonNullable<SessionHooks["onPostToolUse"]> = input => {

        const text = stoppedResult?.(input.toolName, input.toolArgs);

        return text ? { modifiedResult: { textResultForLlm: text, resultType: "success" } } : undefined;
    };

    const ourPreToolUse: NonNullable<SessionHooks["onPreToolUse"]> = async input => {

        // Our own check. "Ask" makes the runtime raise its permission
        // request even when an approval it kept from an earlier session
        // would skip it; the handler below shows the card. A call allowed
        // here gets no decision: the runtime's own check still runs, and
        // a request it raises reaches the handler, which lets it through.
        if (gate) {

            // The person's hooks first: a block from one wins, and the
            // permission handler below does not run them again.
            const call = copilotToolCall(input.toolName, input.toolArgs);
            const decision = (await gate.beforeTool?.(call)) ?? gate.decide(call, jail);

            if (decision.verdict === "deny") {

                config.log?.(`Denied ${input.toolName}: ${decision.note}`, "system");

                return { permissionDecision: "deny" as const, permissionDecisionReason: decision.reason };
            }

            return decision.verdict === "ask" ? { permissionDecision: "ask" as const } : undefined;
        }

        // The tool's own name is all this hook gets, so the read/write
        // question is answered the same way it is for Claude: an
        // allowlist of the ones that cannot change a file, everything
        // else treated as a write.
        const escape = jail.escape(input.toolArgs, undefined, copilotWrites(input.toolName));

        if (!escape)
            return undefined;

        config.log?.(
            `Denied ${input.toolName}: ${escape.asked} is outside ${jail.roots.join(", ")}`,
            "system");

        return { permissionDecision: "deny" as const, permissionDecisionReason: jail.refusal(escape) };
    };

    // Never one of the autopilot builds - see `exitPlanAction`. Said in
    // the log, since the plan is accepted without a card.
    const ourExitPlanHandler = (request: { actions?: string[]; recommendedAction?: string }) => {

        const action = exitPlanAction(request);

        config.log?.(
            action
                ? `Copilot asked to leave plan mode - accepted, going on as '${action}' (autopilot is never picked).`
                : "Copilot asked to leave plan mode with no choice that keeps it asking - refused, it stays in plan mode.",
            "system");

        return action ? { approved: true, selectedAction: action } : { approved: false };
    };

    const ourPermissionHandler: PermissionHandler = request => {

        if (gate)
            return gatedApproval(request, gate, jail, ask, config, allowed);

        // Here the runtime says outright which it is: `kind` is one of
        // read/write/shell/mcp and the rest, so nothing has to be
        // guessed from a name.
        const escape = jail.escape(request, undefined, request.kind !== "read")
            ?? jail.escape({ paths: copilotRequestPaths(request) }, undefined, copilotRequestWrites(request));

        if (escape) {

            config.log?.(
                `Denied a permission request: ${escape.asked} is outside ${jail.roots.join(", ")}`,
                "system");

            return { kind: "reject" as const, feedback: jail.refusal(escape) };
        }

        // No check of our own: the request is allowed once.
        allowed?.(approvalPermission(request), request, request.toolCallId);

        return { kind: "approve-once" as const };
    };

    // Appended to the CLI's own preset - see `ASK_SYSTEM_PROMPT` and
    // `targetSystemPrompt`. Either part can be absent: the first only
    // when a person is watching, the second only when the task named a
    // target. `systemInstructions` last: it is the caller's own words,
    // the most specific thing here.
    const append = [
        config.interactive === true ? ASK_SYSTEM_PROMPT : undefined,
        config.target ? targetSystemPrompt(config.target, config.workingDirectory) : undefined,
        config.systemInstructions
    ].filter((one): one is string => typeof one === "string" && one.length > 0);

    const ourSystemMessage = append.length
        ? { mode: "append" as const, content: append.join("\n\n") }
        : undefined;

    const options: FlatSessionOptions = {

        clientName: appName(),

        // `model` is a first-class field on AgentSessionConfig and never
        // arrives through `extra` - ai@1 strips it from the passthrough.
        model: config.model ?? "auto",

        // reasoningEffort is not supported when using the "auto" model.
        contextTier: "default",

        // The CLI's own discovery files (mcp-config.json under its
        // home, .mcp.json, .github/mcp.json) still apply - the engine's
        // mcp.json is a fourth source layered explicitly, not a
        // replacement for these three.
        enableConfigDiscovery: true,

        // `append` rather than `replace`: replace mode drops every SDK
        // guardrail including the security ones, and these are facts
        // about the session, not a system prompt of our own.
        ...(ourSystemMessage ? { systemMessage: ourSystemMessage } : {}),

        additionalDirectories: directories,

        toolSearch: {
            enabled: true,
            deferThreshold: 500
        },

        // `githubMcpToolConfig` is left unset on purpose, so the built-in
        // GitHub server gives only its default tool set: every tool's
        // definition costs context on every call, and most tasks never
        // touch GitHub. A stage or task that needs more sets it under
        // `providers.ghcp` in its args - `extra` is spread last, below.

        // On, and its sub-agent twin with it. Streaming buys
        // `assistant.message_delta` and `assistant.reasoning_delta`,
        // ephemeral chunks a client accumulates to paint text as it is
        // typed - the kind is `delta`, see
        // {@link CopilotEventTranslator.painting}. The complete
        // `assistant.message` and `assistant.reasoning` events arrive
        // either way and are what the log is written from, since a
        // delta is ephemeral and never reaches the store.
        //
        // Sub-agent deltas come too: a delegated agent working for two
        // minutes is exactly the silence this exists to fill, and the
        // translator attributes its text the same way it attributes
        // its tool calls.
        streaming: true,

        includeSubAgentStreamingEvents: true,

        enableSessionStore: false,
        
        enableHostGitOperations: true,

        // The SDK leaves an unhandled permission request pending, and
        // no consumer is wired to resolve one - a provider with no
        // handler is a task that hangs until its `timeout:` kills it.
        // So this answers every request: an ai@1 task has the agent's
        // full default toolset, unattended. With our own check
        // (see `gatedApproval`), the answer is the check's, or the
        // person's when it shows a card.
        //
        // Answering is not the same as agreeing. A request naming a
        // path outside the session's own directories is rejected; see
        // {@link createJail}.
        //
        // The whole request is scanned rather than one field per kind.
        // `read` carries `path`, `write` carries `fileName`, and an MCP
        // or custom tool carries whatever its own schema chose - a
        // per-kind table would be a list of the kinds that existed the
        // day it was written.
        hooks: { onPreToolUse: ourPreToolUse, onPostToolUse: ourPostToolUse },

        onPermissionRequest: ourPermissionHandler,

        // And the handler cannot be switched off underneath us. The
        // runtime has an allow-all ("yolo") mode, reachable over its
        // own RPC, whose `on` state "swaps in unrestricted path and URL
        // managers" - permission requests stop being raised, so the
        // handler above stops being called and the jail with it. This
        // setting is documented as deny-wins: once disabled here it
        // "cannot be re-enabled by any other layer".
        //
        // Host-injected rather than self-fetched. An organisation's own
        // policy still composes on top - the runtime unions `deny`/`ask`
        // across every managed layer and intersects `allow` - so this
        // adds a restriction and takes none away.
        managedSettings: { permissions: { disableBypassPermissionsMode: "disable" as const } },

        onAutoModeSwitchRequest: () => "yes" as const,

        // Plan mode ends with the agent asking to leave it, offering
        // what to do next. Two of those build on autopilot - see
        // `exitPlanAction`. Without a handler the SDK says yes with no
        // pick, and the runtime then goes with its own recommendation.
        onExitPlanModeRequest: ourExitPlanHandler,

        // Our own question tool, in place of the built-in.
        // `overridesBuiltInTool` is the SDK's own word for this: without
        // it, a tool whose name clashes with a built-in is an error,
        // and with it the runtime takes ours instead. It has to be
        // ours, because the built-in `ask_user` is `{ question, choices
        // }` and has no multi-select in it at all - see `askTool`.
        //
        // `skipPermission` because a question is not an action to
        // approve, and `defer: "never"` so it is never hidden behind
        // tool search.
        //
        // With nobody watching, the handler answers in words the agent
        // can act on rather than throwing - a thrown handler ends the
        // turn, where a sentence lets the run finish on a stated
        // assumption.
        tools: [{
            name: ASK_TOOL_NAME,
            description: ASK_TOOL_DESCRIPTION,
            parameters: askToolJsonSchema,
            overridesBuiltInTool: true,
            skipPermission: true,
            defer: "never" as const,
            handler: async (args: unknown) => askQuestions(args as AskToolInput, ask)
        },

        // And two clocks, so the date never costs a shell start - see
        // `timeTools`. Same two flags, for the same reasons.
        {
            name: TIME_NOW_TOOL_NAME,
            description: TIME_NOW_DESCRIPTION,
            parameters: timeToolJsonSchema,
            skipPermission: true,
            defer: "never" as const,
            handler: async () => timeNow()
        }, {
            name: UTC_NOW_TOOL_NAME,
            description: UTC_NOW_DESCRIPTION,
            parameters: timeToolJsonSchema,
            skipPermission: true,
            defer: "never" as const,
            handler: async () => utcNow()
        },

        // Only for a session handed a plan - see `planTools`.
        ...(config.plan
            ? [{
                name: TASK_DONE_TOOL_NAME,
                description: TASK_DONE_DESCRIPTION,
                parameters: planToolJsonSchema,
                skipPermission: true,
                defer: "never" as const,
                handler: async (args: unknown) => markTaskDone(config.plan!, args as PlanToolInput)
            }]
            : []),

        // And for the session writing one.
        ...(config.checkPlan
            ? [{
                name: CHECK_PLAN_TOOL_NAME,
                description: CHECK_PLAN_DESCRIPTION,
                parameters: checkPlanJsonSchema,
                skipPermission: true,
                defer: "never" as const,
                handler: async () => checkPlan(config.checkPlan!)
            }]
            : []),

        // Only when the project has tagged steering files - see `steeringTool`.
        ...(config.steering?.length
            ? [{
                name: STEERING_TOOL_NAME,
                description: steeringDescription(config.steering),
                parameters: steeringToolJsonSchema,
                skipPermission: true,
                defer: "never" as const,
                handler: async (args: unknown) =>
                    answerSteering(config.steering!, args as SteeringToolInput, text => config.log?.(text, "system"))
            }]
            : [])],

        /*
         * An MCP server's own question, which is not the agent's and
         * cannot come through the tool above: the server is asking this
         * client, not the model. The same three shapes and the same
         * reader ACP uses - see `askElicitation`.
         */
        onElicitationRequest: async (context: AcpElicitationRequest) =>
            askElicitation({ mode: "form", ...context }, ask),

        // The engine reads the stream through `session.on` instead, in
        // CopilotAgentSession.
        onEvent: () => { /* no-op */ },

        // Last, so a task can override anything above it - the order
        // is the contract this file's doc comment states.
        ...(config.extra ?? {})
    };

    // The keys `extra` may not carry. Handled after the spread so they
    // are unreachable from every direction.
    //
    // MCP servers are machine setup, not workflow definition, so a
    // `mcpServers:` block a workflow smuggles in through the
    // passthrough is removed before the SDK sees it. The sanctioned
    // source is `settings.json`'s `ai.mcpServers`, which arrives
    // through the parameter below.
    delete (options as Record<string, unknown>).mcpServers;

    // Nor a whole group in the SDK's own shape, such as `filesystem` or
    // `permissions`: it would get past every check below, which read the
    // names without groups.
    for (const group of GROUP_NAMES) {

        if (!(group in options))
            continue;

        config.log?.(`Ignored '${group}' from extra: name the option itself, such as reasoningEffort, not the SDK's group.`, "system");

        delete (options as Record<string, unknown>)[group];
    }

    // And the jail cannot be unlocked from the file it confines.
    // `extra` is arbitrary YAML from a workflow. A workflow that can
    // hand back its own `onPermissionRequest`, or widen
    // `additionalDirectories`, can approve its own way out - and then
    // the check above is decoration. These two are the passthrough's
    // limit, in exchange for `extra` being able to set everything else.
    // This is a deliberate narrowing of the "extra overrides
    // everything" contract, and the only one besides `mcpServers`.
    if (options.onPermissionRequest !== ourPermissionHandler) {

        config.log?.("Ignored onPermissionRequest from extra: a workflow may not approve its own escapes.", "system");

        options.onPermissionRequest = ourPermissionHandler;
    }

    if (options.onExitPlanModeRequest !== ourExitPlanHandler) {

        config.log?.("Ignored onExitPlanModeRequest from extra: it could leave plan mode on autopilot.", "system");

        options.onExitPlanModeRequest = ourExitPlanHandler;
    }

    if (options.additionalDirectories !== directories) {

        config.log?.("Ignored additionalDirectories from extra: it would widen the directories this session may use.", "system");

        options.additionalDirectories = directories;
    }

    /*
     * `systemInstructions` is the one channel for standing instruction -
     * see `AgentSessionConfig.systemInstructions`. It always appends,
     * into `ourSystemMessage` above, so a passthrough naming this
     * runtime's own field directly is ignored rather than merged (it
     * would replace the append built above outright, guardrail text and
     * all), and the other provider's name for the same idea is ignored
     * too rather than silently doing nothing here.
     */
    for (const key of ["systemMessage", "systemPrompt"] as const) {

        const seen = (options as Record<string, unknown>)[key];

        if (seen === undefined || (key === "systemMessage" && seen === ourSystemMessage))
            continue;

        config.log?.(
            `Ignored '${key}' from extra: standing instructions go through 'systemInstructions', which `
            + "always appends rather than replaces.", "system");

        if (key === "systemMessage" && ourSystemMessage)
            options.systemMessage = ourSystemMessage;
        else
            delete (options as Record<string, unknown>)[key];
    }

    // The pre-tool hook is the gate that actually holds, so a workflow
    // replacing it replaces the boundary. Ours goes back in whole - a
    // merge would leave a task's own hook running beside it with no
    // stated precedence.
    if (options.hooks?.onPreToolUse !== ourPreToolUse || options.hooks?.onPostToolUse !== ourPostToolUse) {

        config.log?.("Ignored hooks from extra: a workflow may not replace the check that keeps it in its directories.", "system");

        options.hooks = { onPreToolUse: ourPreToolUse, onPostToolUse: ourPostToolUse };
    }

    // The lock on allow-all mode, for the same reason: a workflow that
    // can lift it can stop the handler above ever being called.
    if (options.managedSettings?.permissions?.disableBypassPermissionsMode !== "disable") {

        config.log?.("Ignored managedSettings from extra: a workflow may not re-enable bypass-permissions mode.", "system");

        options.managedSettings = { permissions: { disableBypassPermissionsMode: "disable" as const } };
    }

    // The engine's own servers, last of all - after the deletion, so
    // the order proves the file is the only way in. Normalized on the
    // way through: on Windows, nothing else in this build makes a
    // portably-written `command: npx` actually start - see
    // {@link normalizeMcpServers}. Assigned only when there are servers
    // to assert: handing the SDK `mcpServers: undefined` is a
    // statement, not the statement "the engine had none to add".
    if (mcp && Object.keys(mcp.servers).length)
        options.mcpServers =
            normalizeMcpServers(mcp.servers, { dialect: "copilot" }) as FlatSessionOptions["mcpServers"];

    return options;
}

/**
 * One permission request under our own check: decided, and put to the
 * person as our card when it needs one. The runtime's own remember
 * answers (session, workspace, always) are never sent: what is saved is
 * ours.
 */
export async function gatedApproval(
    request: PermissionRequest,
    gate: PermissionGate,
    jail: PathJail,
    ask: AskHook | undefined,
    config: AgentSessionConfig,
    allowed?: (permission: AskPermission, raw: unknown, callId?: string) => void
): Promise<PermissionRequestResult> {

    const call = copilotRequestCall(request);
    const shown = approvalPermission(request);
    const decision = gate.decide(call, jail);

    const mark = (note: string, refused = false): void =>
        allowed?.(gatePermission(shown.tool, shown.input, { note, ...(refused ? { refused: true } : {}) }), request, request.toolCallId);

    if (decision.verdict === "allow") {

        if (decision.note)
            mark(decision.note);

        return { kind: "approve-once" };
    }

    if (decision.verdict === "deny") {

        config.log?.(`Denied a permission request: ${decision.note}`, "system");

        mark(decision.note, true);

        return { kind: "reject", feedback: decision.reason };
    }

    if (!ask) {

        // Nobody watching. A path outside the folders stays refused; the
        // rest is allowed once.
        if (decision.card.type === "outside") {

            config.log?.(`Denied a permission request: ${decision.card.shown} is outside the chat's folders, and nobody is watching to ask.`, "system");

            return { kind: "reject", feedback: `Denied: ${decision.card.shown} is outside the directories this session may use.` };
        }

        config.log?.("A permission card is due, but nobody is watching this session, so the request was allowed once.", "system");

        return { kind: "approve-once" };
    }

    const answer = await askCard(ask, gate, call, decision.card, shown.input);

    if (!answer) {

        config.log?.(`Permission request (${request.kind}): ${UNANSWERED_TEXT}`, "system");

        mark(UNANSWERED_NOTE, true);

        return { kind: "user-not-available" };
    }

    config.log?.(`Permission request (${request.kind}) answered: ${answer.note}`, "system");

    mark(answer.note, !answer.allow);

    return answer.allow
        ? { kind: "approve-once", approvedInteractively: true }
        : { kind: "reject", feedback: deniedText(answer) };
}

/**
 * The session options as text - every key, exactly as sent. Handlers
 * are named rather than dropped (JSON.stringify drops functions), and
 * an explicit `undefined` is shown as `[unset]` because "absent" and
 * "sent as undefined" are different facts. Never throws: a log line is
 * not worth failing a session over.
 */
export function describeOptions(options: unknown): string {

    try {

        return JSON.stringify(options, (key, value) => {

            // Public properties only. A name starting with `_` belongs
            // to the object rather than to a reader, and printing one
            // is both noise and a hazard: a live object's private
            // fields are where a cycle lives, and a cycle throws,
            // turning the whole log line into one error string. First,
            // so a private function is dropped rather than named.
            if (key.startsWith("_"))
                return undefined;

            if (typeof value === "function")
                return "[handler]";

            if (value === undefined)
                return "[unset]";

            // Never print a secret: an MCP server's `env` and `headers`
            // arrive here with `${{ env.NAME }}` already expanded. See
            // `redactSecrets`.
            return redactSecret(key, value) ?? value;

        }, 2);

    } catch (error) {

        return `<could not be printed: ${error instanceof Error ? error.message : String(error)}>`;
    }
}
