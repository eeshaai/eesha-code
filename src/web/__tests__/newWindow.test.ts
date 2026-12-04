import { describe, expect, it } from "vitest";

import { asksNewTab, newWindowAddress } from "../newWindow";

/* Ctrl, Shift or the middle button on a link to this server's pages opens a new app window; the browser keeps the rest. */
describe("newWindowAddress", () => {

    const here = "http://127.0.0.1:7420/my-work/fix-login";

    it("gives the path, query and # of a link to one of this server's pages", () => {

        expect(newWindowAddress("http://127.0.0.1:7420/my-work/add-search", here)).toBe("/my-work/add-search");
        expect(newWindowAddress("/my-work?spec=auth#top", here)).toBe("/my-work?spec=auth#top");
        expect(newWindowAddress("/settings/general", here)).toBe("/settings/general");
        expect(newWindowAddress(here, here)).toBe("/my-work/fix-login");
    });

    it("leaves another site, a server route, a download and a # on this page to the browser", () => {

        expect(newWindowAddress("https://github.com/eeshaai/eesha-code/pull/1", here)).toBeUndefined();
        expect(newWindowAddress("http://localhost:7420/my-work", here)).toBeUndefined();
        expect(newWindowAddress("/api/chat/export", here)).toBeUndefined();
        expect(newWindowAddress("/assets/page.js", here)).toBeUndefined();
        expect(newWindowAddress("/my-work/add-search", here, true)).toBeUndefined();
        expect(newWindowAddress("#", here)).toBeUndefined();
        expect(newWindowAddress("#files", here)).toBeUndefined();
    });
});

describe("asksNewTab", () => {

    const click = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };

    it("is Ctrl, Cmd, Shift, the middle button, or a link that names a new tab", () => {

        expect(asksNewTab({ ...click, ctrlKey: true }, "")).toBe(true);
        expect(asksNewTab({ ...click, metaKey: true }, "")).toBe(true);
        expect(asksNewTab({ ...click, shiftKey: true }, "")).toBe(true);
        expect(asksNewTab({ ...click, button: 1 }, "")).toBe(true);
        expect(asksNewTab(click, "_blank")).toBe(true);
    });

    it("is not a plain click, Alt+click or the right button", () => {

        expect(asksNewTab(click, "")).toBe(false);
        expect(asksNewTab(click, "_self")).toBe(false);
        expect(asksNewTab({ ...click, ctrlKey: true, altKey: true }, "")).toBe(false);
        expect(asksNewTab({ ...click, button: 2 }, "")).toBe(false);
    });
});
