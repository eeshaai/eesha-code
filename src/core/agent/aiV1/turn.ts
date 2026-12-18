import { PluginContext } from "../../plugins/Plugin";
import { AgentProviders } from "../AgentProvider";
import { AgentEvent, AgentMessage, AgentSession, describeEvent, isMutatingTool, type AgentEventLine } from "../AgentSession";
import type { LogMeta } from "../../models/run";
import type { AgentInputs, AgentPluginDeps } from "./index";

/*
 * One turn and what it leaves: retries past passing provider failures, what the session's events taught, preparing the provider, and error details.
 */

/**
 * Failures worth one more try: the provider's service saying come back,
 * not the turn being wrong. Matched on the error's text because that is
 * the one shape both providers share. Everything else (auth, a session
 * that ended, the idle backstop, a model refusal) is fatal on the first
 * strike.
 */
export const TRANSIENT_ERROR =
    /overloaded|rate.?limit|too many requests|service unavailable|internal server error|\b(?:429|502|503|529)\b/i;

/** Extra attempts a transient failure gets, and the pause before each. */
export const TRANSIENT_RETRIES = 2;

export const TRANSIENT_BACKOFF_MS = [5_000, 15_000];

/**
 * One turn, retried past transient provider failures.
 *
 * An error ends its turn cleanly and the session stays alive, so a
 * re-send is an ordinary next turn with the same message. Bounded,
 * backed off, and logged: a run record must show the retries, and
 * failing a late stage on a retryable blip would force the person back
 * through approvals they already gave.
 */
export async function sendAndWaitWithRetries(
    session: AgentSession,
    message: AgentMessage,
    ctx: PluginContext,
    timeoutMs?: number | null
): Promise<void> {

    for (let attempt = 1; ; attempt++) {

        try {

            await session.sendAndWait(message, timeoutMs);

            return;

        } catch (error) {

            const text = error instanceof Error ? error.message : String(error);

            // A Stop is never retried; the error in hand is likely the
            // abort itself.
            if (!TRANSIENT_ERROR.test(text) || attempt > TRANSIENT_RETRIES || ctx.cancelled)
                throw error;

            const wait = TRANSIENT_BACKOFF_MS[attempt - 1] ?? TRANSIENT_BACKOFF_MS[TRANSIENT_BACKOFF_MS.length - 1];

            ctx.log(
                `The provider hit a transient error, retrying in ${Math.round(wait / 1000)}s `
                + `(retry ${attempt} of ${TRANSIENT_RETRIES}): ${text}`,
                "system");

            // Stop ends the pause at once.
            await new Promise<void>(resolve => {

                const timer = setTimeout(resolve, wait);

                ctx.onCancel(() => {

                    clearTimeout(timer);
                    resolve();
                });
            });

            if (ctx.cancelled)
                throw error;
        }
    }
}

/**
 * What the task learned by watching the session's events. Deciding what
 * an event means to a workflow task (which line is worth logging, which
 * tool call counts as a file changed) belongs here, not in the provider.
 */
export function collect(
    session: AgentSession,
    ctx: PluginContext
): { readonly messages: string[]; readonly files: string[]; stop(): void } {

    const messages: string[] = [];
    const files = new Set<string>();

    const stop = session.on((event: AgentEvent) => {

        // Only the main agent's prose is the phase's answer. A
        // sub-agent's closing line must not become the task's summary.
        if (event.kind === "message" && !event.agent)
            messages.push(event.text);

        // Read-only tool calls (view, list, grep) carry a path too.
        if ((event.kind === "tool.start" || event.kind === "tool.update") && event.path && isMutatingTool(event.tool))
            files.add(event.path);

        // `describeEvent` decides whether there is a line and what it
        // says, the same as every other surface.
        const line = describeEvent(event);

        if (line)
            // Passed as parts with a kind, so a surface can draw prose,
            // thinking and tool calls differently without parsing text.
            ctx.log(line.text, line.stream, lineMeta(line));
    });

    return {
        get messages() { return messages; },
        get files() { return [...files]; },
        stop
    };
}

/**
 * A described event's parts, as the log meta every surface reads - the
 * same for a turn and for work outside one, such as the Compact button.
 */
export function lineMeta(line: AgentEventLine): LogMeta {

    return {
        kind: line.kind,
        agent: line.agent,
        tool: line.tool,
        callId: line.callId,
        detail: line.detail,
        ok: line.ok,
        ms: line.ms,
        liveOutput: line.liveOutput,
        linesCut: line.linesCut,
        progress: line.progress,
    
        // A tool call's whole input and output. Only when there
        // is one: the page's writer keeps them short (see
        // `keepToolTexts`), and looks for these two keys.
        ...(line.wholeInput !== undefined ? { wholeInput: line.wholeInput } : {}),
        ...(line.wholeOutput !== undefined ? { wholeOutput: line.wholeOutput } : {}),
    
        // What the turn charged and how full the window is.
        cost: line.cost,
        models: line.models,
        calls: line.calls,
        context: line.context,
        account: line.account,
        mcp: line.mcp,
        title: line.title,
    
        // The agent's plan, for the chat's plan strip.
        plan: line.plan,
    
        // A question's parts, so a surface can draw it and reply.
        askId: line.askId,
        prompt: line.prompt,
        options: line.options,
        multi: line.multi,
        permission: line.permission,
    
        // A streaming delta's parts.
        channel: line.channel,
        ephemeral: line.ephemeral
    };
}

/**
 * Resolves the provider before a session starts. Returns the reason
 * instead of throwing, so a configuration error (unregistered provider,
 * or one that cannot be built) reads as one rather than as an agent that
 * could not finish.
 */
export async function prepare(deps: AgentPluginDeps, args: AgentInputs): Promise<
    | { message: string }
    | { provider: Awaited<ReturnType<AgentProviders["get"]>> }> {

    // The task's own choice, then the host's default. An unknown name
    // fails with the list of registered ids.
    const providerId = args.provider ?? deps.provider;

    try {

        return { provider: await deps.providers.get(providerId) };

    } catch (error) {

        return { message: error instanceof Error ? error.message : String(error) };
    }
}

/**
 * Name, message, extra properties (status codes, response bodies), the
 * stack, and the same again for every link of the `cause` chain.
 */
export function errorDetail(error: unknown): string {

    const parts: string[] = [];

    let current: unknown = error;

    for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {

        if (depth > 0)
            parts.push("Caused by:");

        if (!(current instanceof Error)) {

            parts.push(asText(current));
            break;
        }

        parts.push(`${current.name}: ${current.message}`);

        const extras = Object.entries(current as unknown as Record<string, unknown>)
            .filter(([key]) => key !== "message" && key !== "stack" && key !== "cause");

        if (extras.length)
            parts.push(asText(Object.fromEntries(extras)));

        if (current.stack)
            parts.push(current.stack);

        current = (current as { cause?: unknown }).cause;
    }

    return parts.join("\n");
}

export function asText(value: unknown): string {

    try {

        return typeof value === "string" ? value : JSON.stringify(value, null, 2);

    } catch {

        return String(value);
    }
}
