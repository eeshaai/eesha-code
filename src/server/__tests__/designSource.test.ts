// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as path from "path";

import { beforeEach, describe, expect, it } from "vitest";

import { artifactsDir, changeDesign, designPage, undoDesign } from "../artifacts";
import { changedSource, checkChange, markedSource, readSource, stampOf } from "../designSource";
import { eeshaPath } from "../paths";

/** Changing a design by hand: one place in its file changes, and nothing else. */

const PAGE = `<!DOCTYPE html>
<html>
<head><title>A < B</title><style>p > b { color: red }</style></head>
<body class='x'>
  <!-- <p>not this</p> -->
  <h1 style="color: red; background: url('data:a;b')">Hello &amp; <b>you</b> there</h1>
  <input disabled/><br>
  <p data-a="1 > 0">5 < 6</p>
  <script>document.write("<p>made</p>")</script>
</body>
</html>
`;

const textsOf = (source: string) => readSource(source).filter(one => one.kind === "text").map(one => source.slice(one.start, one.end).trim());
const tagsOf = (source: string) => readSource(source).filter(one => one.kind === "tag").map(one => source.slice(one.start, one.end));
const placeOf = (source: string, kind: "tag" | "text", has: string) => readSource(source).find(one => one.kind === kind && source.slice(one.start, one.end).includes(has))!.start;

describe("the places in a design's file", () => {

    it("are its start tags and texts, and nothing in a script, a style or a comment", () => {

        expect(textsOf(PAGE)).toEqual(["Hello &amp;", "you", "there", "5 < 6"]);
        expect(tagsOf(PAGE)).toEqual([
            "<html>", "<head>", "<title>", "<style>", "<body class='x'>", `<h1 style="color: red; background: url('data:a;b')">`, "<b>",
            "<input disabled/>", "<br>", `<p data-a="1 > 0">`, "<script>"
        ]);
    });

    it("are marked for the frame, and the marks are the only difference", () => {

        const marked = markedSource(PAGE);

        expect(marked).toContain(`<!--eesha:${placeOf(PAGE, "text", "you")}-->you`);
        expect(marked).toContain(`<input data-eesha-at="${placeOf(PAGE, "tag", "<input")}" disabled/>`);
        expect(marked.replace(/ data-eesha-at="\d+"|<!--eesha:\d+-->/g, "")).toBe(PAGE);
        expect(markedSource("<pre>\r\n  a</pre>")).toBe(`<pre data-eesha-at="0">\r\n<!--eesha:5-->  a</pre>`);
    });

    it("end at a tag that never ends, with no error", () => {

        for (const broken of ["", "<", "<p", "<p a='", "<p>a<!-- b", "<script>a", "a <b c=\"d>e"])
            expect(markedSource(broken).replace(/ data-eesha-at="\d+"|<!--eesha:\d+-->/g, "")).toBe(broken);
    });
});

describe("a change by hand", () => {

    it("to a text keeps the spaces around it and cannot add HTML", () => {

        const at = placeOf(PAGE, "text", "Hello");
        const changed = changedSource(PAGE, { at, text: "Bye <i>&" })!;

        expect(changed.source).toBe(PAGE.replace("Hello &amp; <b>", "Bye &lt;i&gt;&amp; <b>"));
        expect(changed.by).toBe(changed.source.length - PAGE.length);
    });

    it("to a style sets it after the ones there, or adds the attribute", () => {

        const h1 = changedSource(PAGE, { at: placeOf(PAGE, "tag", "<h1"), set: { "color": "#112233", "font-size": "20px" } })!;

        expect(h1.source).toContain(`<h1 style="background: url('data:a;b'); color: #112233; font-size: 20px">Hello`);

        const p = changedSource(PAGE, { at: placeOf(PAGE, "tag", "<p data"), set: { "gap": "4px" } })!;

        expect(p.source).toBe(PAGE.replace("<p data", `<p style="gap: 4px" data`));
        expect(p.by).toBe(p.source.length - PAGE.length);
        expect(changedSource(`<p style='font: "A B"'>a</p>`, { at: 0, set: { "gap": "1px" } })!.source).toBe(`<p style="font: &quot;A B&quot;; gap: 1px">a</p>`);
    });

    it("to a link writes it, changes it and takes it away, and leaves the rest of the tag", () => {

        const first = changedSource(PAGE, { at: placeOf(PAGE, "tag", "<h1"), link: { to: "a & b.html", how: "from-right" } })!;

        expect(first.source).toBe(PAGE.replace("<h1 ", `<h1 data-go="a &amp; b.html" data-go-with="from-right" `));
        expect(first.by).toBe(first.source.length - PAGE.length);

        const at = placeOf(first.source, "tag", "<h1");

        expect(changedSource(first.source, { at, link: { to: "back", how: "dissolve" } })!.source).toBe(PAGE.replace("<h1 ", `<h1 data-go="back" `));
        expect(changedSource(first.source, { at, link: { to: "", how: "dissolve" } })!.source).toBe(PAGE);
        expect(changedSource(`<a href="x.html">a</a>`, { at: 0, link: { to: "none", how: "from-left" } })!.source).toBe(`<a data-go="none" href="x.html">a</a>`);
    });

    it("that takes a part's own look away leaves its other styles", () => {

        expect(changedSource(`<p style="display: flex; padding: 4px; COLOR: red">a</p>`, { at: 0, clear: true })!.source).toBe(`<p style="display: flex">a</p>`);
        expect(changedSource(`<p style="color: red" id="a">a</p>`, { at: 0, clear: true })!.source).toBe(`<p id="a">a</p>`);
    });

    it("needs a place that is there", () => {

        expect(changedSource(PAGE, { at: 3, text: "a" })).toBeUndefined();
        expect(changedSource(PAGE, { at: placeOf(PAGE, "tag", "<h1"), text: "a" })).toBeUndefined();
    });

    it("is refused when it is not one of ours", () => {

        expect(checkChange({ at: 1, text: " a " })).toEqual({ at: 1, text: "a" });
        expect(checkChange({ at: 1, set: { "color": "#aabbcc", "margin-top": "-4px" } })).toEqual({ at: 1, set: { "color": "#aabbcc", "margin-top": "-4px" } });

        expect(checkChange({ at: 1, link: { to: "home.html", how: "instant", more: 1 } })).toEqual({ at: 1, link: { to: "home.html", how: "instant" } });

        for (const bad of [
            { at: 1, link: { to: "../a.html", how: "instant" } }, { at: 1, link: { to: "a.html", how: "spin" } }, { at: 1, link: { to: 1, how: "instant" } },
            undefined, null, "a", {}, { at: -1, text: "a" }, { at: 1.5, text: "a" }, { at: 1, text: "  " }, { at: 1, set: {} },
            { at: 1, set: { "color": "red" } }, { at: 1, set: { "color": "#aabbcc;x:y" } }, { at: 1, set: { "position": "fixed" } },
            { at: 1, set: { "padding-top": "-4px" } }, { at: 1, set: { "toString": "1px" } }, { at: 1, set: { "gap": 4 } }
        ])
            expect(checkChange(bad)).toBeUndefined();
    });
});

