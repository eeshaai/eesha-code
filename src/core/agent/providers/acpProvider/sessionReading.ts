import { commandsFrom, keepCommandList, offeredCommands } from "../../commandListFile";
import { AcpPermissionToolCall } from "../acpApproval";
import { acpCall } from "../../permissions";
import { asText } from "../describe";
import { AgentEvent } from "../../AgentSession";
import { MAIN_SPEAKER } from "./eventTranslator";
import { PROMPT, type AcpSessionMessage, type AcpSessionUpdate } from "./acpSdk";
import { withLiveOutput, withToolName } from "./toolUpdates";
import { AFTER_TURN_TIMEOUT_MS, CALL_INPUT_WAIT_MS, STOP_READ_WAIT_MS, withTimeout, type AcpAgentSession } from "./agentSession";
import { guard } from "./sessionGuard";
import { AUTH_STATUS, AUTH_STATUS_TIMEOUT_MS, authStatusAccount, authStatusNotice } from "../acpAuthStatus";

/*
 * Reading what the agent sends during a session, and passing it on as events.
 */

/** Keeps what a tool call update says about its input, and wakes anyone waiting on it. */
export function noteCallInput(session: AcpAgentSession, update: AcpSessionUpdate): void {

    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")
        return;

    const id = asText(update.toolCallId);

    if (!id)
        return;

    const known = session.callInputs.get(id) ?? {};
    const seen: AcpPermissionToolCall = { ...known, toolCallId: id };

    if (typeof update.title === "string" && update.title)
        seen.title = update.title;

    if (typeof update.kind === "string" && update.kind)
        seen.kind = update.kind;

    if (Array.isArray(update.locations) && update.locations.length)
        seen.locations = update.locations as { path: string }[];

    if (update.rawInput !== undefined && update.rawInput !== null)
        seen.rawInput = update.rawInput;

    session.callInputs.set(id, seen);

    for (const wake of session.callWaiters.get(id) ?? [])
        wake();

    session.callWaiters.delete(id);
}

/**
 * A permission request's tool call with the paths and input its own
 * `tool_call` carried. Kiro v3 sends a request with the title alone
 * ("Write File") - no path, no input - so without this the card could
 * not say which file, and the folder boundary had no path to check.
 *
 * The request can arrive before the update that describes the call
 * has been read off the queue, so this waits for it - briefly: a call
 * the agent never described is judged on what the request says.
 */
export async function withCallInput(session: AcpAgentSession, toolCall: AcpPermissionToolCall | undefined, waitMs = CALL_INPUT_WAIT_MS): Promise<AcpPermissionToolCall | undefined> {

    const id = toolCall?.toolCallId;

    if (!toolCall || !id)
        return toolCall;

    if (!session.callInputs.has(id))
        await new Promise<void>(resolve => {

            const timer = setTimeout(done, waitMs);

            function done() {

                clearTimeout(timer);
                resolve();
            }

            session.callWaiters.set(id, [...(session.callWaiters.get(id) ?? []), done]);
        });

    const known = session.callInputs.get(id);

    if (!known)
        return toolCall;

    // The request's own fields win where it has them.
    return {
        ...known,
        ...Object.fromEntries(Object.entries(toolCall).filter(([, value]) =>
            value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)))
    };
}

/**
 * Every extension's `afterTurn`, one after another, each capped at
 * {@link AFTER_TURN_TIMEOUT_MS}. Never throws: a report that fails or
 * times out costs its event, never the turn.
 */
export async function afterTurn(session: AcpAgentSession): Promise<void> {

    for (const extension of session.extensions) {

        if (!extension.afterTurn || session.disposed)
            continue;

        try {

            // eslint-disable-next-line no-await-in-loop
            const events = await withTimeout(extension.afterTurn(session.extensionView), AFTER_TURN_TIMEOUT_MS);

            for (const event of events)
                if (!session.disposed)
                    publish(session, event);

        } catch {

            // A missing report is not a failed turn.
        }
    }
}

/**
 * Drains `session/update` notifications for the life of the
 * session - not scoped to one turn, since the SDK routes every
 * update for this session id through the same queue regardless of
 * which `prompt()` call, if any, is in flight.
 */
