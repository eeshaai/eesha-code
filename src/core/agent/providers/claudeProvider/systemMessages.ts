import { AgentEvent, describeDuration, isAskTool } from "../../AgentSession";
import { LINE_LIMIT, VALUE_LIMIT, asText, clip, countOf, tokens } from "../describe";
import type { Sdk } from "./claudeSdk";
import { claudeMcpText, name, taskTitle, type ClaudeEventTranslator } from "./eventTranslator";

/*
 * Turning the SDK's system messages into Eesha events.
 */

/** The runtime's own notices. */
export function system(translator: ClaudeEventTranslator, message: Sdk<"system">): AgentEvent[] {

    switch (message.subtype) {

        /*
         * Names the credential the session resolved, and any MCP
         * server that failed to connect. Neither is visible
         * anywhere else.
         */
        case "init": {

            const servers = (message.mcp_servers ?? [])
                .filter(server => asText(server.status) && server.status !== "connected")
                .map(server => `${asText(server.name) || "(unnamed)"} (${asText(server.status)})`);

            /*
             * Whether the agent can ask a person anything. A missing
             * `ask_user` is a wiring fault whose symptom (questions
             * written as prose, then stopping) looks like a prompt
             * problem. Named when present too, so "the tool was there
             * and it still did not ask" is answerable from the log.
             */
            const asking = (message.tools ?? []).find(name => isAskTool(asText(name)));

            // Every MCP server on one line, in the same form as the
            // Copilot and Kiro runtimes' - and only when it changed,
            // since `init` comes again on a resume.
            const mcp = claudeMcpText(message.mcp_servers);
            const mcpLine = mcp && mcp !== translator.mcpShown ? [translator.notice(message, mcp)] : [];

            if (mcp)
                translator.mcpShown = mcp;

            return [translator.notice(message,
                `Claude session ${asText(message.session_id)}: `
                + `model=${asText(message.model) || "(default)"} `
                + `apiKeySource=${asText(message.apiKeySource) || "(none)"} `
                + (asking
                    ? `ask tool=${asking}`
                    : "ask tool=MISSING - this agent cannot put a question to anyone")
                + (servers.length ? ` - MCP servers not connected: ${servers.join(", ")}` : "")), ...mcpLine];
        }

        /*
         * An agent that forgets what it was told forty turns ago was
         * compacted; without this line that looks like the model
         * failing.
         */
        case "compact_boundary": {

            const meta = message.compact_metadata ?? {};

            const sizes = [
                typeof meta.pre_tokens === "number" ? `${tokens(meta.pre_tokens)} before` : "",
                typeof meta.post_tokens === "number" ? `${tokens(meta.post_tokens)} after` : ""
            ].filter(Boolean);

            return [{
                ...translator.notice(message,
                    `Conversation compacted (${asText(meta.trigger) || "auto"})`
                    + (sizes.length ? ` - ${sizes.join(", ")}.` : ".")),
                compaction: {}
            } as AgentEvent];
        }

        /*
         * A retry the SDK does by itself. Without this line a turn
         * that takes four minutes looks like a hang.
         */
        case "api_retry":

            return [translator.notice(message,
                `Retrying the API call (attempt ${message.attempt ?? "?"} of `
                + `${message.max_retries ?? "?"})`
                + (message.error_status ? `, status ${message.error_status}` : "")
                + (asText(message.error) ? `: ${asText(message.error)}` : "")
                + (typeof message.retry_delay_ms === "number"
                    ? ` - waiting ${describeDuration(message.retry_delay_ms)}.`
                    : "."))];

        /*
         * The Task tool's sub-agents, which the SDK calls tasks. A
         * shell command Claude runs is a task too, of type
         * "local_bash", and is no sub-agent.
         */
        case "task_started": {

            const label = asText(message.subagent_type)
                || asText(message.task_type)
                || "sub-agent";

            const shell = !asText(message.subagent_type) && asText(message.task_type) === "local_bash";

            for (const key of [asText(message.task_id), asText(message.tool_use_id)])
                if (key)
                    translator.agents.set(key, { label, shell });

            const where = message.is_backgrounded ? " in the background" : "";

            const depth = typeof message.spawn_depth === "number" && message.spawn_depth > 1
                ? ` at depth ${message.spawn_depth}`
                : "";

            return [translator.about(message,
                `${taskTitle(label, shell)} started${where}${depth}`
                + (asText(message.description)
                    ? `: ${clip(asText(message.description), VALUE_LIMIT)}`
                    : ""))];
        }

        /*
         * The AI-written `summary` needs `agentProgressSummaries`,
         * which costs money and is off. The counters and the last
         * tool name arrive either way.
         */
        case "task_progress": {

            const title = translator.agentTitle(message);

            const progress = [
                countOf(message.usage?.tool_uses, "tool call"),
                typeof message.usage?.total_tokens === "number"
                    ? `${tokens(message.usage.total_tokens)} tokens`
                    : "",
                asText(message.last_tool_name) ? `last ${asText(message.last_tool_name)}` : ""
            ].filter(Boolean);

            // A heartbeat. The log takes every one; a surface
            // drawing a conversation replaces the last one.
            return [translator.about(message,
                `${title}: `
                + (asText(message.summary)
                    ? clip(asText(message.summary), VALUE_LIMIT)
                    : clip(asText(message.description), VALUE_LIMIT) || "working")
                + (progress.length ? ` (${progress.join(", ")})` : ""),
                true)];
        }

        case "task_notification": {

            const title = translator.agentTitle(message);

            const stats = [
                countOf(message.usage?.tool_uses, "tool call"),
                typeof message.usage?.total_tokens === "number"
                    ? `${tokens(message.usage.total_tokens)} tokens`
                    : "",
                typeof message.usage?.duration_ms === "number"
                    ? describeDuration(message.usage.duration_ms)
                    : ""
            ].filter(Boolean);

            translator.forget(message);

            const line = `${title} ${asText(message.status) || "finished"}`
                + (stats.length ? ` - ${stats.join(", ")}` : "")
                + (asText(message.summary) ? `: ${clip(asText(message.summary), VALUE_LIMIT)}` : "");

            // A failed sub-agent does not fail the task: the main
            // agent gets the failure back as a tool result and
            // decides what to do.
            return [message.status === "failed"
                ? { name: name(message), raw: message, kind: "error", message: line }
                : translator.about(message, line)];
        }

        /* Only the transitions worth a line: a status change, or a failure. */
        case "task_updated": {

            const patch = message.patch ?? {};

            if (!patch.status && !patch.error)
                return [translator.other(message)];

            return [translator.about(message,
                `${translator.agentTitle(message)} is now ${patch.status ?? "in trouble"}`
                + (patch.error ? `: ${clip(patch.error, VALUE_LIMIT)}` : "."))];
        }

        /*
         * A denial means something other than the jail refused: a
         * hook, a managed policy, a sandbox. Must not be silent.
         */
        case "permission_denied": {

            const denial = message as unknown as {
                tool_name?: string;
                message?: string;
                decision_reason?: string;
            };

            return [translator.notice(message,
                `Permission denied for ${asText(denial.tool_name) || "a tool"}`
                + (asText(denial.message) || asText(denial.decision_reason)
                    ? `: ${clip(asText(denial.message) || asText(denial.decision_reason), VALUE_LIMIT)}`
                    : "."))];
        }

        /* The CLI's own advice to whoever is watching. */
        case "informational":

            return asText(message.content)
                ? [translator.notice(message,
                    `${asText(message.level) || "info"}: `
                    + clip(asText(message.content), LINE_LIMIT))]
                : [translator.other(message)];

        case "notification":

            return asText(message.text)
                ? [translator.notice(message, clip(asText(message.text), LINE_LIMIT))]
                : [translator.other(message)];

        /* `requesting` fires on every API call and is dropped; compaction is kept. */
        case "status":

            if (message.status === "compacting")
                return [translator.notice(message, "Compacting the conversation...")];

            if (message.compact_result)
                return [translator.notice(message,
                    `Compaction ${message.compact_result}`
                    + (asText(message.compact_error)
                        ? `: ${clip(asText(message.compact_error), VALUE_LIMIT)}`
                        : "."))];

            return [translator.other(message)];

        /* A refusal ends the turn, and nothing else says why. */
        case "model_refusal_fallback":

            return [translator.notice(message,
                `${asText(message.original_model) || "The model"} refused - falling back to `
                + `${asText(message.fallback_model) || "another model"}`
                + (asText(message.api_refusal_explanation)
                    ? `: ${clip(asText(message.api_refusal_explanation), VALUE_LIMIT)}`
                    : "."))];

        case "model_refusal_no_fallback":

            return [{
                ...translator.common(message),
                kind: "error",
                message: `${asText(message.original_model) || "The model"} refused and there is `
                    + "no fallback"
                    + (asText(message.api_refusal_explanation)
                        ? `: ${clip(asText(message.api_refusal_explanation), VALUE_LIMIT)}`
                        : ".")
            }];

        /*
         * Hooks are the user's own code inside the turn. Only
         * `hook_progress` arrives without `includeHookEvents`; the
         * other two are handled so a task can turn that option on
         * through `extra:`.
         */
        case "hook_started":

            return [translator.notice(message,
                `Hook ${asText(message.hook_name) || "(unnamed)"} started `
                + `on ${asText(message.hook_event) || "an event"}.`)];

        case "hook_progress":

            return [translator.notice(message,
                `Hook ${asText(message.hook_name) || "(unnamed)"} is still running.`)];

        case "hook_response":

            return [translator.notice(message,
                `Hook ${asText(message.hook_name) || "(unnamed)"} `
                + `${asText(message.outcome) || "finished"}`
                + (typeof message.exit_code === "number" ? ` (exit ${message.exit_code})` : "")
                + (asText(message.stderr) ? `: ${clip(asText(message.stderr), VALUE_LIMIT)}` : "."))];

        /* What the agent was reminded of before it started. */
        case "memory_recall": {

            const paths = (message.memories ?? []).map(memory => asText(memory.path)).filter(Boolean);

            return paths.length
                ? [translator.notice(message,
                    `Recalled ${paths.length} memory file(s): `
                    + clip(paths.join(", "), LINE_LIMIT))]
                : [translator.other(message)];
        }

        case "local_command_output":

            return asText(message.content)
                ? [translator.notice(message, clip(asText(message.content), LINE_LIMIT))]
                : [translator.other(message)];

        /* The SDK's own words: transcript data was dropped. */
        case "mirror_error":

            return [{
                ...translator.common(message),
                kind: "error",
                message: `The session transcript could not be written: `
                    + `${asText(message.error) || "no reason given."}`
            }];

        default:

            return [translator.other(message)];
    }
}
