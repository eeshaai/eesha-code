import { useEffect, useRef } from "react";

import { API } from "../server/protocol";
import { bridge } from "./bridge";
import { pathKey } from "./fileMarks";

/*
 * The files open in the editor area are watched by the server
 * (API.fileWatch). When one changes on disk, its tab reads it again: no
 * Reload button is needed.
 */

/** Asks the server to watch exactly these files for this page. Sent again when the list changes and after the page reconnects. */
export function useFileWatch(paths: readonly string[]): void {

    const key = [...new Set(paths.map(pathKey))].sort().join("\n");
    const latest = useRef(paths);

    /** The server watches something for this page: an empty list is sent only to stop that. */
    const watching = useRef(false);

    latest.current = paths;

    useEffect(() => {

        const ask = (): void => {

            if (!latest.current.length && !watching.current)
                return;

            watching.current = latest.current.length > 0;

            void bridge.request(API.fileWatch, bridge.viewBody({ paths: [...latest.current] })).catch(() => undefined);
        };

        ask();

        const off = bridge.onPage(message => {

            if (message.type === "eesha.hello")
                ask();
        });

        return off;

    }, [key]);

    // Leaving the page area: nothing is watched for it any more.
    useEffect(() => () => {

        if (watching.current)
            void bridge.request(API.fileWatch, bridge.viewBody({ paths: [] })).catch(() => undefined);

        watching.current = false;
    }, []);
}

/** Calls `changed` each time the server says this file changed on disk. */
export function useFileChanged(path: string | undefined, changed: () => void): void {

    const call = useRef(changed);

    call.current = changed;

    useEffect(() => {

        if (!path)
            return;

        const key = pathKey(path);

        return bridge.onPage(message => {

            if (message.type === "eesha.fileChanged" && pathKey(message.path) === key)
                call.current();
        });

    }, [path]);
}
