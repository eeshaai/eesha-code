import { useCallback, useState } from "react";

import { API } from "../server/protocol";
import { Button } from "../view/ui";
import { bridge } from "./bridge";

/*
 * A file the server does not read until the person says to open it: one
 * outside the workspace, or a large one. Its tab asks, in place of the
 * file. A file a tab cannot show at all (a picture, a PDF) gets a button
 * that opens it in the system's own app, and one that shows it in its
 * folder. A program gets only the second. Used by the editor's file tabs and by File explorer's.
 */

/** Why the person is asked. `unshown`: a tab cannot show the file. */
type Ask = "outside" | "large" | "unshown";

/** The yeses so far, by what was asked and the file. Kept until the page reloads. */
const said = new Set<string>();

/** What a file request adds for this file: what the person said yes to. */
export function saidYes(file: string): { openOutside?: true; openLarge?: true } {

    return {
        ...(said.has(`outside|${file}`) ? { openOutside: true as const } : {}),
        ...(said.has(`large|${file}`) ? { openLarge: true as const } : {})
    };
}

/** The server waits for the person's yes. The message says why. */
class AskFirst extends Error {

    constructor(why: string, readonly ask: Ask, readonly app: boolean) {

        super(why);
    }
}

/** A file request's answer. */
export interface FileAnswer {

    text?: string;

    problem?: string;

    outside?: true;

    large?: true;

    unshown?: true;

    /** With `unshown`: the system's own app may open it. Not for a program or script. */
    app?: true;
}

/** The text in a file request's answer. Throws why there is none. */
export function textIn(answer: FileAnswer): string {

    const why = answer.problem ?? "Could not read the file.";

    if (answer.outside || answer.large || answer.unshown)
        throw new AskFirst(why, answer.outside ? "outside" : answer.large ? "large" : "unshown", answer.app === true);

    if (answer.text === undefined)
        throw new Error(why);

    return answer.text;
}

/**
 * Reads a tab's file with `read`, and gives the question to draw in
 * place of the file while the server waits for a yes.
 */
export function useAskFirst(path: string, read: (file: string) => Promise<string>): { fetch(file: string): Promise<string>; question?: React.ReactNode } {

    // Kept with its path: another file tab coming to the front reuses the component.
    const [waits, setWaits] = useState<{ path: string; why: string; ask: Ask; app: boolean } | undefined>();

    const fetch = useCallback(async (file: string) => {

        try {

            return await read(file);

        } catch (error) {

            if (error instanceof AskFirst)
                setWaits({ path: file, why: error.message, ask: error.ask, app: error.app });

            throw error;
        }
    }, [read]);

    if (waits?.path !== path)
        return { fetch };

    const open = () => {

        said.add(`${waits.ask}|${path}`);
        setWaits(undefined);
    };

    const send = async (route: string) => {

        const answer = await bridge.request(route, { path }).catch(() => ({ problem: "Could not reach the server." }));

        if (answer.problem)
            setWaits({ ...waits, why: answer.problem });
    };

    if (waits.ask === "unshown")
        return {
            fetch,
            question: (
                <div className="eesha-open-anyway" role="alert">
                    <p>{waits.why}</p>
                    <div className="eesha-open-anyway__buttons">
                        {waits.app ? <Button size="sm" variant="primary" onClick={() => void send(API.openInApp)}>Open in its app</Button> : null}
                        <Button size="sm" variant="secondary" fill="outline" onClick={() => void send(API.showInFolder)}>Show in folder</Button>
                    </div>
                </div>
            )
        };

    return {
        fetch,
        question: (
            <div className="eesha-open-anyway" role="alert">
                <p>{waits.why} Do you still want to open it?</p>
                <Button size="sm" variant="primary" onClick={open}>Open</Button>
            </div>
        )
    };
}
