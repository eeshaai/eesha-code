/*
 * Which addresses may open in a new app window (core/process/appWindow.ts).
 * The page asks for one on Ctrl+click, Shift+click or the middle button
 * on a link to this page (web/pageRoute.ts); the server opens it
 * (API.openWindow). Both read the same rule here.
 *
 * Only this server's own page addresses: never another site, a route of
 * the API, the event stream, the command's routes or a file the server
 * sends.
 */

/** The longest address taken. */
const LONGEST = 4000;

/** Paths that are no page: the API, the command's routes, the files, the event stream and the WebSocket. */
const NOT_A_PAGE = /^\/(api|control|assets)(\/|$)|^\/(events|socket)\/?$/;

/** Whether `pathname` is one of this server's pages, not a route or a file. */
export function isPagePath(pathname: string): boolean {

    return pathname.startsWith("/") && !pathname.startsWith("//") && !NOT_A_PAGE.test(pathname);
}

/**
 * The full link a new window opens, with the key: the window may open in
 * a browser profile that has no key cookie yet, and the server swaps the
 * key for one. Nothing when `address` is not a page address of this
 * server.
 *
 * @param address The path and query, as the page sent it.
 */
export function windowLink(address: unknown, port: number, key: string): string | undefined {

    if (typeof address !== "string" || address.length > LONGEST || !address.startsWith("/") || address.startsWith("//") || address.includes("\\"))
        return undefined;

    const origin = `http://127.0.0.1:${port}`;

    let url: URL;

    try {

        url = new URL(address, origin);

    } catch {

        return undefined;
    }

    if (url.origin !== origin || !isPagePath(url.pathname))
        return undefined;

    url.searchParams.set("key", key);

    return url.href;
}
