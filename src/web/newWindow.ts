import { isPagePath } from "../shared/windowAddress";
import { windowsInTabs } from "./windowMode";

/*
 * A click that asks for a new tab or window on a link to one of this
 * server's pages opens it in a new app window instead: Chrome or Edge
 * with no address bar or tabs (core/process/appWindow.ts), the same
 * window `eesha open` opens. That is Ctrl+click (Cmd+click on a Mac),
 * Shift+click, the middle button, and a link that names a new tab.
 *
 * Kept as the browser does it:
 *   - a link to another site (a pull request, the repository): a normal
 *     browser tab, with the address bar
 *   - a download, Alt+click, and a link to this same page with only a `#`
 *
 * A right-click on a link to one of this server's pages gets our own
 * menu in place of the browser's (linkMenu.tsx): the browser's "Open link
 * in new tab" would open a normal browser tab.
 *
 * Heard before the page's own handlers (the capture phase), as
 * pageRoute.ts `followLinks` is: a menu or a popover may stop the click
 * going further up. So a handler of the page's own must not act on such
 * a click on a link to this page, or a new window opens as well.
 */

/**
 * The address (path, query and `#`) to open in a new app window, or
 * nothing when the browser keeps the click.
 *
 * @param href     The link's address.
 * @param here     The address of the page the link is on.
 * @param download Whether the link is a download.
 */
export function newWindowAddress(href: string, here: string, download = false): string | undefined {

    if (download)
        return undefined;

    let url: URL;
    let page: URL;

    try {

        url = new URL(href, here);
        page = new URL(here);

    } catch {

        return undefined;
    }

    if (url.origin !== page.origin || !isPagePath(url.pathname))
        return undefined;

    // A `#` on this page - a bare `#` too, whose `hash` is empty: a button, not a page.
    if (url.href.includes("#") && url.pathname === page.pathname && url.search === page.search)
        return undefined;

    return `${url.pathname}${url.search}${url.hash}`;
}

/** Whether `event` asks for a new tab or window: Ctrl, Cmd, Shift, the middle button, or a link that names a new tab. */
export function asksNewTab(event: Pick<MouseEvent, "button" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">, target: string): boolean {

    if (event.altKey)
        return false;

    if (event.button === 1)
        return true;

    return event.button === 0 && (event.ctrlKey || event.metaKey || event.shiftKey || (target !== "" && target !== "_self"));
}

/**
 * Starts listening. `open` is given the address to open; it asks the
 * server (API.openWindow). Returns the function that stops listening.
 */
export function openNewWindows(open: (address: string) => void): () => void {

    const onClick = (event: MouseEvent): void => {

        // Pages open in browser tabs (windowMode.ts): the browser keeps the click.
        if (event.defaultPrevented || windowsInTabs())
            return;

        const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;

        if (!link || !asksNewTab(event, link.target))
            return;

        const address = newWindowAddress(link.href, location.href, link.hasAttribute("download"));

        if (address === undefined)
            return;

        event.preventDefault();
        open(address);
    };

    // The middle button sends no click: it comes as an auxclick.
    addEventListener("click", onClick, true);
    addEventListener("auxclick", onClick, true);

    return () => {

        removeEventListener("click", onClick, true);
        removeEventListener("auxclick", onClick, true);
    };
}
