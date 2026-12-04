// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, describe, expect, it } from "vitest";

import { explorerFile, explorerFiles } from "../explorer";

/*
 * What File explorer reads with no session: the drives, a folder's files
 * and folders, and one file's text.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-explorer-"));

fs.mkdirSync(path.join(root, "src"));
fs.mkdirSync(path.join(root, "node_modules"));
fs.writeFileSync(path.join(root, "README.md"), "# Hello\n");
fs.writeFileSync(path.join(root, "image.bin"), Buffer.from([1, 0, 2]));

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("File explorer's files", () => {

    it("lists the drives at the top, by their letter - or / off Windows", async () => {

        const answer = await explorerFiles(undefined);

        expect("entries" in answer).toBe(true);

        const entries = "entries" in answer ? answer.entries : [];

        expect(entries.length).toBeGreaterThan(0);
        expect(entries.every(one => one.folder)).toBe(true);

        if (process.platform === "win32")
            expect(entries.every(one => /^[A-Z]:$/.test(one.name) && one.path === `${one.name}\\`)).toBe(true);
        else
            expect(entries).toEqual([{ name: "/", path: "/", folder: true }]);
    });

    it("gives the working folders that are there with the drives, each named by its full path", async () => {

        const answer = await explorerFiles(undefined, [root, path.join(root, "gone")]);

        expect("working" in answer && answer.working).toEqual([{ name: root, path: root, folder: true }]);
        expect("working" in await explorerFiles(undefined) && (await explorerFiles(undefined) as { working: unknown[] }).working).toEqual([]);
    });

    it("lists a folder as the files pane does: folders first, node_modules left out", async () => {

        expect(await explorerFiles(root)).toEqual({
            entries: [
                { name: "src", path: path.join(root, "src"), folder: true },
                { name: "image.bin", path: path.join(root, "image.bin"), folder: false },
                { name: "README.md", path: path.join(root, "README.md"), folder: false }
            ]
        });
    });

    it("refuses a path that is not a full one, and says why a folder cannot be read", async () => {

        expect(await explorerFiles("src")).toEqual({ problem: "Not a full folder path." });
        expect(await explorerFiles(42)).toEqual({ problem: "Not a full folder path." });
        expect("problem" in await explorerFiles(path.join(root, "gone"))).toBe(true);
    });
});

describe("File explorer's file text", () => {

    it("reads a text file anywhere, by its full path", () => {

        expect(explorerFile(path.join(root, "README.md"))).toEqual({ text: "# Hello\n" });
    });

    it("says why it shows no text: not a full path, a folder, a binary file", () => {

        expect(explorerFile("README.md")).toEqual({ problem: "Not a full file path." });
        expect(explorerFile(path.join(root, "src"))).toEqual({ problem: "Not a file." });
        expect((explorerFile(path.join(root, "image.bin")) as { problem: string }).problem).toContain("Not a text file.");
    });
});
