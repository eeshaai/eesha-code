import { refusedCommandText } from "../../commandListFile";
import { AgentMessage } from "../../AgentSession";
import { SET_CONFIG_OPTION, type AcpConfigOption, type AcpSessionUpdate } from "./acpSdk";
import { blockedCommandIn, choicesOf, modeGuardOf, modeOption, modelOption } from "./aiSettings";
import type { AcpAgentSession } from "./agentSession";
import { publish, publishError } from "./sessionReading";

/*
 * Stopping what a session does not allow: commands the mode blocks, and tool calls it refuses.
 */

/** The error for a message that starts with a slash command the runtime refuses, or undefined. */
export function refusedCommand(session: AcpAgentSession, message: AgentMessage): Error | undefined {

    const name = blockedCommandIn(message.prompt, session.extensions);

    if (!name)
        return undefined;

    const reason = session.extensions.map(extension => extension.blockedReasons?.[name]).find(Boolean);

    return new Error(refusedCommandText(name, reason));
}

/**
 * Keeps the session out of what the folder boundary cannot see, as the
 * agent reports its state: a mode the extension holds back (Copilot
 * CLI's Autopilot, Claude's Bypass permissions - reached by a typed
 * command, a settings file or an accepted plan), and the extension's
 * own "ask first" switch turned back on (Copilot CLI's `allow_all`,
 * which Autopilot turns on). Each is set back and said in the chat.
 * Also keeps {@link agentMode} true to what the agent says it is in.
 */
export function guard(session: AcpAgentSession, update: AcpSessionUpdate): void {

    const guard = modeGuardOf(session.extensions);
    const wanted = session.extensions.map(extension => extension.permissionOption).find(Boolean);

    let mode: string | undefined;
    let options: AcpConfigOption[] | undefined;

    if (update.sessionUpdate === "current_mode_update" && typeof update.currentModeId === "string")
        mode = update.currentModeId;

    if (update.sessionUpdate === "config_option_update" && Array.isArray(update.configOptions)) {

        options = update.configOptions;

        const current = modeOption(options)?.currentValue;

        if (typeof current === "string")
            mode = current;

        // The model the next bills are filed under.
        const model = modelOption(options)?.currentValue;

        if (typeof model === "string" && model)
            session.translator.model = model;
    }

    if (mode !== undefined)
        session.agentMode = mode;

    if (session.disposed)
        return;

    // `what` is what the agent did, `back` what it is set back to.
    const fixes: { configId: string; value: string; what: string; back: string }[] = [];

    const modes = modeOption(options ?? session.activeSession.newSessionResponse.configOptions);

    if (guard && mode !== undefined && guard.hidden.includes(mode)) {

        const nameOf = (value: string) =>
            (modes ? choicesOf(modes).find(choice => choice.value === value)?.name : undefined) ?? value;

        fixes.push({
            configId: modes?.id ?? "mode",
            value: guard.fallback,
            what: `The agent switched itself to ${nameOf(mode)} mode, which runs tools without asking`,
            back: `switched back to ${nameOf(guard.fallback)}`
        });
    }

    const switched = wanted && options?.find(option => option.id === wanted.id);
    const value = wanted?.value;

    if (switched && value !== undefined && switched.currentValue !== value)
        fixes.push({
            configId: switched.id,
            value,
            what: `The agent turned its ${switched.name} switch to '${String(switched.currentValue)}', which stops it asking`,
            back: `set back to '${value}'`
        });

    // One already on its way covers this update too: Copilot reports
    // Autopilot twice, as a mode update and in the full option list.
    const due = fixes.filter(fix => !session.guarding.has(fix.configId));

    if (!due.length)
        return;

    for (const fix of due)
        session.guarding.add(fix.configId);

    const quiet = !session.started;

    void (async () => {

        for (const fix of due) {

            try {

                // eslint-disable-next-line no-await-in-loop
                await session.ctx.request(SET_CONFIG_OPTION, { sessionId: session.id, configId: fix.configId, value: fix.value });

                if (fix.configId === modes?.id)
                    session.agentMode = fix.value;

                // Before the first message, the update is most likely
                // one sent before the session's own settings went in
                // (Kiro v3 reports its options late) - set again
                // quietly, since nothing ran in between.
                if (quiet)
                    continue;

                publish(session, { name: SET_CONFIG_OPTION, raw: fix, kind: "notice", text: `${fix.what} - ${fix.back}.` });

            } catch (error) {

                // Nothing more this side can do but stop the turn:
                // the agent may run tools the boundary cannot see.
                publishError(session, new Error(
                    `${fix.what}, and it could not be ${fix.back.split(" to ")[0]} `
                    + `(${error instanceof Error ? error.message : String(error)}). `
                    + "The turn is stopped."));

                void session.abort(`${fix.what}, and it could not be set back`);

            } finally {

                session.guarding.delete(fix.configId);
            }
        }
    })();
}
