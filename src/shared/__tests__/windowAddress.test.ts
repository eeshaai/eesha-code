import { describe, expect, it } from "vitest";

import { isPagePath, windowLink } from "../windowAddress";

/* A new app window opens only this server's own pages, with the key the server swaps for a cookie. */
describe("windowLink", () => {

    it("makes the full link of a page address, with the key", () => {

        expect(windowLink("/my-work/fix-login", 7420, "k1")).toBe("http://127.0.0.1:7420/my-work/fix-login?key=k1");
        expect(windowLink("/my-work?spec=auth", 7420, "k1")).toBe("http://127.0.0.1:7420/my-work?spec=auth&key=k1");
        expect(windowLink("/", 7420, "k1")).toBe("http://127.0.0.1:7420/?key=k1");
    });

    it("puts its own key in place of one the address carries", () => {

        expect(windowLink("/?key=other", 7420, "k1")).toBe("http://127.0.0.1:7420/?key=k1");
    });

    it("refuses another site, a route and a file of the server", () => {

        for (const address of [undefined, 7, "", "https://evil.example/", "//evil.example/", "/\\evil.example", "evil.example", "/api/folders", "/control/stop", "/assets/page.js", "/events", "/" + "a".repeat(4000)])
            expect(windowLink(address, 7420, "k1")).toBeUndefined();
    });
});

describe("isPagePath", () => {

    it("takes pages, and not the API, the stream, the command's routes or files", () => {

        expect(isPagePath("/")).toBe(true);
        expect(isPagePath("/settings/general")).toBe(true);
        expect(isPagePath("/my-work/fix-login")).toBe(true);
        expect(isPagePath("/apis-team")).toBe(true);
        expect(isPagePath("/events-board/today")).toBe(true);

        expect(isPagePath("/api")).toBe(false);
        expect(isPagePath("/api/chats")).toBe(false);
        expect(isPagePath("/events")).toBe(false);
        expect(isPagePath("/socket")).toBe(false);
        expect(isPagePath("/control/status")).toBe(false);
        expect(isPagePath("/assets/page.js")).toBe(false);
        expect(isPagePath("//evil.example")).toBe(false);
    });
});
