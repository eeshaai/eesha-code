// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, describe, expect, it } from "vitest";

import { findShells, type Shell } from "../commands";
import type { ToPage } from "../protocol";
import { argsOf, KEPT_OUTPUT, lastOutput, SessionShells } from "../sessionShells";

/*
 * The drawer's Shell tab: a real shell in a real terminal.
 */

type ShellMessage = Extract<ToPage, { type: "eesha.shell" }>;

const open: SessionShells[] = [];

afterEach(() => {

    for (const shells of open.splice(0))
        shells.endAll();
});

/** Command Prompt on Windows, the first shell elsewhere: they start fast and read no profile that could print. */
const plain = (): Shell => findShells().find(one => one.kind === "cmd") ?? findShells()[0]!;

function make() {

    const sent: ShellMessage[] = [];

    const shells = new SessionShells((_chatId, message) => {

        sent.push(message);

        // What xterm on the page does: the terminal on Windows asks what it is talking to.
        if (message.text?.includes("\x1b[c"))
            shells.type("chat-1", message.id, "\x1b[?1;2c");

    }, () => ({ ...process.env } as Record<string, string>));

    open.push(shells);

    return { shells, sent };
}

async function until(holds: () => boolean, what: string): Promise<void> {

    for (let tries = 0; tries < 400; tries++) {

        if (holds())
            return;

        await new Promise(resolve => setTimeout(resolve, 25));
    }

    throw new Error(`Waited too long for: ${what}`);
}

describe("a session's shell", () => {

    it("runs what is typed in the folder picked, and keeps what it printed for a page that comes back", async () => {

        const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-shell-")));

        fs.writeFileSync(path.join(folder, "in-this-folder.txt"), "");

        const { shells, sent } = make();

        expect(await shells.start("chat-1", plain(), folder)).toBeUndefined();

        const { id } = shells.view("chat-1")!;

        shells.type("chat-1", id, process.platform === "win32" ? "dir /b\r" : "ls\r");

        await until(() => shells.view("chat-1")!.text.includes("in-this-folder.txt"), "the folder's file");

        // Every piece starts where the one before ended, and together they are what a page that comes back gets.
        const view = shells.view("chat-1")!;

        expect(sent.map(one => one.text).join("")).toBe(view.text);
        expect(sent.every((one, index) => one.at === sent.slice(0, index).reduce((sum, before) => sum + before.text!.length, 0))).toBe(true);
        expect(view.at).toBe(view.text.length);
        expect(view.folder).toBe(folder);

        // A second one is refused while this one runs.
        expect(await shells.start("chat-1", plain(), folder)).toContain("End it first");
    }, 20_000);

    it("says how it ended, keeps its output, and can be started again", async () => {

        const { shells, sent } = make();

        await shells.start("chat-1", plain(), os.tmpdir());

        const { id } = shells.view("chat-1")!;

        shells.type("chat-1", id, "exit 3\r");

        await until(() => sent.some(one => one.ended), "the end");

        expect(shells.view("chat-1")!.ended).toEqual({ code: 3 });
        expect(shells.view("chat-1")!.text).toContain("exit 3");

        expect(await shells.start("chat-1", plain(), os.tmpdir())).toBeUndefined();
        expect(shells.view("chat-1")!.id).not.toBe(id);
        expect(shells.view("chat-1")!.ended).toBeUndefined();
    }, 20_000);

    it("ends when asked, and only by its own id", async () => {

        const { shells, sent } = make();

        await shells.start("chat-1", plain(), os.tmpdir());

        const { id } = shells.view("chat-1")!;

        await until(() => shells.view("chat-1")!.text.length > 0, "its first output");

        shells.end("chat-1", "another-id");
        expect(shells.view("chat-1")!.ended).toBeUndefined();

        shells.end("chat-1", id);
        await until(() => sent.some(one => one.ended), "the end");
    }, 20_000);

    it("keeps nothing of a deleted session", async () => {

        const { shells } = make();

        await shells.start("chat-1", plain(), os.tmpdir());
        shells.chatGone("chat-1");

        expect(shells.view("chat-1")).toBeUndefined();
    }, 20_000);

    it("does not start in a folder that is not there", async () => {

        const { shells } = make();

        expect(await shells.start("chat-1", plain(), path.join(os.tmpdir(), "eesha-not-there"))).toContain("not on this computer");
        expect(shells.view("chat-1")).toBeUndefined();
    });
});

describe("the shell's details", () => {

    it("keeps the last output from the start of a line", () => {

        const text = "first line\n" + "x".repeat(KEPT_OUTPUT - 5) + "\nlast";

        expect(lastOutput("short")).toBe("short");
        expect(lastOutput(text)).toBe("last");
    });

    it("starts Git Bash as a login shell, and a Mac's shell too", () => {

        const bash: Shell = { id: "bash", label: "bash", program: "bash", kind: "posix" };

        expect(argsOf(bash, "win32")).toEqual(["--login", "-i"]);
        expect(argsOf(bash, "darwin")).toEqual(["-l"]);
        expect(argsOf(bash, "linux")).toEqual([]);
    });
});
