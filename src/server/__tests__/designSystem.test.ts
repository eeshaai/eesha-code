// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as path from "path";

import { beforeEach, describe, expect, it } from "vitest";

import { artifactsDir, changeDesign, designPage, designPages, designParts, undoDesign } from "../artifacts";
import { checkChange, stampOf } from "../designSource";
import { changedSystem, partsUsed, sharedStyle, withSystem } from "../designSystem";
import { eeshaPath } from "../paths";

/** The design system: one file whose style and parts every page of a session shares. */

const CSS = `
:root { --color-main: #112233; /* --color-main: #000000; */ --space-big: 24px }
@import "x;y{";
.button { padding: 8px 16px; color: red; &:hover { color: blue; } }
.card,
.button { gap: 1px }
.button {
  background: url("a;b}c");
  padding-top: 3px;
  color: var(--color-main)
}
@media (width < 1px) { .button { color: green; } }
`;

const SYSTEM = `<!DOCTYPE html>
<html><head><style>h2 { color: red }</style><style data-system>${CSS}</style></head>
<body>
<button class="button" data-part="button">Save</button>
<div class="card" data-part="card"><div>In</div></div>
<nav data-part="menu-bar"><a class="button" href="a.html">Start</a></nav>
</body></html>
`;

const PAGE = `<!DOCTYPE html>
<html><head><title>A</title><style>p { color: red }</style></head>
<body><div data-use="menu-bar"><div>old</div></div><p class="buttons">Hi</p><button class="wide button">Go</button><div data-use="none">kept</div></body></html>
`;

/** The shared style after a change. */
function cssAfter(change: Parameters<typeof changedSystem>[1]): string {

    const { source, after, by } = changedSystem(SYSTEM, change)!;
    const style = sharedStyle(source)!;

    expect(by).toBe(source.length - SYSTEM.length);
    expect(after).toBe(style.start);

    // Nothing outside the style changed.
    expect(source.slice(0, style.start) + CSS + source.slice(style.end)).toBe(SYSTEM);

    return source.slice(style.start, style.end);
}

describe("a page with a design system", () => {

    const marks = / data-eesha-at="s?\d+"|<!--eesha:s?\d+-->/g;

    it("gets the shared style before its own, and each shared part in the place it asks for", () => {

        const made = withSystem(PAGE, SYSTEM);
        const nav = `<nav data-part="menu-bar"><a class="button" href="a.html">Start</a></nav>`;

        expect(made.replace(marks, "")).toBe(PAGE
            .replace("<head>", `<head><style data-eesha-system>${CSS}</style>`)
            .replace(`<div data-use="menu-bar"><div>old</div></div>`, nav));

        // The marks say which file a part is in, and where.
        expect(made).toContain(`<nav data-eesha-at="s${SYSTEM.indexOf("<nav")}"`);
        expect(made).toContain(`<!--eesha:s${SYSTEM.indexOf("Start</a>")}-->Start`);
        expect(made).toContain(`<p data-eesha-at="${PAGE.indexOf("<p ")}"`);
    });

    it("keeps its doctype first when it has no head", () => {

        expect(withSystem("<!doctype html>\n<p>a</p>", SYSTEM)).toMatch(/^<!doctype html><style data-eesha-system>/);
        expect(withSystem("<p>a</p>", "<p>no style</p>").replace(marks, "")).toBe("<p>a</p>");
    });

    it("counts each component it uses, with those inside the shared parts", () => {

        expect([...partsUsed(PAGE, SYSTEM)].sort()).toEqual([["button", 2], ["menu-bar", 1]]);
    });
});

