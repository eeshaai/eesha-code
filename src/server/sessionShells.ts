import { execFileSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import type { IPty } from "node-pty";

import type { Shell } from "./commands";
import type { SessionShellView, ToPage } from "./protocol";
import { shellEnv } from "./shellEnv";

/*
 * The shell of a session: the drawer's Shell tab. The person picks a
 * folder and a shell, and types into it. It is a real terminal (a "pty",
 * made by node-pty), so programs that ask a question, Ctrl+C, colours and
 * full-screen programs work.
 *
 * One shell per session. It belongs to the session, not to the browser
 * tab: closing the drawer, reloading the page or opening another session
 * leaves it running. It ends when the person ends it, when the session is
 * deleted, or when Eesha Code stops.
 *
 * What it printed last is kept here, so a page that comes back draws it
 * again. Each piece sent says where it starts (`at`, counted in
 * characters from the shell's start), so the page can tell what it has
 * already drawn.
 *
 * node-pty is an optional dependency: where it could not be installed,
 * everything else works and starting a shell says why it cannot.
 */

/** The most output kept for a page that comes back. Older lines are dropped. */
export const KEPT_OUTPUT = 400_000;

/** The most text taken in one request - the page sends a long paste in parts. */
export const TYPED_LIMIT = 100_000;

/** Output is collected this long before it is sent, so a busy program does not send thousands of small messages. */
const SEND_EVERY_MS = 12;

type ShellMessage = Extract<ToPage, { type: "eesha.shell" }>;

interface Running {

    id: string;

    label: string;

    folder: string;

    cols: number;

    rows: number;

    /** Gone once the shell ended. */
    pty?: IPty;

    /** The last output, up to KEPT_OUTPUT. */
    text: string;

    /** How many characters it has printed since it started, the ones not sent yet included. */
    printed: number;

    /** Printed and not sent yet. */
    waiting: string;

    timer?: ReturnType<typeof setTimeout>;

    ended?: { code: number };
}

/** The shells, by session id. */
export class SessionShells {

    private readonly shells = new Map<string, Running>();

    /** The sessions whose shell is starting now: a second click is refused. */
    private readonly starting = new Set<string>();

    /** `env`: the environment a shell starts with - the same rule as every command Eesha Code runs. A throw says why none can start. */
    constructor(
        private readonly send: (chatId: string, message: ShellMessage) => void,
        private readonly env: () => Record<string, string> = shellEnv) {
    }

    /** The session's shell as it is now, running or ended. */
    view(chatId: string): SessionShellView | undefined {

        const shell = this.shells.get(chatId);

        if (!shell)
            return undefined;

        // Sent first, so what this answer holds and what comes after it meet exactly.
        this.flush(chatId, shell);

        return {
            id: shell.id,
            label: shell.label,
            folder: shell.folder,
            cols: shell.cols,
            rows: shell.rows,
            text: shell.text,
            at: shell.printed,
            ...(shell.ended ? { ended: shell.ended } : {})
        };
    }

    /** Starts the session's shell. Gives why when it did not start. */
    async start(chatId: string, choice: Shell, folder: string): Promise<string | undefined> {

        if (this.starting.has(chatId) || this.shells.get(chatId)?.pty)
            return "This session has a shell already. End it first.";

        if (!path.isAbsolute(folder) || !isFolder(folder))
            return `That folder is not on this computer: ${folder}`;

        this.starting.add(chatId);

        try {

            const { spawn } = await loadPty();
            const size = { cols: 80, rows: 24 };

            const pty = spawn(choice.program, argsOf(choice), {
                name: "xterm-256color",
                ...size,
                cwd: folder,
                env: { ...this.env(), COLORTERM: "truecolor" },
                // Windows: the terminal files that come with node-pty. With
                // Windows' own, ending a shell starts a helper program that
                // can show a console window for a moment.
                ...(process.platform === "win32" ? { useConptyDll: true } : {})
            });

            const shell: Running = { id: crypto.randomUUID(), label: choice.label, folder, ...size, pty, text: "", printed: 0, waiting: "" };

            this.shells.set(chatId, shell);

            pty.onData(text => this.printed(chatId, shell, text));
            pty.onExit(({ exitCode }) => this.ended(chatId, shell, exitCode));

            return undefined;

        } catch (error) {

            return `The shell did not start. ${(error as Error).message}`;

        } finally {

            this.starting.delete(chatId);
        }
    }

    /** What the person typed or pasted. */
    type(chatId: string, id: string, text: string): void {

        this.running(chatId, id)?.write(text);
    }

    /** The terminal on the page has a new size. */
    resize(chatId: string, id: string, cols: number, rows: number): void {

        const shell = this.shells.get(chatId);
        const pty = this.running(chatId, id);

        if (!shell || !pty || (shell.cols === cols && shell.rows === rows))
            return;

        pty.resize(cols, rows);
        shell.cols = cols;
        shell.rows = rows;
    }

    /** Ends the shell and what runs in it. What it printed stays until the next start. */
    end(chatId: string, id: string): void {

        this.running(chatId, id)?.kill();
    }

    /** The session was deleted: its shell ends and nothing of it is kept. */
    chatGone(chatId: string): void {

        const shell = this.shells.get(chatId);

        this.shells.delete(chatId);

        if (shell) {

            clearTimeout(shell.timer);
            shell.pty?.kill();
        }
    }

    /** Eesha Code stops. */
    endAll(): void {

        for (const chatId of [...this.shells.keys()])
            this.chatGone(chatId);
    }

    private running(chatId: string, id: string): IPty | undefined {

        const shell = this.shells.get(chatId);

        return shell?.id === id ? shell.pty : undefined;
    }

    private printed(chatId: string, shell: Running, text: string): void {

        shell.text = lastOutput(shell.text + text);
        shell.printed += text.length;
        shell.waiting += text;

        shell.timer ??= setTimeout(() => this.flush(chatId, shell), SEND_EVERY_MS);
    }

    private flush(chatId: string, shell: Running): void {

        clearTimeout(shell.timer);
        shell.timer = undefined;

        const text = shell.waiting;

        shell.waiting = "";

        if (text && this.shells.get(chatId) === shell)
            this.send(chatId, { type: "eesha.shell", id: shell.id, at: shell.printed - text.length, text });
    }

    private ended(chatId: string, shell: Running, code: number): void {

        const pty = shell.pty;

        shell.pty = undefined;
        shell.ended = { code };

        this.flush(chatId, shell);

        if (this.shells.get(chatId) === shell)
            this.send(chatId, { type: "eesha.shell", id: shell.id, at: shell.printed, ended: shell.ended });

        // It ended by itself (`exit`): node-pty still holds its pipe on Windows until it is told to let go.
        if (process.platform === "win32") {

            try {

                pty?.kill();

            } catch {

                // Gone already.
            }
        }
    }
}

/** The end of `text`, up to KEPT_OUTPUT, from the start of a line - so no colour code is cut in two. */
export function lastOutput(text: string): string {

    if (text.length <= KEPT_OUTPUT)
        return text;

    const end = text.slice(text.length - KEPT_OUTPUT);
    const line = end.indexOf("\n");

    return line < 0 ? end : end.slice(line + 1);
}

/** How each shell starts when a person types into it. Their own profile is loaded, as in any terminal. */
export function argsOf(shell: Shell, platform: NodeJS.Platform = process.platform): string[] {

    if (shell.kind === "powershell")
        return ["-NoLogo"];

    if (shell.kind === "cmd")
        return [];

    // Git Bash finds its own programs only as a login shell. On a Mac every terminal starts one.
    return platform === "win32" ? ["--login", "-i"] : platform === "darwin" ? ["-l"] : [];
}

function isFolder(folder: string): boolean {

    try {

        return fs.statSync(folder).isDirectory();

    } catch {

        return false;
    }
}

async function loadPty(): Promise<typeof import("node-pty")> {

    let pty: typeof import("node-pty");

    try {

        pty = await import("node-pty");

    } catch {

        throw new Error("The package node-pty is not installed. On Linux npm has to build it, which needs Python, make and a C++ compiler. Install those, then install Eesha Code again.");
    }

    if (process.platform === "darwin")
        allowHelper();

    return pty;
}

/**
 * Mac: node-pty starts every shell through a small program of its own,
 * `spawn-helper`. Its npm package has that file without the right to run,
 * and then no shell starts. Given here.
 */
function allowHelper(): void {

    try {

        const helper = path.join(path.dirname(require.resolve("node-pty/package.json")), "prebuilds", `darwin-${process.arch}`, "spawn-helper");

        if ((fs.statSync(helper).mode & 0o111) === 0)
            execFileSync("chmod", ["+x", helper]);

    } catch {

        // Built on this computer, or not ours to change: the start says what is wrong.
    }
}