describe("a design's file", () => {

    const file = () => path.join(artifactsDir("chat-1"), "login.html");
    const now = () => fs.readFileSync(file(), "utf8");

    beforeEach(() => {

        fs.rmSync(eeshaPath("sessions"), { recursive: true, force: true });
        fs.mkdirSync(artifactsDir("chat-1"), { recursive: true });
        fs.writeFileSync(file(), PAGE);
    });

    it("takes changes one after the other, and gives them back one by one", () => {

        const first = changeDesign(file(), stampOf(PAGE), { at: placeOf(PAGE, "text", "you"), text: "everyone" });

        if ("problem" in first)
            throw new Error(first.problem);

        // The next text's mark, moved as the frame moves it.
        const next = changeDesign(file(), first.stamp, { at: placeOf(PAGE, "text", "there") + first.by, text: "here" });

        expect(next).toMatchObject({ undo: first.undo + 1 });
        expect(now()).toBe(PAGE.replace("<b>you</b> there", "<b>everyone</b> here"));
        expect(designPage(file())).toContain(`Number("${first.undo + 1}")`);

        expect(undoDesign(file())).toEqual({ undo: first.undo });
        expect(undoDesign(file())).toEqual({ undo: 0 });
        expect(now()).toBe(PAGE);
        expect(undoDesign(file())).toHaveProperty("problem");
    });

    it("refuses a change made on an older text, and never undoes over the AI's change", () => {

        const at = placeOf(PAGE, "text", "you");

        changeDesign(file(), stampOf(PAGE), { at, text: "all" });

        const before = now();

        expect(changeDesign(file(), stampOf(PAGE), { at, text: "none" })).toHaveProperty("problem");
        expect(now()).toBe(before);

        fs.writeFileSync(file(), "<p>by the AI</p>");
        expect(undoDesign(file())).toHaveProperty("problem");
        expect(now()).toBe("<p>by the AI</p>");
    });

    it("keeps the change that could not be taken back, when the file cannot be written", () => {

        changeDesign(file(), stampOf(PAGE), { at: placeOf(PAGE, "text", "you"), text: "all" });

        // A folder where the new text is written first: every write fails.
        const inTheWay = `${fs.realpathSync(file())}.${process.pid}.tmp`;

        fs.mkdirSync(inTheWay);
        expect(undoDesign(file())).toHaveProperty("problem");
        expect(changeDesign(file(), stampOf(now()), { at: placeOf(now(), "text", "there"), text: "x" })).toHaveProperty("problem");
        fs.rmdirSync(inTheWay);

        expect(undoDesign(file())).toEqual({ undo: 0 });
        expect(now()).toBe(PAGE);
    });

    it("is the only file that can be changed", () => {

        const other = eeshaPath("sessions", "key.html");

        fs.writeFileSync(other, "<p>a</p>");

        for (const asked of [other, "login.html", undefined, 1, path.join(artifactsDir("chat-1"), "..", "key.html")])
            expect(changeDesign(asked, stampOf("<p>a</p>"), { at: 3, text: "b" })).toHaveProperty("problem");

        expect(fs.readFileSync(other, "utf8")).toBe("<p>a</p>");
    });
});
