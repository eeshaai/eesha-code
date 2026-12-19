// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { designComment, designName, isDesignPath, partName, readFromDesign } from "../../shared/design";

/*
 * What the page and a design's frame say to each other.
 */

const DESIGN = "C:\\Users\\me\\.eesha\\sessions\\chat-1-artifacts\\login.html";
const look = {
    "color": "#112233", "background-color": "transparent", "font-size": 16, "font-weight": 400, "text-align": "left" as const,
    "padding-top": 1, "padding-left": 2, "margin-top": 3, "margin-bottom": 4, "gap": null, "border-radius": 5
};
const part = { eesha: "design.picked", clicked: true, selector: "main > button", tag: "button", text: "Sign in", width: 3, height: 4, editable: true, look };

describe("a message from a design's frame", () => {

    it("is read when it has the right shape, with its texts cut to one line", () => {

        expect(readFromDesign({ eesha: "design.ready", undo: 2, more: 1 })).toEqual({ eesha: "design.ready", undo: 2, system: 0 });
        expect(readFromDesign({ eesha: "design.scroll", x: 0, y: 12 })).toEqual({ eesha: "design.scroll", x: 0, y: 12 });

        expect(readFromDesign({ ...part, tag: "BUTTON", text: "Sign\n\n`in`", look: { ...look, more: 1 } })).toEqual(part);
        expect(readFromDesign({ eesha: "design.edit", stamp: "s", at: 4, text: "a", more: 1 })).toEqual({ eesha: "design.edit", stamp: "s", at: 4, text: "a" });

        const long = readFromDesign({ ...part, text: "x".repeat(500) });

        expect(long?.eesha === "design.picked" && long.text.length).toBe(120);
    });

    it("reads links only to a page beside it, or back", () => {

        expect(readFromDesign({ eesha: "design.go", to: "home.html", how: "from-right" })).toEqual({ eesha: "design.go", to: "home.html", how: "from-right" });
        expect(readFromDesign({ eesha: "design.go", to: "back", how: "spin" })).toEqual({ eesha: "design.go", to: "back", how: "dissolve" });
        expect(readFromDesign({ ...part, link: { to: "a b.html", how: "" } })).toEqual({ ...part, link: { to: "a b.html", how: "dissolve" } });
        expect(readFromDesign({ ...part, link: { to: "../a.html", how: "" } })).toEqual(part);

        for (const to of ["../a.html", "C:\\a.html", "https://x.y/a.html", "a.txt", "", "a\".html", 4])
            expect(readFromDesign({ eesha: "design.go", to, how: "" })).toBeUndefined();

        const spot = { to: "home.html", x: 1, y: 2, width: 3, height: 4 };

        expect(readFromDesign({ eesha: "design.links", links: [spot, null, { ...spot, x: "1" }, { ...spot, to: "/a" }] })).toEqual({ eesha: "design.links", links: [spot] });
    });

    it("reads what a part, a page and the named values have from the design system, and drops what cannot be", () => {

        const more = { component: "quiet-button", shared: "menu-bar", own: true, token: "--color-main", named: { color: "--color-main" } };

        expect(readFromDesign({ ...part, ...more })).toEqual({ ...part, ...more });
        expect(readFromDesign({ ...part, component: "a b", shared: "", own: 1, token: "color", named: { color: "x" } })).toEqual(part);

        const token = { name: "--color-main", kind: "color", value: "#112233" };

        expect(readFromDesign({ eesha: "design.system", tokens: [token, null, { ...token, value: "red" }, { ...token, kind: "text" }, { ...token, name: "a" }] }))
            .toEqual({ eesha: "design.system", tokens: [token] });

        const one = { selector: "p", tag: "p", kind: "text", value: "13px" };

        expect(readFromDesign({ eesha: "design.loose", loose: [one, { ...one, kind: "x" }, { ...one, selector: 1 }] })).toEqual({ eesha: "design.loose", loose: [one] });
        expect(readFromDesign({ eesha: "design.edit", stamp: "s", system: true, part: "button", set: { gap: "1px" } })).toEqual({ eesha: "design.edit", stamp: "s", system: true, part: "button", set: { gap: "1px" } });
    });

    it("is dropped when it is anything else", () => {

        for (const said of [
            undefined, "design.ready", { type: "sendText", text: "hi" }, { eesha: "request" },
            { eesha: "design.scroll", x: "1", y: 2 },
            { eesha: "design.edit", at: 4, text: "a" },
            { ...part, selector: "" },
            { ...part, width: NaN },
            { ...part, look: undefined },
            { ...part, look: { ...look, "color": "red" } },
            { ...part, look: { ...look, "gap": "4" } }
        ])
            expect(readFromDesign(said)).toBeUndefined();
    });
});

describe("a comment on a design", () => {

    it("names the file, the part and what it shows, then the person's words", () => {

        expect(designComment(DESIGN, { selector: "main > button", text: "Sign in" }, " Make it wider \n", 390))
            .toBe(`Comment on the design \`${DESIGN}\`, on the part \`main > button\`, which shows "Sign in", seen at 390 px wide:\n\nMake it wider`);

        expect(designComment(DESIGN, { selector: "nav > a", text: "", component: "link", shared: "menu-bar" }, "Bold", 390))
            .toBe(`Comment on the design \`${DESIGN}\`, on the part \`nav > a\`, which is the component \`link\` and comes from the part \`menu-bar\` in design-system.html, seen at 390 px wide:\n\nBold`);
        expect(designComment(DESIGN, { selector: "x", text: "Main", token: "--color-main" }, "Darker", 1280)).toBe(`Comment on the design \`${DESIGN}\`, on its value \`--color-main\`:\n\nDarker`);

        expect(designComment(DESIGN, { selector: "hr", text: "" }, "Remove it", 1280))
            .toBe(`Comment on the design \`${DESIGN}\`, on the part \`hr\`, seen at 1280 px wide:\n\nRemove it`);
    });
});

describe("the names a person sees", () => {

    it("are words, not a file name or a tag", () => {

        expect(designName(DESIGN)).toBe("Login");
        expect(designName("/a/sign-up_page.htm")).toBe("Sign up page");
        expect([partName("h2"), partName("button"), partName("section"), partName("body")]).toEqual(["Heading", "Button", "Box", "Whole design"]);
    });
});

describe("a design's path", () => {

    it("is only for an HTML file right in an artifacts folder", () => {

        expect(isDesignPath(DESIGN)).toBe(true);
        expect(isDesignPath("/home/me/.eesha/sessions/c-artifacts/a.htm")).toBe(true);
        expect(isDesignPath("/home/me/.eesha/sessions/c-artifacts/notes.md")).toBe(false);
        expect(isDesignPath("/home/me/.eesha/sessions/c-artifacts/deep/a.html")).toBe(false);
        expect(isDesignPath("/repo/index.html")).toBe(false);
    });
});
