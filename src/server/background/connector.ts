import type { Connector } from "../connectors/base/connector";
import { BACKGROUND_NOTE } from "../instructions";
import type { Background } from "./Background";

/*
 * Background jobs and wakeups, as a connector. Off: a new session gets
 * no tools and no text for them. A job that runs and a wakeup that waits
 * still finish, and the person's own schedules go on.
 *
 * It runs its own tools: a command gets the check the session's own
 * shell has, and a wakeup asks only when the person chose that.
 */

const refused = (text: string) => ({ text, isError: true });

export function jobsConnector(background: Background): Connector {

    return {

        id: "jobs",
        title: "Background jobs",
        about: "The AI runs long commands in the background and wakes a session later.",
        onFromStart: true,

        // Only a session somebody answers in: not a spec's phase, a side chat or an evaluation's variant.
        fits: session => !session.spec && !session.readOnly && !session.unattended,

        ownTools: {
            tools: () => background.tools(),
            owns: name => background.owns(name),
            call: (name, args, caller) => {

                const { session } = caller;

                if (!session || session.spec)
                    return refused("This session is not open in Eesha Code any more, so it cannot set wakeups or start jobs.");

                if (session.readOnly)
                    return refused("Refused: a side chat cannot set wakeups or start jobs.");

                return background.call(name, args, {
                    chatId: session.chatId,
                    unattended: !!session.unattended,
                    ask: ({ connector: title, ...question }) => caller.ask({ ...question, connector: "jobs", title }),
                    folders: () => caller.folders?.() ?? [],
                    checkCommand: (command, folder) => caller.checkCommand?.(command, folder)
                        ?? { verdict: "deny", reason: "This chat has no runtime open to check the command for." }
                });
            }
        },

        note: () => BACKGROUND_NOTE
    };
}
