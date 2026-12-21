import { useCallback, useEffect, useState } from "react";

/**
 * The document over the whole monitor. The panel is put over the page
 * (`phase-panel--full`), and the browser is asked to show the page full
 * screen, as F11 does.
 *
 * The whole page goes full screen, not only the panel: windows, menus
 * and toasts are drawn beside the panel, and the browser draws nothing
 * outside the element that is full screen.
 *
 * Escape is the browser's own key there: it leaves full screen, and the
 * page hears of it here. A browser that does not allow full screen: the
 * panel still fills the browser window.
 */
export function useFullScreen(): [boolean, (on: boolean) => void] {

    const [full, setFull] = useState(false);

    const change = useCallback((on: boolean) => {

        setFull(on);

        if (on)
            void document.documentElement.requestFullscreen?.().catch(() => undefined);
        else if (document.fullscreenElement === document.documentElement)
            void document.exitFullscreen().catch(() => undefined);
    }, []);

    useEffect(() => {

        if (!full)
            return;

        const left = () => {

            if (!document.fullscreenElement)
                setFull(false);
        };

        document.addEventListener("fullscreenchange", left);

        return () => document.removeEventListener("fullscreenchange", left);

    }, [full]);

    // The spec goes off the page - another tab, another session: the page is not left full screen without it.
    useEffect(() => () => {

        if (document.fullscreenElement === document.documentElement)
            void document.exitFullscreen().catch(() => undefined);

    }, []);

    return [full, change];
}
