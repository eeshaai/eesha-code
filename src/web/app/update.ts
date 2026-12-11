import { useCallback, useRef, useState } from "react";

import { API } from "../../server/protocol";
import { bridge } from "../bridge";

/*
 * What the server's hello says of Eesha Code itself - its version, how it
 * runs, the Evaluator flag - and the footer's upgrade and build.
 */

export function useUpdate(addToast: (text: string) => void) {

    /** The Evaluator is on (the `evals` flag): the More menu links to it. */
    const [evalsOn, setEvalsOn] = useState(false);

    /** The menus: the session ⌄ menu in the header row, and More in the top header. */

    /** Eesha Code's version, shown in the footer. Sent with the server's hello. */
    const [version, setVersion] = useState("");

    /** The window the footer's version opens: check for a newer Eesha Code, and upgrade. */
    const [updateOpen, setUpdateOpen] = useState(false);

    /** An upgrade stopped the server: the next hello is the new server, and the page reloads to get its page code. */
    const reloadOnHello = useRef(false);

    /** How Eesha Code runs - from the hello. From source, a click on the version builds at once. */
    const [install, setInstall] = useState<"npm" | "source">("npm");

    /** `npm run build` runs, from a click on the version. */
    const [building, setBuilding] = useState(false);

    /** Run from source: a click on the version runs npm run build, and the server restarts itself. The page reloads when it is back. */
    const buildAndRestart = useCallback(async () => {

        setBuilding(true);

        const ask = (force: boolean) => bridge.request<{ busy?: boolean }>(API.updateStart, force ? { force: true } : {})
            .catch((error: Error) => ({ problem: error.message, busy: false }));

        let answer = await ask(false);

        // Sessions work or background jobs run: the restart would stop them, so ask first.
        if (answer.busy && answer.problem && confirm(`${answer.problem}\n\nDo you still want to build and restart?`))
            answer = await ask(true);

        if (answer.problem) {

            setBuilding(false);

            // A no to the question above is not a problem to show.
            if (answer.busy)
                return;

            return addToast(answer.problem);
        }

        reloadOnHello.current = true;
    }, [addToast]);

    return { evalsOn, setEvalsOn, version, setVersion, updateOpen, setUpdateOpen, reloadOnHello, install, setInstall, building, buildAndRestart };
}
