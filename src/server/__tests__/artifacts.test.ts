// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as path from "path";

import { beforeEach, describe, expect, it } from "vitest";

import { artifactsDir, designPage, designPages, designsIn, dropArtifacts, filesIn } from "../artifacts";
import { eeshaPath } from "../paths";
import { removeSession, writeSession } from "../sessions";

/** A session's artifacts folder, and the designs in it. */

beforeEach(() => {

    fs.rmSync(eeshaPath("sessions"), { recursive: true, force: true });
    fs.rmSync(eeshaPath("trash"), { recursive: true, force: true });
});

function write(chatId: string, name: string, text = "<p>hi</p>"): string {

    const file = path.join(artifactsDir(chatId), name);

    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);

    return file;
}

describe("designs", () => {

    it("are the HTML files right in the folder", () => {

        const login = write("chat-1", "login.html");

        write("chat-1", "notes.md");
        write("chat-1", "deep/other.html");

        expect([...designsIn(artifactsDir("chat-1")).keys()]).toEqual([login]);
        expect(designsIn(artifactsDir("none")).size).toBe(0);
    });

    it("are listed for the footer with every other file, also in folders inside, but not what tools install", () => {

        write("chat-1", "login.html");
        write("chat-1", "notes.md");
        write("chat-1", "deep/data.csv");
        write("chat-1", "node_modules/a/index.js");
        write("chat-1", ".git/config");

        const files = filesIn(artifactsDir("chat-1"));

        expect(files.map(file => file.name).sort()).toEqual(["deep/data.csv", "login.html", "notes.md"]);
        expect(files.every(file => fs.existsSync(file.path) && file.at > 0)).toBe(true);
        expect(filesIn(artifactsDir("none"))).toEqual([]);
    });

    it("are served with the script that picks parts, and nothing else is served", () => {

        const login = write("chat-1", "login.html");

        expect(designPage(login)).toMatch(/^<p data-eesha-at="0"><!--eesha:3-->hi<\/p>\n<script>[\s\S]*design\.picked[\s\S]*<\/script>\n$/);

        const key = eeshaPath("sessions", "key.html");

        fs.writeFileSync(key, "secret");

        for (const other of [
            null, "login.html", key, write("chat-1", "notes.md"), write("chat-1", "deep/other.html"),
            path.join(artifactsDir("chat-1"), "missing.html"), path.join(artifactsDir("chat-1"), "..", "key.html")
        ])
            expect(designPage(other)).toBeUndefined();
    });

    it("are listed as pages in the order the AI gave them, then by name, also when the asked one is gone", () => {

        const head = (place: number, screen: string) => `<head><meta name="eesha-page" content="${place}"><meta name="eesha-screen" content="${screen}"></head>`;
        const home = write("chat-1", "home.html", head(2, "phone"));
        const login = write("chat-1", "login.html", head(1, "watch"));
        const other = write("chat-1", "b.html");
        const first = write("chat-1", "a.html");

        write("chat-1", "notes.md");

        const pages = [{ path: login }, { path: home, screen: "phone" }, { path: first }, { path: other }];

        expect(designPages(home)).toEqual(pages);
        expect(designPages(path.join(artifactsDir("chat-1"), "gone.html"))).toEqual(pages);

        fs.writeFileSync(eeshaPath("key.html"), "secret");

        for (const asked of [undefined, "home.html", eeshaPath("key.html"), path.join(artifactsDir("none"), "a.html")])
            expect(designPages(asked)).toEqual([]);
    });

    it("are not served through a link that leads out of the folder", () => {

        const out = eeshaPath("elsewhere");

        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(path.join(out, "a.html"), "secret");
        fs.mkdirSync(eeshaPath("sessions"), { recursive: true });
        fs.symlinkSync(out, artifactsDir("chat-link"), "junction");

        expect(designPage(path.join(artifactsDir("chat-link"), "a.html"))).toBeUndefined();
    });
});

describe("a deleted session's artifacts folder", () => {

    it("goes to the trash, and one with nothing in it just goes", async () => {

        write("chat-1", "login.html");
        fs.mkdirSync(artifactsDir("chat-2"), { recursive: true });

        await dropArtifacts("chat-1");
        await dropArtifacts("chat-2");

        expect(fs.existsSync(artifactsDir("chat-1"))).toBe(false);
        expect(fs.existsSync(artifactsDir("chat-2"))).toBe(false);

        const trashed = fs.readdirSync(eeshaPath("trash"));

        expect(trashed).toHaveLength(1);
        expect(fs.existsSync(eeshaPath("trash", trashed[0]!, "chat-1-artifacts", "login.html"))).toBe(true);
    });

    it("stays while a copy made by going back uses it", async () => {

        const login = write("chat-1", "login.html");

        writeSession("chat-copy", { folders: [], scratch: false, scratchOf: "chat-1" });

        await dropArtifacts("chat-1");
        expect(fs.existsSync(login)).toBe(true);

        removeSession("chat-copy");

        await dropArtifacts("chat-1");
        expect(fs.existsSync(login)).toBe(false);
    });
});
