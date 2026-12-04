import type { WindowChoice } from "../server/protocol";

/*
 * Where Eesha Code's pages open (eesha.windows in settings.json):
 *
 *   app   a new app window - Chrome or Edge with no address bar or tabs.
 *         Ctrl+click and the middle button on a link to one of our pages
 *         open one (newWindow.ts), and so does our right-click menu
 *         (linkMenu.tsx).
 *   tab   a normal browser tab. Those clicks and the right-click menu are
 *         left to the browser, as on any web page.
 *
 * The server writes the choice into the page's <html> (`data-windows`)
 * and sends a new one when the settings page changes it. It is read at
 * each click, so a change counts from the next click.
 */

/** Whether pages open in normal browser tabs, not app windows. */
export function windowsInTabs(): boolean {

    return document.documentElement.dataset.windows === "tab";
}

/** Uses this choice from the next click - from a change on the settings page. */
export function applyWindows(choice: WindowChoice): void {

    document.documentElement.dataset.windows = choice;
}
