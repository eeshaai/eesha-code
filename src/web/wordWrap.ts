import { useCallback, useEffect, useState } from "react";

/*
 * Word wrap in the file tabs: one setting for every file tab, in a
 * session and in File explorer, kept in the browser for the next visit.
 * A change shows at once in every tab of this window, and in the other
 * windows of this page too.
 */

const WRAP_KEY = "eesha.wordWrap";

/** The tabs of this window that show the setting. */
const shown = new Set<(wrap: boolean) => void>();

function readWrap(): boolean {

    try {

        // On until turned off - the viewer wrapped long lines before there was a switch.
        return localStorage.getItem(WRAP_KEY) !== "off";

    } catch {

        return true;
    }
}

/** Word wrap now, and the way to change it - for a file tab's Word wrap button. */
export function useWordWrap(): [boolean, (wrap: boolean) => void] {

    const [wrap, setWrap] = useState(readWrap);

    useEffect(() => {

        shown.add(setWrap);

        // Another window changed it.
        const fromStorage = (event: StorageEvent) => {

            if (event.key === WRAP_KEY)
                setWrap(event.newValue !== "off");
        };

        window.addEventListener("storage", fromStorage);

        return () => {

            shown.delete(setWrap);
            window.removeEventListener("storage", fromStorage);
        };

    }, []);

    const change = useCallback((on: boolean) => {

        try {

            localStorage.setItem(WRAP_KEY, on ? "on" : "off");

        } catch {

            // Storage turned off: it lasts until the page closes.
        }

        shown.forEach(one => one(on));

    }, []);

    return [wrap, change];
}
