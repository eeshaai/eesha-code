import { execFile, spawn } from "child_process";

import { commandOnPath } from "../../../core/agent/providers/cliOnPath";
import { EnvService } from "../../../core/env/envService";
import type { Connector, SignInWay } from "./connector";

/*
 * Sign-in and tokens, through the command line program a connector
 * names in `signIn`.
 *
 * The program is used only to sign in and to hand out a token. The token
 * is kept in this process's memory until it runs out and is never
 * written anywhere. No personal access token is ever asked for.
 */

/** How long a run of the program may take, sign-in aside. */
const CLI_MS = 60_000;

/** How long a sign-in may wait for the browser. */
const SIGN_IN_MS = 10 * 60_000;

/** What the program said, cut to a few lines. */
export class CliError extends Error { }

/** The program's full path, or nothing when it is not installed. */
export function findCli(way: SignInWay): string | undefined {

    return commandOnPath(EnvService.machine(), way.cli);
}

/**
 * A .cmd file on Windows can only be started through the shell. Every
 * argument is fixed text from a connector's description, never anything
 * the person or the AI typed, so the shell sees nothing it could run.
 */
function needsShell(command: string): boolean {

    return process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
}

/**
 * The command as it is started. Through the shell the path goes in
 * quotes: it is often under "C:\Program Files", and without them the
 * shell stops at the space.
 */
function startable(command: string): string {

    return needsShell(command) ? `"${command}"` : command;
}

function shortText(text: string): string {

    return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 6).join("\n");
}

/** Runs the program and gives its output. A non-zero exit is a CliError with what it printed. */
function runCli(way: SignInWay, args: string[]): Promise<string> {

    const command = findCli(way);

    if (!command)
        return Promise.reject(new CliError(way.install));

    return new Promise((resolve, reject) => {

        execFile(startable(command), args, {
            env: { ...EnvService.machine(), ...way.env },
            windowsHide: true,
            timeout: CLI_MS,
            maxBuffer: 4 * 1024 * 1024,
            shell: needsShell(command)
        }, (error, stdout, stderr) => {

            if (error)
                return reject(new CliError(shortText(String(stderr || stdout || "")) || error.message));

            resolve(String(stdout));
        });
    });
}

/** The command that signs in as a person would type it, without its options: "gh auth login". */
export function signInCommand(way: SignInWay): string {

    const options = way.login.findIndex(one => one.startsWith("-"));

    return [way.cli, ...(options < 0 ? way.login : way.login.slice(0, options))].join(" ");
}

/** Who is signed in, or nothing when nobody is. */
export async function signedInAs(way: SignInWay): Promise<string | undefined> {

    try {

        return await way.account(args => runCli(way, args));

    } catch {

        return undefined;
    }
}

/** Where the web calls get their token from: `Tokens`, or a test's own. */
export interface TokenSource {

    /** `fresh`: ask the program again even when a token is kept - after the service refused it. */
    get(id: string, fresh?: boolean): Promise<string>;

    forget(id: string): void;
}

/** Tokens kept in memory, one per connector. */
export class Tokens implements TokenSource {

    private readonly kept = new Map<string, { value: string; until: number }>();

    private readonly asking = new Map<string, Promise<string>>();

    constructor(private readonly connectors: readonly Pick<Connector, "id" | "signIn">[]) { }

    get(id: string, fresh = false): Promise<string> {

        const kept = this.kept.get(id);

        if (!fresh && kept && kept.until > Date.now())
            return Promise.resolve(kept.value);

        let asking = this.asking.get(id);

        if (!asking) {

            asking = this.ask(id).finally(() => this.asking.delete(id));
            this.asking.set(id, asking);
        }

        return asking;
    }

    /** Forgets the kept token - after a sign-in, or a Disconnect. */
    forget(id: string): void {

        this.kept.delete(id);
    }

    private async ask(id: string): Promise<string> {

        const way = this.connectors.find(one => one.id === id)?.signIn;

        if (!way)
            throw new CliError(`${id} has no sign-in.`);

        const token = await way.token(args => runCli(way, args));

        this.kept.set(id, token);

        return token.value;
    }
}

/** What a sign-in shows while it runs. */
export interface SignInProgress {

    /** A line the program printed. */
    line?: string;

    /** A one-time code to type on the page the browser opened. */
    code?: string;

    /** The page to open when the browser did not open by itself. */
    url?: string;
}

export type SignInEnd = { ok: true; account?: string } | { problem: string };

export interface SignIn {

    done: Promise<SignInEnd>;

    stop(): void;
}

/**
 * The program's own sign-in. The browser opens. A one-time code and its
 * page are passed on as they are printed, so the Connectors page and the
 * terminal can show them.
 */
export function startSignIn(way: SignInWay, onProgress: (progress: SignInProgress) => void): SignIn {

    const command = findCli(way);

    if (!command)
        return { done: Promise.resolve({ problem: way.install }), stop: () => undefined };

    const child = spawn(startable(command), way.login, {
        env: { ...EnvService.machine(), ...way.loginEnv },
        windowsHide: true,
        shell: needsShell(command),
        stdio: ["pipe", "pipe", "pipe"]
    });

    let stopped = false;
    let said = "";

    const read = (part: Buffer) => {

        const text = part.toString("utf8");

        said = (said + text).slice(-4000);

        for (const line of text.split(/\r?\n/).map(one => one.trim()).filter(Boolean)) {

            const code = /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(line)?.[1];
            const url = /(https:\/\/\S+)/.exec(line)?.[1];

            onProgress({ line, ...(code ? { code } : {}), ...(url ? { url } : {}) });

            // Some programs wait for Enter before they open the browser.
            if (/press enter/i.test(line) && child.stdin.writable)
                child.stdin.write("\n");
        }
    };

    child.stdout.on("data", read);
    child.stderr.on("data", read);

    const timer = setTimeout(() => child.kill(), SIGN_IN_MS);

    const done = new Promise<SignInEnd>(resolve => {

        child.on("error", error => resolve({ problem: error.message }));

        child.on("close", async exitCode => {

            clearTimeout(timer);

            if (stopped)
                return resolve({ problem: "Sign-in stopped." });

            if (exitCode !== 0)
                return resolve({ problem: shortText(said) || `Sign-in ended with code ${exitCode}.` });

            const account = await signedInAs(way);

            resolve({ ok: true, ...(account ? { account } : {}) });
        });
    });

    return {
        done,
        stop: () => {

            stopped = true;
            child.kill();
        }
    };
}