export async function pump(session: AcpAgentSession): Promise<void> {

    // The last error the queue threw. The SDK throws two kinds: one
    // turn failing (a network drop mid-turn), thrown once, and the
    // whole connection closing, thrown again on every read after.
    let failure: unknown;

    for (; !session.disposed;) {

        let message: AcpSessionMessage;

        try {

            // eslint-disable-next-line no-await-in-loop
            message = await session.activeSession.nextUpdate();

        } catch (error) {

            // The turn given up on after Stop - see `giveUpAfter`. The
            // SDK hands its rejection to this read once, in place of
            // the `stop` the agent never sent, so it is read as that
            // `stop`: the turn ends `cancelled`, the same as when the
            // agent answers.
            if (session.gaveUpOn(error))
                message = { kind: "stop", response: { stopReason: "cancelled" } };

            else {

                // The same error twice: the connection closed - dispose()
                // or the agent's own process exiting. Nothing more to
                // drain.
                //
                // A new one is only that turn failing. The session is
                // still alive and the next message is a new turn, so the
                // reading goes on. Stopping here would leave a "resume" after a
                // network drop doing its work with nobody reading it:
                // no replies on screen and no end of turn, ever.
                if (failure !== undefined && error === failure)
                    return;

                failure = error;

                continue;
            }
        }

        failure = undefined;

        if (message.kind === "stop") {

            // The turn's own token counts, where the runtime's
            // extension knows the agent reports something else - see
            // `AcpExtension.turnUsage`.
            const rewrite = session.extensions.find(extension => extension.turnUsage)?.turnUsage;
            const response = rewrite && message.response
                ? { ...message.response, usage: rewrite(message.response.usage ?? undefined, session.extensionView) }
                : message.response;

            for (const event of session.translator.flush(response))
                publish(session, event);

            session.state = "idle";
            publish(session, { name: PROMPT, raw: message.response, kind: "idle" });

            session.onStop?.();

            continue;
        }

        // A vendor's data inside a standard update (Kiro v3 puts its
        // credits and context share in `session_info_update`), read
        // by its extension - in addition to the engine's own
        // handling below, never instead of it.
        for (const extension of session.extensions) {

            const read = extension.updates?.[message.update.sessionUpdate];

            if (read)
                session.receive(read, message.update);
        }

        // Whether this call was seen before this update - an end with
        // no start seen tells no afterTool hook.
        const seenBefore = session.callInputs.has(asText((message.update as { toolCallId?: unknown }).toolCallId));

        noteCallInput(session, message.update);
        guard(session, message.update);

        // The agent's slash commands, kept for the compose box - the
        // ones the extensions refuse left out.
        if (message.update.sessionUpdate === "available_commands_update" && session.runtime)
            void keepCommandList(session.runtime, offeredCommands(
                commandsFrom(message.update.availableCommands),
                session.extensions.flatMap(extension => extension.blockedCommands ?? [])));

        // The sub agent that sent this update, if one did.
        const speaker = session.subagents.speaker(message.update);

        // What this call's maker wrote before the call is finished, so
        // it goes out first and the text after the call starts fresh
        // below it - see `AcpEventTranslator.settle`.
        if (message.update.sessionUpdate === "tool_call")
            for (const event of session.translator.settle(speaker?.id ?? MAIN_SPEAKER))
                publish(session, event);

        // A sub agent is done writing when the call that started it
        // ends. Its answer goes out now, so it is not held back
        // until the turn ends, behind what the main agent writes next.
        const ended = asText((message.update as { status?: unknown }).status);
        const finished = session.subagents.startedBy(asText(message.update.toolCallId));

        if (message.update.sessionUpdate === "tool_call_update" && finished
            && (ended === "completed" || ended === "failed" || ended === "cancelled"))
            for (const event of session.translator.settle(finished))
                publish(session, event);

        // A question to the person is drawn as one, not as a tool row.
        const callId = asText(message.update.toolCallId);

        if (message.update.sessionUpdate === "tool_call" && callId && session.extensions.some(extension => extension.isQuestion?.(message.update)))
            session.questionCalls.add(callId);

        const question = session.questionCalls.has(callId);

        const translated = session.translator.translate(message.update, speaker);
        const event = translated?.kind === "tool.start"
            ? withToolName(withLiveOutput(translated, message.update, session.extensions), message.update as AcpPermissionToolCall, session.extensions)
            : translated;

        if (event && !question)
            publish(session, event);

        // The person's afterTool hooks, with all the call's own
        // updates said about it. ACP reports every finished call,
        // reads too - not only the ones it asked about.
        if (event?.kind === "tool.end" && event.callId && seenBefore && !question) {

            const known = session.callInputs.get(event.callId);

            if (known)
                session.afterTool?.(acpCall(known), event.success === false ? "failed" : "done");
        }

        // A finished call asks nothing more.
        const status = asText((message.update as { status?: unknown }).status);

        if (message.update.sessionUpdate === "tool_call_update"
            && (status === "completed" || status === "failed" || status === "cancelled")) {

            session.callInputs.delete(callId);
            session.questionCalls.delete(callId);
        }
    }
}

