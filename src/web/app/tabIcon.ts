import { useEffect } from "react";

/*
 * The dot on the browser tab's icon: what the session on this page does.
 * The icon itself is the one in index.html; the dot is drawn on top.
 */

export type TabState = "waiting" | "working" | "failed" | "done";

/** The same colours as the dots in the session list, on the dark theme: the icon is dark on both themes. */
const COLORS: Record<TabState, string> = { waiting: "#f14c4c", working: "#3794ff", failed: "#f14c4c", done: "#73c991" };

/**
 * What the dot says. A question comes first: the agent is stopped until
 * it is answered. Then a running turn. Then how the last one ended, until
 * the page is used again (`mark`, see pageTitle.ts).
 */
export function tabState(waiting: boolean, running: boolean, mark: string | undefined): TabState | undefined {

    return waiting ? "waiting"
        : running ? "working"
            : mark === "Failed" ? "failed"
                : mark === "Done" ? "done"
                    : undefined;
}

/** The icon's address with the state's dot in its lower right corner. `icon` is the `data:` address in index.html. */
export function withDot(icon: string, state: TabState | undefined): string {

    if (!state)
        return icon;

    const dot = `<circle cx='17.5' cy='17.5' r='5.5' fill='${COLORS[state]}' stroke='#0e0f12' stroke-width='2'/>`;
    const end = icon.lastIndexOf("%3C/svg%3E");

    return end < 0 ? icon : icon.slice(0, end) + encodeURIComponent(dot) + icon.slice(end);
}

/** The icon with no dot, read from the page once. */
let plain: string | undefined;

export function useTabIcon(state: TabState | undefined): void {

    useEffect(() => {

        const link = document.querySelector<HTMLLinkElement>("link[rel=icon]");

        if (!link)
            return;

        plain ??= link.getAttribute("href") ?? "";

        link.setAttribute("href", withDot(plain, state));

    }, [state]);
}
