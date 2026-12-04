import { describe, expect, it } from "vitest";

import { linkMenuItems } from "../linkMenu";

/* Our right-click menu on a link to one of this server's pages, in place of the browser's. */
describe("linkMenuItems", () => {

    it("offers Open, Open in new window and Copy link, each doing its own thing", () => {

        const done: string[] = [];

        const items = linkMenuItems({
            open: () => done.push("open"),
            openWindow: () => done.push("window"),
            copy: () => done.push("copy")
        });

        expect(items.map(item => item === "divider" ? "-" : "label" in item ? item.label : "?")).toEqual(["Open", "Open in new window", "-", "Copy link"]);

        for (const item of items)
            if (item !== "divider" && "onSelect" in item)
                item.onSelect?.();

        expect(done).toEqual(["open", "window", "copy"]);
    });
});
