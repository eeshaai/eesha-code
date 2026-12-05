import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { resultFailure } from "./eventTranslator";
import type { ClaudeAgentSession } from "./agentSession";
import { guardMode, watchCompaction } from "./sessionGuard";
import { reportAccount, reportCommands, reportContext, reportTitle } from "./sessionReports";

/*
 * Reading the SDK's message stream during a Claude session, and passing each message on.
 */

/**
 * Reads the whole conversation for the life of the session. Not
 * awaited: the generator stays open across turns, so awaiting it
 * would be awaiting the session's end.
 */
export async function pump(session: ClaudeAgentSession, stream: AsyncIterable<SDKMessage>): Promise<void> {

    session.stream = stream;

    try {

        for await (const message of stream)
            await publish(session, message);

        // The generator ended without a result: fail the waiters
        // rather than leave them on the backstop timeout.
        session.settle(new Error("The Claude session ended before the turn completed."));

    } catch (error) {

        // The SDK documents throwing after yielding an error result,
        // so this is usually a second notice of a failure `publish`
        // already reported. Waiters settled by that result ignore
        // this one.
        const failure = error instanceof Error ? error : new Error(String(error));

        session.emit({ kind: "error", name: "sdk.error", message: failure.message, raw: error });

        session.settle(failure);
    }
}

/**
 * One SDK message in the engine's terms, republished to subscribers.
 * Translation lives in {@link ClaudeEventTranslator}; what stays
 * here is the turn ending and everyone waiting on it.
 */
export async function publish(session: ClaudeAgentSession, message: SDKMessage): Promise<void> {

    guardMode(session, message);

    watchCompaction(session, message);

    session.watchTasks(message);

    session.commandOutput.watch(message);

    // The whole set, every time. See `background` above.
    if (message.type === "system" && message.subtype === "background_tasks_changed")
        session.background = new Set(
            (message.tasks ?? []).map(task => task.task_id).filter((id): id is string => !!id));

    /*
     * The window as it stands before the agent has done anything.
     *
     * `init` is the CLI announcing it is up, which is the earliest
     * moment it can answer. Without this the meter has no bar at
     * all until the first turn ends - and a first turn is the long
     * one, so that is exactly when somebody wants to know how much
     * room is left. What it reports is real work already: the
     * system prompt, the tool schemas and any memory files are in
     * the window before the first word is sent.
     *
     * Not awaited, unlike the one at the end of a turn: nothing is
     * waiting to be released here, the session stays alive for the
     * whole turn either way, and making the turn wait on it would
     * delay the agent starting.
     */
    if (message.type === "system" && message.subtype === "init" && !session.contextReported)
        void reportContext(session);

    if (message.type === "system" && message.subtype === "init" && !session.commandsReported)
        void reportCommands(session, message);

    // The account and plan limits as soon as the CLI can answer, and
    // again whenever it says the limit state changed.
    if ((message.type === "system" && message.subtype === "init" && !session.accountReported) || message.type === "rate_limit_event")
        void reportAccount(session);

    if (message.type === "system" && message.subtype === "init" && Array.isArray(message.tools))
        session.onTools?.(message.tools);

    // Before the events go out, so a handler reading `status` while
    // it handles the idle sees the state that idle announces. A
    // result with work still running is not idle.
    if (message.type === "result" && session.background.size === 0)
        session.state = "idle";

    for (const event of session.translator.translate(message))
        session.emit(event);

    if (message.type === "result") {

        const failure = resultFailure(message);

        // A failed turn ends now, whatever is still in the background.
        if (failure) {

            session.parked = undefined;

            // A question still open here is not a real one: the
            // model is blocked on its own tool call while one is,
            // and a turn cannot reach `result` mid-block. It is the
            // CLI having dropped that one call without telling this
            // session so - closed here rather than left to lock the
            // next turn's box forever over a question nobody is
            // still asking.
            session.asks.abandon("The turn ended without an answer.");

            session.settle(new Error(failure));

            return;
        }

        if (session.background.size === 0) {

            session.parked = undefined;

            session.asks.abandon("The turn ended without an answer.");

            /*
             * How full the window is after this turn, before the
             * turn is settled rather than after.
             *
             * Awaited on purpose. `settle` is what releases whoever
             * ran the turn, and `ai@1` stops listening and disposes
             * the session the moment it is released - so a report
             * that arrived afterwards would be emitted to nobody, and
             * the meter would have no bar to draw. It is one
             * control round trip to a process that is sitting
             * idle, and it is capped, so a CLI that never answers
             * costs the turn {@link CONTEXT_TIMEOUT_MS} and no
             * more.
             */
            await reportContext(session);

            // Before the settle for the same reason: after it,
            // nobody is listening.
            await reportTitle(session);

            // What the turn left of the plan limits. Same reason.
            await reportAccount(session);

            session.settle(undefined);

            return;
        }

        // The agent ended its turn with jobs still out. The caller
        // waits, and `resume` picks it up when they land.
        session.parked ??= { continuations: 0 };

        return;
    }

    if (session.parked && session.background.size === 0)
        session.resume();
}
