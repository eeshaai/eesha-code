import { useCallback, useEffect, useRef, useState } from "react";

import { API, type StyleChat, type StyleCheck } from "../server/protocol";
import { bridge } from "./bridge";
import type { CheckState } from "./styleCheck/StyleCheckCard";

export { StyleCheckCard } from "./styleCheck/StyleCheckCard";
export { StyleLine } from "./styleCheck/StyleLine";

/*
 * A chat that writes a style (Write a style with AI): the line over the
 * chat that names the style, and the card over the message box that says
 * whether the style loads. Eesha Code draws both; the AI writes neither.
 *
 * The style is checked after each turn that changed a file in its
 * folder, and on Check now. The check is the one New spec makes when it
 * reads the style.
 */

/**
 * Checks the style after each turn that changed a file in its folder:
 * `changes` (see `styleChanges`) is new, and no turn is running. `run`
 * checks now.
 */
export function useStyleCheck(style: StyleChat | undefined, running: boolean, changes: string) {

    const [check, setCheck] = useState<CheckState | undefined>();
    const [offerProblem, setOfferProblem] = useState<string | undefined>();
    const checkedFor = useRef("");

    const run = useCallback(async () => {

        if (!style)
            return;

        setCheck({ state: "checking" });
        setOfferProblem(undefined);

        try {

            // A 4xx answer is `{ problem }` only: no workspace, or no style named.
            const result = await bridge.request<StyleCheck | { problem?: string }>(API.sddCheckStyle, { workspace: style.workspace, style: style.id });

            setCheck("loads" in result ? { state: "done", result } : { state: "failed", problem: result.problem ?? "The server sent no answer." });

        } catch (error) {

            setCheck({ state: "failed", problem: `Could not reach the server: ${(error as Error).message}` });
        }
    }, [style]);

    // Another chat, or another style: nothing is checked yet.
    useEffect(() => {

        setCheck(undefined);
        setOfferProblem(undefined);
        checkedFor.current = "";

    }, [style?.id, style?.folder]);

    useEffect(() => {

        if (!style || running || !changes || changes === checkedFor.current)
            return;

        checkedFor.current = changes;

        void run();

    }, [style, running, changes, run]);

    const offer = useCallback(async () => {

        if (!style)
            return;

        setOfferProblem(undefined);

        const answer = await bridge.request<{ ok?: true; problem?: string }>(API.sddOfferStyle, { workspace: style.workspace, style: style.id })
            .catch((error: Error) => ({ problem: `Could not reach the server: ${error.message}` }));

        if (answer.problem)
            return setOfferProblem(answer.problem);

        await run();
    }, [style, run]);

    return { check, offerProblem, run, offer };
}
