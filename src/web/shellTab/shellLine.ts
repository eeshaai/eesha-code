/*
 * What goes from the terminal to the shell: the keys and the terminal's
 * size. One request at a time, so the letters arrive in the order they
 * were typed. What is typed while one is on its way goes together in the
 * next one.
 */

/** The longest text in one request - a long paste goes in parts. The server takes up to TYPED_LIMIT (server/sessionShells.ts). */
export const TYPED_PART = 50_000;

type Answer = Promise<{ problem?: string }>;

export interface ShellLine {

    type(text: string): void;

    size(cols: number, rows: number): void;
}

export function shellLine(to: { type(text: string): Answer; size(cols: number, rows: number): Answer; problem(text: string): void }): ShellLine {

    let text = "";
    let size: { cols: number; rows: number } | undefined;
    let busy = false;

    const send = async (): Promise<void> => {

        if (busy)
            return;

        busy = true;

        try {

            while (text || size) {

                let answer: { problem?: string };

                // The size first: what is typed next may draw for it.
                if (size) {

                    const { cols, rows } = size;

                    size = undefined;
                    answer = await to.size(cols, rows);

                } else {

                    const part = text.slice(0, TYPED_PART);

                    text = text.slice(part.length);
                    answer = await to.type(part);
                }

                if (answer.problem)
                    to.problem(answer.problem);
            }

        } catch {

            // Not sent later: a command typed minutes ago must not run when the server is back.
            text = "";
            to.problem("What you typed did not reach the server. Is it still running?");

        } finally {

            busy = false;
        }
    };

    return {

        type: more => {

            text += more;
            void send();
        },

        size: (cols, rows) => {

            size = { cols, rows };
            void send();
        }
    };
}
