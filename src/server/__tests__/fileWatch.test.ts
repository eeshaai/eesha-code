import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";

import { FileWatch } from "../fileWatch";

/*
 * The files open in a page's editor area are watched, so a change on
 * disk is read again in its tab.
 */

const folders: string[] = [];
const watches: FileWatch[] = [];

function folder(): string {

    const made = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-file-watch-"));

    folders.push(made);

    return made;
}

function watch(changed: (file: string) => void): FileWatch {

    const made = new FileWatch(changed, 20);

    watches.push(made);

    return made;
}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

afterEach(() => {

    for (const one of watches.splice(0))
        one.close();

    for (const one of folders.splice(0))
        fs.rmSync(one, { recursive: true, force: true });
});

describe("watching open files", () => {

    it("says when a watched file changes, and not when another file in its folder does", async () => {

        const dir = folder();
        const open = path.join(dir, "notes.md");
        const other = path.join(dir, "other.md");

        fs.writeFileSync(open, "one");
        fs.writeFileSync(other, "one");

        // macOS can still tell a new watch about a write made just before
        // it started. The watch starts after those writes have settled, so
        // only the writes below can be heard.
        await wait(1000);

        const heard: string[] = [];
        watch(file => heard.push(file)).set([open]);

        fs.writeFileSync(other, "two");
        await wait(200);
        expect(heard).toEqual([]);

        fs.writeFileSync(open, "two");
        await expect.poll(() => heard, { timeout: 3000 }).toEqual([open]);
    });

    it("still says so after a program saves the file by renaming a new one over it", async () => {

        const dir = folder();
        const open = path.join(dir, "notes.md");

        fs.writeFileSync(open, "one");

        const heard: string[] = [];
        watch(file => heard.push(file)).set([open]);

        fs.writeFileSync(path.join(dir, "notes.md.tmp"), "two");
        fs.renameSync(path.join(dir, "notes.md.tmp"), open);
        await expect.poll(() => heard.length, { timeout: 3000 }).toBeGreaterThan(0);

        heard.length = 0;
        await wait(100);

        fs.writeFileSync(open, "three");
        await expect.poll(() => heard.length, { timeout: 3000 }).toBeGreaterThan(0);
    });

    it("stops watching a file taken off the list", async () => {

        const dir = folder();
        const open = path.join(dir, "notes.md");

        fs.writeFileSync(open, "one");

        const heard: string[] = [];
        const files = watch(file => heard.push(file));

        files.set([open]);
        files.set([]);

        fs.writeFileSync(open, "two");
        await wait(200);
        expect(heard).toEqual([]);
    });
});
