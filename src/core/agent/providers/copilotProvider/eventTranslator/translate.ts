import { copilotToolCall } from "../../../permissions";
import { copilotCharge } from "../../copilotCharge";
import { COPILOT_TODO_TOOL, planFromTodoChecklist, planText } from "../../../plan";

import type { ModelSpend } from "../../../../models/run";
import { LINE_LIMIT, VALUE_LIMIT, asText, clip, countOf, describeArguments, tokens, toolPath, toolTitle } from "../../describe";
import { AgentEvent, isAskTool } from "../../../AgentSession";
import { agentName, describeOutcome, outcomeText, took } from "../outcomes";
import { copilotContext } from "../usage";
import { describeSpend, type CopilotEventTranslator, type SdkEvent } from "../eventTranslator";

/*
 * One event from the Copilot CLI, turned into the engine's events.
 */

export function translate(translator: CopilotEventTranslator, event: SdkEvent): AgentEvent {

    const data = event.data ?? {};

    switch (event.type) {

        /*
         * The answer being typed. Ephemeral, throttled, and never
         * the record - see {@link painting}.
         */
        case "assistant.message_delta":

            return translator.painting(event, "message");

        case "assistant.reasoning_delta":

            return translator.painting(event, "reasoning");

        case "assistant.message": {

            const text = asText(data.content);

            // The complete message is the record and it lands whole,
            // so whatever was being painted for this speaker is
            // finished with.
            translator.streamed.delete(translator.bufferKey(event, "message"));

            return text
                ? { ...translator.common(event), kind: "message", text }
                : { ...translator.common(event), kind: "other" };
        }

        /*
         * The model's thinking. Not folded into `message`: a phase
         * records its closing message as what it produced, and "let
         * me check whether the file exists" is not that. It is still
         * the most useful thing in a log when a run goes somewhere
         * unexpected.
         */
        case "assistant.reasoning": {

            const text = asText(data.content);

            translator.streamed.delete(translator.bufferKey(event, "reasoning"));

            return text
                ? { ...translator.common(event), kind: "reasoning", text }
                : { ...translator.common(event), kind: "other" };
        }

        case "tool.execution_start": {

            const named = asText(data.toolName);
            const callId = asText(data.toolCallId);
            const args = data.arguments;

            // The shell driver's own rendering of the command - the
            // text that actually runs, with a redundant leading `cd`
            // removed. Preferred over the raw arguments for exactly
            // that reason.
            const shell = data.shellToolInfo as { displayCommand?: string } | undefined;

            const described = shell?.displayCommand
                ? clip(shell.displayCommand, VALUE_LIMIT)
                : describeArguments(args);

            // Which MCP server a tool came from is invisible in its
            // name, and it is the first thing anyone asks when a
            // tool behaves unlike the built-in of the same name.
            const server = asText(data.mcpServerName);

            // A server tool that said why it was called is titled by
            // that reason instead of by its own name - see `toolTitle`.
            // A shell call is titled by the same cleaned-up command
            // the row's detail shows, not the raw argument.
            const titled = shell?.displayCommand && args && typeof args === "object"
                ? { ...args as Record<string, unknown>, command: shell.displayCommand }
                : args;

            const tool = toolTitle(named, titled, server);

            // The server tag is dropped when the title already opens
            // with it, which is every call `toolTitle` renamed.
            const detail = server && !tool.startsWith(`${server}/`)
                ? described ? `[${server}] ${described}` : `[${server}]`
                : described;

            // The agent asking is drawn as a question, not as a
            // tool call - see `isAskTool`. Our `ask_user` is a real
            // tool here, so its call does reach the event stream and
            // this is what keeps the same question from being drawn
            // twice: once as the card, once as a row.
            const silent = isAskTool(named);

            if (callId) {

                translator.calls.set(callId, { tool, started: Date.now(), silent, name: named, args });
                translator.live.start(callId);
            }

            if (silent)
                return { ...translator.common(event), kind: "other" };

            // The to-do tool: the plan strip shows what it does, so it
            // is not drawn as a tool call. Still logged, as a notice.
            // The plan itself goes out when the call succeeds.
            if (named === COPILOT_TODO_TOOL) {

                if (callId)
                    translator.calls.set(callId, { tool, started: Date.now(), silent: true, todos: args ?? {} });

                return { ...translator.common(event), kind: "notice", text: `${named}: ${JSON.stringify(args ?? {})}` };
            }

            const path = toolPath(args);

            return {
                ...translator.common(event),
                kind: "tool.start",
                tool,
                ...(named ? { toolName: named } : {}),
                ...(callId ? { callId } : {}),
                ...(detail ? { detail } : {}),
                ...(path ? { path } : {}),
                call: JSON.stringify(data),

                // The same cleaned-up command the title shows.
                ...(titled !== undefined ? { wholeInput: titled } : {})
            };
        }

        /*
         * A running tool's output, a piece at a time - what a shell
         * command is printing while it still runs.
         */
        case "tool.execution_partial_result":

            return translator.printing(event, data);

        /*
         * An MCP server saying how far along it is. Rare, and the
         * only sign of life during a tool call that takes minutes.
         */
        case "tool.execution_progress": {

            const progress = asText(data.progressMessage);

            if (!progress)
                return { ...translator.common(event), kind: "other" };

            const tool = translator.calls.get(asText(data.toolCallId))?.tool;

            // A heartbeat, arriving as often as the server cares
            // to send one - one live line, not a queue of them.
            return {
                ...translator.common(event),
                kind: "notice",
                text: tool ? `${tool}: ${progress}` : progress,
                progress: true
            };
        }

        case "tool.execution_complete": {

            const callId = asText(data.toolCallId);
            const call = callId ? translator.calls.get(callId) : undefined;

            if (callId) {

                translator.calls.delete(callId);
                translator.live.end(callId);
            }

            // The to-do tool's result: the checklist it was given, as
            // the plan, once the CLI took it.
            if (call?.todos !== undefined) {

                const plan = data.success === false ? undefined : planFromTodoChecklist(call.todos);

                if (plan)
                    return { ...translator.common(event), kind: "notice", text: planText(plan), plan };

                const detail = describeOutcome(data);

                return {
                    ...translator.common(event),
                    kind: "notice",
                    text: `${COPILOT_TODO_TOOL} failed${detail ? `: ${detail}` : "."}`
                };
            }

            // The other half of the question's own pair.
            if (call?.silent)
                return { ...translator.common(event), kind: "other" };

            // The started event's name first. `toolDescription` is
            // only populated for MCP tools, and is the fallback for
            // a completion whose start was never seen - a session
            // resumed mid-call, say.
            const tool = call?.tool
                || asText((data.toolDescription as { name?: string } | undefined)?.name);

            const detail = describeOutcome(data);
            const whole = outcomeText(data);

            if (call?.name !== undefined)
                translator.ended?.(copilotToolCall(call.name, call.args), data.success === false ? "failed" : "done");

            return {
                ...translator.common(event),
                kind: "tool.end",
                ...(callId ? { callId } : {}),
                tool,
                ...(typeof data.success === "boolean" ? { success: data.success } : {}),
                ...(detail ? { detail } : {}),
                ...(call ? { ms: Date.now() - call.started } : {}),
                ...(whole ? { wholeOutput: whole } : {})
            };
        }

        case "subagent.started": {

            const name = agentName(data);

            // Registered here, because this is the only event that
            // ever states the name - every bridged event after it
            // carries the instance id and nothing else.
            for (const key of [event.agentId, asText(data.toolCallId)])
                if (key)
                    translator.agents.set(key, name);

            const description = asText(data.agentDescription);
            const model = asText(data.model);

            return translator.about(event,
                `Sub-agent ${name} started`
                    + (description ? `: ${clip(description, VALUE_LIMIT)}` : "")
                    + (model ? ` (model ${model})` : ""));
        }

        case "subagent.completed": {

            const name = agentName(data);

            const stats = [
                countOf(data.totalToolCalls, "tool call"),
                typeof data.totalTokens === "number" ? `${tokens(data.totalTokens)} tokens` : "",
                typeof data.durationMs === "number" ? took(data.durationMs) : ""
            ].filter(Boolean);

            translator.forget(event, data);

            return translator.about(event,
                `Sub-agent ${name} ${data.cancelled ? "was cancelled" : "finished"}`
                    + (stats.length ? ` - ${stats.join(", ")}` : ""));
        }

        /*
         * An error, not a notice: a delegated agent that failed did
         * not do the work the main agent believes it did. It does
         * not fail the task - the main agent gets the failure back
         * as a tool result and decides for itself what to do.
         */
        case "subagent.failed": {

            const name = agentName(data);

            translator.forget(event, data);

            return {
                name: event.type,
                raw: event,
                kind: "error",
                message: `Sub-agent ${name} failed: `
                    + (asText(data.error) || "no reason given.")
            };
        }

        case "subagent.selected":

            return translator.about(event,
                `Custom agent ${agentName(data)} selected `
                    + `(${Array.isArray(data.tools) ? `${data.tools.length} tools` : "all tools"}).`);

        case "subagent.deselected":

            return translator.about(event, "Custom agent deselected - back to the default agent.");

        /*
         * The runtime's own timeline messages. Both are written to
         * be read by a person and categorised by the CLI itself, so
         * they pass through with their category rather than being
         * re-worded here.
         */
        case "session.info":
        case "session.warning": {

            const message = asText(data.message);

            if (!message)
                return { ...translator.common(event), kind: "other" };

            const category = asText(data.infoType) || asText(data.warningType);
            const tip = asText(data.tip);

            return {
                ...translator.common(event),
                kind: "notice",
                text: (category ? `${category}: ` : "") + message + (tip ? ` (${tip})` : "")
            };
        }

        /*
         * Compaction explains behaviour nothing else in the log can:
         * an agent that suddenly forgets what it was told forty
         * turns ago was compacted, and without this line that reads
         * as the model losing the plot.
         */
        case "session.compaction_start":

            return {
                ...translator.common(event),
                kind: "notice",
                text: "Compacting the conversation"
                    + (typeof data.currentTokens === "number"
                        ? ` (${tokens(data.currentTokens)} tokens`
                            + (typeof data.tokenLimit === "number"
                                ? ` of ${tokens(data.tokenLimit)}`
                                : "")
                            + ")"
                        : "")
                    + "."
            };

        case "session.compaction_complete": {

            if (data.success === false)
                return {
                    ...translator.common(event),
                    kind: "error",
                    message: `Compaction failed: ${asText(data.error) || "no reason given."}`
                };

            const removed = [
                countOf(data.messagesRemoved, "message"),
                typeof data.tokensRemoved === "number" && data.tokensRemoved > 0 ? `${tokens(data.tokensRemoved)} tokens` : ""
            ].filter(Boolean);

            // A short chat's summary can be longer than what it
            // replaced - the count removed is then negative.
            const grew = typeof data.tokensRemoved === "number" && data.tokensRemoved < 0
                ? ` The summary is ${tokens(-data.tokensRemoved)} tokens longer than what it replaced.`
                : "";

            return {
                ...translator.common(event),
                kind: "notice",
                text: "Conversation compacted"
                    + (removed.length ? ` - ${removed.join(", ")} removed.` : ".")
                    + grew,
                compaction: {}
            };
        }

        /*
         * Copilot's own short name for the conversation, made from
         * the first message. Carried as `title`, so the chat history
         * names the row with it instead of the prompt's first words.
         */
        case "session.title_changed": {

            const title = asText(data.title).trim();

            return title
                ? { ...translator.common(event), kind: "notice", progress: true, text: `Title: ${title}`, title }
                : { ...translator.common(event), kind: "other" };
        }

        /*
         * A server that drops out mid-run takes its tools with it,
         * and the only other symptom is an agent that stops being
         * able to do something it did a minute ago.
         */
        case "session.mcp_server_status_changed":

            return {
                ...translator.common(event),
                kind: "notice",
                text: `MCP server ${asText(data.serverName) || "(unnamed)"}: `
                    + (asText(data.status) || "status changed")
                    + (asText(data.error) ? ` - ${clip(asText(data.error), VALUE_LIMIT)}` : "")
            };

        /*
         * A failed API call the CLI will usually retry by itself.
         * Worth a line because the retry is invisible otherwise - a
         * turn that takes four minutes with nothing in the log looks
         * like a hang.
         */
        case "model.call_failure": {

            const reason = asText(data.errorMessage)
                || asText(data.errorCode)
                || asText(data.failureKind);

            const model = asText(data.model);

            return {
                ...translator.common(event),
                kind: "notice",
                text: `Model call failed${model ? ` (${model})` : ""}`
                    + (reason ? `: ${clip(reason, VALUE_LIMIT)}` : ".")
            };
        }

        /*
         * The turn's bill, one line per API call - and the only
         * place the model that actually ran is named when the
         * session was started on `auto`.
         */
        case "assistant.usage": {

            const bill = [
                typeof data.inputTokens === "number" ? `${tokens(data.inputTokens)} in` : "",
                typeof data.outputTokens === "number" ? `${tokens(data.outputTokens)} out` : "",
                typeof data.reasoningTokens === "number" && data.reasoningTokens
                    ? `${tokens(data.reasoningTokens)} reasoning`
                    : "",
                typeof data.duration === "number" ? took(data.duration) : ""
            ].filter(Boolean);

            const finish = asText(data.finishReason);

            // What the call charged, in whichever units the account
            // is billed in - see {@link copilotCharge}.
            const cost = copilotCharge(data, translator.hidePremiumRequests);

            const model = asText(data.model);

            // One call is one model, so the split is the call
            // itself. With `model: auto` this event is the only
            // place the model that really ran is named.
            const models: ModelSpend[] = model
                ? [{
                    model,
                    ...(cost.length ? { cost } : {}),

                    // Cache reads and writes are already inside
                    // `inputTokens` - a saved session's totals show
                    // 36,445 as 4 plain + 26,242 read + 10,199 written.
                    inputTokens: typeof data.inputTokens === "number" ? data.inputTokens : 0,
                    outputTokens: typeof data.outputTokens === "number" ? data.outputTokens : 0,
                    ...(typeof data.cacheReadTokens === "number" && data.cacheReadTokens > 0
                        ? { cachedTokens: data.cacheReadTokens }
                        : {})
                }]
                : [];

            return {
                ...translator.common(event),
                kind: "notice",
                text: `Model call ${model || "(unnamed)"}`
                    + (bill.length ? ` - ${bill.join(", ")}` : "")
                    + (cost.length ? ` - ${cost.map(describeSpend).join(", ")}` : "")
                    + (finish && finish !== "stop" ? ` [${finish}]` : ""),
                ...(cost.length ? { cost } : {}),
                ...(models.length ? { models } : {}),

                // One event is one model call.
                calls: 1
            };
        }

        /*
         * How full the context window is. Sent by the CLI on its own
         * as the conversation grows, with three buckets - system
         * prompt, tool definitions, conversation - which is the
         * breakdown a meter's hover shows. A heartbeat, so it
         * replaces the last one rather than stacking up.
         */
        case "session.usage_info": {

            const context = copilotContext(data);

            if (!context)
                return { ...translator.common(event), kind: "other" };

            return {
                ...translator.common(event),
                kind: "notice",
                progress: true,
                text: `Context ${Math.round((context.used / context.size) * 100)}% of ${tokens(context.size)} tokens used`,
                context
            };
        }

        /*
         * Tool search is on for this provider, so the agent starts
         * with most tools deferred and activates them as it goes.
         * Which ones it reached for says what it thinks it is doing.
         */
        case "tool_search.activated": {

            const names = Array.isArray(data.toolNames) ? data.toolNames.map(asText) : [];

            return {
                ...translator.common(event),
                kind: "notice",
                text: `Tool search (${asText(data.strategy) || "unknown"}) activated `
                    + `${names.length} tool(s)`
                    + (names.length ? `: ${clip(names.join(", "), LINE_LIMIT)}` : "")
            };
        }

        case "session.plan_changed":

            return {
                ...translator.common(event),
                kind: "notice",
                text: `Plan file ${asText(data.operation) || "changed"}.`
            };

        case "session.idle":

            // A sub-agent going quiet is not the conversation going
            // quiet: `agentId` marks events bridged up from a
            // delegated agent, and an "idle" from one of those would
            // flip this session's state - and AgentSessions'
            // `untilIdle` policy - while the main agent is still
            // mid-turn. Only the main agent's own idle counts.
            return event.agentId
                ? { ...translator.common(event), kind: "other" }
                : { ...translator.common(event), kind: "idle" };

        case "session.error":

            return {
                ...translator.common(event),
                kind: "error",
                message: asText(data.message) || "The session reported an error."
            };

        default:

            return { ...translator.common(event), kind: "other" };
    }
}
