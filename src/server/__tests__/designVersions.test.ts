// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as path from "path";

import { beforeEach, describe, expect, it } from "vitest";

import { artifactsDir, dropArtifacts, versionsDir } from "../artifacts";
import { bringBack, designVersions, hasVersions, keepVersion, versionPage, versionText } from "../designVersions";
import { eeshaPath } from "../paths";

/** The versions of a session's designs. */

const folder = () => artifactsDir("chat-1");
const file = (name: string) => path.join(folder(), name);
const write = (name: string, text: string) => fs.writeFileSync(file(name), text);
const read = (name: string) => fs.readFileSync(file(name), "utf8");
const any = () => file("a.html");
const kinds = () => designVersions(any()).map(one => `${one.n} ${one.kind}`);

beforeEach(() => {

    for (const name of ["sessions", "design-versions", "trash"])
        fs.rmSync(eeshaPath(name), { recursive: true, force: true });

    fs.mkdirSync(folder(), { recursive: true });
});

describe("a version of the designs", () => {

    it("is kept for each change, and not when nothing changed or there is no design", () => {

        expect(keepVersion(any(), { kind: "ai" })).toBe(false);
        expect(hasVersions(any())).toBe(false);

        write("a.html", `<meta name="eesha-screen" content="phone">one`);
        expect(keepVersion(any(), { kind: "ai", text: "Make it" })).toBe(true);
        expect(keepVersion(any(), { kind: "ai", text: "Say hello" })).toBe(false);

        write("b.html", "two");
        keepVersion(any(), { kind: "ai" });

        expect(designVersions(any())).toEqual([
            { n: 1, kind: "ai", text: "Make it", at: expect.any(Number), pages: [{ path: file("a.html"), screen: "phone" }] },
            { n: 2, kind: "ai", at: expect.any(Number), pages: [{ path: file("a.html"), screen: "phone" }, { path: file("b.html") }] }
        ]);

        // The page that did not change is there once.
        expect(fs.readdirSync(versionsDir(folder()))).toHaveLength(3);
    });

    it("is one for changes by hand that follow each other, and goes when they are all taken back", () => {

        write("a.html", "one");
        keepVersion(any(), { kind: "ai" });

        for (const text of ["two", "three"]) {

            write("a.html", text);
            keepVersion(any(), { kind: "hand" });
        }

        expect(kinds()).toEqual(["1 ai", "2 hand"]);
        expect(versionPage(any(), 2)).toContain("three");

        write("a.html", "one");
        keepVersion(any(), { kind: "hand" });
        expect(kinds()).toEqual(["1 ai"]);
    });

    it("shows its page with the design system it had", () => {

        const system = (color: string) => `<style data-system>:root { --color-a: ${color} }</style>`;

        write("a.html", "<p>one</p>");
        write("design-system.html", system("#111111"));
        keepVersion(any(), { kind: "ai" });
        write("design-system.html", system("#222222"));
        keepVersion(any(), { kind: "ai" });

        expect(versionPage(any(), 1)).toContain("#111111");
        expect(versionPage(any(), 2)).toContain("#222222");

        for (const [asked, n] of [[any(), 3], [any(), NaN], [file("c.html"), 1], [eeshaPath("sessions", "a.html"), 1], [path.join(artifactsDir("none"), "a.html"), 1], [null, 1]] as const)
            expect(versionPage(asked, n)).toBeUndefined();
    });

    it("comes back whole, and what was there before it is kept", () => {

        write("a.html", "one");
        keepVersion(any(), { kind: "ai" });
        write("a.html", "two");
        write("b.html", "new page");
        keepVersion(any(), { kind: "ai" });

        // Not kept yet: the AI was stopped, or is not done.
        write("b.html", "not kept yet");

        expect(bringBack(any(), 1)).toEqual({ pages: [file("a.html")] });
        expect(read("a.html")).toBe("one");
        expect(fs.existsSync(file("b.html"))).toBe(false);
        expect(kinds()).toEqual(["1 ai", "2 ai", "3 ai", "4 back"]);
        expect(designVersions(any())[3]).toMatchObject({ of: 1 });

        expect(bringBack(any(), 3)).toEqual({ pages: [file("a.html"), file("b.html")] });
        expect(read("b.html")).toBe("not kept yet");
    });

    it("that cannot be read changes nothing", () => {

        write("a.html", "one");
        keepVersion(any(), { kind: "ai" });
        write("a.html", "two");
        keepVersion(any(), { kind: "ai" });

        for (const name of fs.readdirSync(versionsDir(folder())).filter(one => one !== "list.json"))
            fs.rmSync(path.join(versionsDir(folder()), name));

        expect(bringBack(any(), 1)).toHaveProperty("problem");
        expect(bringBack(any(), 9)).toHaveProperty("problem");
        expect(bringBack(eeshaPath("sessions", "a.html"), 1)).toHaveProperty("problem");
        expect(read("a.html")).toBe("two");

        fs.writeFileSync(path.join(versionsDir(folder()), "list.json"), JSON.stringify([null, { n: 1, at: 1, kind: "ai", pages: [{ name: "../x.html", hash: "a" }] }]));
        expect(designVersions(any())).toEqual([]);
    });

    it("goes when there are more than fifty, with the pages only it had", () => {

        for (let at = 1; at <= 52; at++) {

            write("a.html", `text ${at}`);
            keepVersion(any(), { kind: "ai" });
        }

        expect(kinds()).toHaveLength(50);
        expect(kinds()[0]).toBe("3 ai");
        expect(fs.readdirSync(versionsDir(folder()))).toHaveLength(51);
    });

    it("goes to the trash with the session", async () => {

        write("a.html", "one");
        keepVersion(any(), { kind: "ai" });

        await dropArtifacts("chat-1");

        expect(fs.existsSync(versionsDir(folder()))).toBe(false);
        expect(fs.readdirSync(eeshaPath("trash"))).toHaveLength(2);
    });

    it("is named by the person's words, also from a comment", () => {

        expect(versionText("Comment on the design `a.html`, on the part `h1`, seen at 390 px wide:\n\nMake it\nsmaller")).toBe("Make it smaller");
        expect(versionText("x".repeat(200))).toHaveLength(80);
        expect(versionText(" \n ")).toBeUndefined();
    });
});