export function publish(session: AcpAgentSession, event: AgentEvent): void {

    // A context reading from a session that can compact says so, which
    // is what puts the Compact button in the meter.
    const compacting = event.kind === "notice" && event.context ? session.compacting() : undefined;

    if (compacting && event.kind === "notice" && event.context)
        event = { ...event, context: { ...event.context, compactable: true, ...(compacting.compactCutsFirst ? { compactCutsFirst: true } : {}) } };

    // Account usage is stamped with the runtime that reported it and
    // kept for the next session - see `accountCache.ts`.
    if (event.kind === "notice" && event.account) {

        session.accountShown = true;

        if (session.runtime) {

            event = { ...event, account: { ...event.account, runtime: event.account.runtime ?? session.runtime } };

            void session.accounts.remember(session.runtime, event.account!);
        }
    }

    for (const handler of [...session.handlers])
        handler(event);
}

/**
 * Once, on the first message - the first point anything is listening,
 * since a caller subscribes after the session is built. Two things,
 * neither awaited, so the message is not held up:
 *
 *   1. The account usage kept from an earlier session, if there is
 *      one - shown at once, dated, so the card is not empty until the
 *      runtime answers.
 *   2. Each extension's `atStart` - a fresh account fetch, for Kiro -
 *      published when it lands, capped like `afterTurn`. And, for an
 *      agent that has it, `auth/status`.
 */
/**
 * Settles once the pump has read the next `stop` - see `onStop`.
 *
 * Never rejects, and gives up after {@link STOP_READ_WAIT_MS}: it is
 * waited on only after `prompt()` resolved, and the SDK queues the
 * `stop` at that same moment, so a long wait means the pump is gone,
 * not that the turn is still running. A failed prompt queues no
 * `stop`; the next turn settles this one's wait before its own.
 */
export function stopRead(session: AcpAgentSession): Promise<void> {

    session.onStop?.();

    return new Promise(resolve => {

        const done = () => {

            clearTimeout(timer);

            if (session.onStop === done)
                session.onStop = undefined;

            resolve();
        };

        const timer = setTimeout(done, STOP_READ_WAIT_MS);

        session.onStop = done;
    });
}

export function start(session: AcpAgentSession): void {

    if (session.started)
        return;

    session.started = true;

    if (session.runtime)
        void session.accounts.last(session.runtime).then(kept => {

            if (kept && !session.accountShown && !session.disposed)
                publish(session, {
                    name: "account.kept",
                    raw: kept,
                    kind: "notice",
                    progress: true,
                    text: `Account usage as of ${new Date(kept.at).toISOString()} - fetching a fresh one`,
                    account: kept
                });
        });

    // Who is signed in, for an agent that can say - see `acpAuthStatus.ts`.
    if (session.authStatus)
        void withTimeout(session.ctx.request(AUTH_STATUS, {}) as Promise<unknown>, AUTH_STATUS_TIMEOUT_MS).then(
            status => {

                const found = authStatusAccount(status, Date.now());

                if (found && !session.disposed)
                    publish(session, authStatusNotice(found));
            },
            () => undefined);

    for (const extension of session.extensions)
        if (extension.atStart)
            void withTimeout(extension.atStart(session.extensionView), AFTER_TURN_TIMEOUT_MS).then(
                events => {
                    for (const event of events)
                        if (!session.disposed)
                            publish(session, event);
                },
                () => undefined);
}

export function publishError(session: AcpAgentSession, error: unknown): void {

    publish(session, {
        name: "acp.error",
        raw: error,
        kind: "error",
        message: error instanceof Error ? error.message : String(error)
    });
}