describe("a change to the design system", () => {

    it("to a named value changes the last one that counts, in its place", () => {

        expect(cssAfter({ token: "--color-main", value: "#445566" })).toBe(CSS.replace("--color-main: #112233;", "--color-main: #445566;"));
        expect(cssAfter({ token: "--space-big", value: "20px" })).toBe(CSS.replace("24px }", "20px }"));
        expect(changedSystem(SYSTEM, { token: "--no", value: "1px" })).toBeUndefined();
    });

    it("to a component goes into its own last rule, after what is there", () => {

        expect(cssAfter({ part: "button", set: { "color": "#445566", "padding-top": "var(--space-big)" } })).toBe(CSS.replace(
            `  background: url("a;b}c");
  padding-top: 3px;
  color: var(--color-main)
}`, `  background: url("a;b}c");
  color: #445566;
  padding-top: var(--space-big);
}`));
    });

    it("makes the rule when the component has none of its own", () => {

        expect(cssAfter({ part: "menu-bar", set: { gap: "4px" } })).toBe(`${CSS.trimEnd()}\n.menu-bar {\n  gap: 4px;\n}\n`);
        expect(changedSystem(SYSTEM, { part: "none", set: { gap: "4px" } })).toBeUndefined();
    });

    it("reads broken styles with no error", () => {

        for (const css of ["", "{", ".button {", ".button { color: \"", "/*", "a{b(", "}}", ".button{}", "\\"]) {

            const made = changedSystem(`<style>${css}</style><b data-part="button">a</b>`, { part: "button", set: { gap: "1px" } });

            expect(made?.source).toContain("gap: 1px;");
        }
    });

    it("is refused when it is not one of ours", () => {

        expect(checkChange({ part: "button", set: { color: "var(--color-main)" }, more: 1 })).toEqual({ part: "button", set: { color: "var(--color-main)" } });
        expect(checkChange({ token: "--a", value: "12px" })).toEqual({ token: "--a", value: "12px" });
        expect(checkChange({ at: 3, clear: true })).toEqual({ at: 3, clear: true });

        for (const bad of [
            { part: "a{", set: { gap: "1px" } }, { part: "a", set: {} }, { part: "a", set: { gap: "var(--a);x" } }, { part: "a", set: { position: "var(--a)" } },
            { token: "color", value: "1px" }, { token: "--a", value: "red" }, { token: "--a", value: "1px}" }, { clear: true }
        ])
            expect(checkChange(bad)).toBeUndefined();
    });
});

describe("a session's design system", () => {

    const file = (name: string) => path.join(artifactsDir("chat-1"), name);
    /** Not worked out here: the test home is set only when a test runs. */
    const system = () => file("design-system.html");

    beforeEach(() => {

        fs.rmSync(eeshaPath("sessions"), { recursive: true, force: true });
        fs.mkdirSync(artifactsDir("chat-1"), { recursive: true });
        fs.writeFileSync(file("a.html"), PAGE);
        fs.writeFileSync(file("b.html"), `<meta name="eesha-page" content="1"><b class="button">b</b>`);
        fs.writeFileSync(system(), SYSTEM);
    });

    it("comes first in the pages, and says how often its components are used", () => {

        expect(designPages(file("a.html")).map(page => path.basename(page.path))).toEqual(["design-system.html", "b.html", "a.html"]);
        expect(designParts(file("a.html"))).toEqual([{ name: "button", times: 3, pages: 2 }, { name: "card", times: 0, pages: 0 }, { name: "menu-bar", times: 1, pages: 1 }]);

        fs.rmSync(system());
        expect(designParts(file("a.html"))).toEqual([]);
        expect(designPage(file("a.html"))).not.toContain("<style data-eesha-system>");
    });

    it("is changed only in its own file, and one undo takes the change back on every page", () => {

        const change = { part: "button", set: { gap: "4px" } };

        expect(changeDesign(file("a.html"), stampOf(PAGE), change)).toHaveProperty("problem");

        const page = changeDesign(file("a.html"), stampOf(PAGE), { at: PAGE.indexOf("Hi"), text: "Ho" }) as { undo: number };
        const shared = changeDesign(system(), stampOf(SYSTEM), change) as { undo: number };

        // The later change has the larger number, so it is taken back first.
        expect(shared.undo).toBeGreaterThan(page.undo);
        expect(designPage(file("a.html"))).toContain("gap: 4px;");
        expect(designPage(file("b.html"))).toContain("gap: 4px;");

        expect(undoDesign(system())).toEqual({ undo: 0 });
        expect(fs.readFileSync(system(), "utf8")).toBe(SYSTEM);
        expect(fs.readFileSync(file("a.html"), "utf8")).toContain(">Ho<");
    });
});
