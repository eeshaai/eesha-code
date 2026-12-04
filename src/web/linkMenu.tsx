import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { ContextMenu, type ContextMenuEntry } from "../view/ui";
import { newWindowAddress } from "./newWindow";
import { windowsInTabs } from "./windowMode";

/*
 * Our own right-click menu on a link to one of this server's pages, in
 * place of the browser's. The browser's "Open link in new tab" would open
 * a normal browser tab, and the page never hears which item was picked.
 *
 *   Open                 as a click on the link
 *   Open in new window   a new app window, as Ctrl+click does (newWindow.ts)
 *   Copy link            the page's address, without the key
 *
 * Kept as the browser does it: a link to another site, a download, and a
 * `#` on this page. So is a link the page already gives a right-click
 * menu of its own: this is heard after the page's own handlers, and a
 * handler that opened its own menu has stopped the browser's already.
 *
 * Shift+F10 or the Menu key on a link opens it too.
 */

/** What the menu's items do. */
export interface LinkMenuActions {

    open(): void;

    openWindow(): void;

    copy(): void;
}

/** The menu's items. */
export function linkMenuItems(actions: LinkMenuActions): ContextMenuEntry[] {

    return [
        { label: "Open", onSelect: actions.open },
        { label: "Open in new window", icon: "open-new", onSelect: actions.openWindow },
        "divider",
        { label: "Copy link", icon: "copy", onSelect: actions.copy }
    ];
}

/** An open menu: where it goes, and the link it is for. */
interface Opened {

    /** New for each menu, so a second right-click draws a new one. */
    id: number;

    x: number;

    y: number;

    link: HTMLAnchorElement;

    /** The link's path, query and `#`. */
    address: string;
}

/**
 * Starts listening for right-clicks on links. The menu draws on a root of
 * its own, so it works on every page. `openWindow` opens an address in a
 * new app window (index.tsx).
 */
export function startLinkMenu(openWindow: (address: string) => void): void {

    let show: (opened: Opened) => void = () => undefined;
    let count = 0;

    const Host = (): React.ReactElement | null => {

        const [opened, setOpened] = useState<Opened>();

        useEffect(() => {

            show = setOpened;
        }, []);

        if (!opened)
            return null;

        const items = linkMenuItems({
            open: () => opened.link.click(),
            openWindow: () => openWindow(opened.address),
            copy: () => void navigator.clipboard?.writeText(new URL(opened.address, location.origin).href).catch(() => undefined)
        });

        return <ContextMenu key={opened.id} x={opened.x} y={opened.y} ariaLabel={`Link to ${opened.address}`} items={items} onClose={() => setOpened(current => current?.id === opened.id ? undefined : current)} />;
    };

    const holder = document.createElement("div");

    document.body.appendChild(holder);
    createRoot(holder).render(<Host />);

    addEventListener("contextmenu", event => {

        // Pages open in browser tabs (windowMode.ts): the browser's own menu.
        if (event.defaultPrevented || windowsInTabs())
            return;

        const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;

        if (!link)
            return;

        const address = newWindowAddress(link.href, location.href, link.hasAttribute("download"));

        if (address === undefined)
            return;

        event.preventDefault();

        // The Menu key or Shift+F10 may come with no pointer place: under the link then.
        const box = link.getBoundingClientRect();
        const byKey = event.clientX === 0 && event.clientY === 0;

        show({ id: ++count, x: byKey ? box.left : event.clientX, y: byKey ? box.bottom : event.clientY, link, address });
    });
}
