import { spawn, spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { pathToFileURL } from "url";

import { profilePath } from "../../../loader/profilePaths";

/*
 * Claude's Agent SDK, downloaded from npm the first time a Claude session
 * needs it.
 *
 * The SDK's licence says "All rights reserved", so Eesha Code's npm package
 * does not carry a copy of it. Instead, the first Claude session on a
 * machine runs `npm install` for the SDK into ~/.eesha/claude-agent-sdk/<version>,
 * with the person's own npm settings (a work registry, a proxy). Later
 * sessions use that copy.
 *
 * The SDK's optional packages hold Anthropic's Claude program, about 300 MB
 * for each system. They are left out: Eesha Code runs the Claude Code the
 * person already has (see claudeCli.ts). Its peer packages are left out too:
 * the SDK's sdk.mjs needs nothing else, which is how Eesha Code shipped it
 * up to 3.10.
 *
 * Running from source (the tests, `npm run build` on a checkout) the SDK
 * comes from node_modules, as any dev dependency does. build.js tells the
 * built code to download instead, through __CLAUDE_SDK_FROM__.
 */

/** The SDK version this build was tested with. A test keeps it equal to package-lock.json's. */
export const CLAUDE_SDK_VERSION = "0.3.341";

const PACKAGE = "@anthropic-ai/claude-agent-sdk";

/** Set by build.js to "download". Not set in the tests, where the SDK comes from node_modules. */
declare const __CLAUDE_SDK_FROM__: "download" | undefined;

/** The folder the SDK is downloaded into: ~/.eesha/claude-agent-sdk/<version>. */
export function claudeSdkFolder(version: string = CLAUDE_SDK_VERSION): string {

    return profilePath("claude-agent-sdk", version);
}

/** The SDK's code file inside such a folder. */
export function claudeSdkFile(folder: string): string {

    return path.join(folder, "node_modules", "@anthropic-ai", "claude-agent-sdk", "sdk.mjs");
}

/** What running npm gave back. */
export interface NpmResult {

    ok: boolean;

    output: string;
}

/** Runs npm with these arguments in this folder. A parameter so tests can pass a fake one. */
export type RunNpm = (args: readonly string[], cwd: string) => Promise<NpmResult>;

/** How long one npm download may take before it counts as failed. */
const NPM_LIMIT_MS = 5 * 60_000;

/** Runs the real npm. */
export const runNpm: RunNpm = (args, cwd) => runProgram("npm", args, cwd, NPM_LIMIT_MS);

/**
 * Runs a program and waits for it, but never longer than `limitMs`: it is
 * then stopped, and the answer says so. On Windows npm is npm.cmd, so it
 * goes through the shell; every argument is a fixed word. Exported for tests.
 */
export function runProgram(program: string, args: readonly string[], cwd: string, limitMs: number): Promise<NpmResult> {

    return new Promise(resolve => {

        let output = "";

        // Through the shell as one line, which Node accepts without a warning; the words need no quoting.
        const child = process.platform === "win32"
            ? spawn([program, ...args].join(" "), { cwd, shell: true, windowsHide: true })
            : spawn(program, [...args], { cwd, windowsHide: true });

        child.stdout.on("data", chunk => { output += String(chunk); });
        child.stderr.on("data", chunk => { output += String(chunk); });

        const timer = setTimeout(() => {

            // On Windows `child` is only the shell. Stopping it alone leaves npm running.
            if (process.platform === "win32" && child.pid !== undefined)
                spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
            else
                child.kill();

            // Answered here, not on "close": a program that does not stop would hold every session.
            resolve({ ok: false, output: `${output}\n${program} did not finish within ${limitMs / 1000} seconds, so it was stopped.` });
        }, limitMs);

        child.on("error", error => { clearTimeout(timer); resolve({ ok: false, output: output + error.message }); });
        child.on("close", code => { clearTimeout(timer); resolve({ ok: code === 0, output }); });
    });
}

/** The npm arguments: the one tested version, without the Claude program, without running any install script. */
export function installArguments(version: string = CLAUDE_SDK_VERSION): string[] {

    return ["install", `${PACKAGE}@${version}`, "--omit=optional", "--omit=peer", "--ignore-scripts", "--no-audit", "--no-fund"];
}

let ready: Promise<string> | undefined;

/**
 * The SDK's code file, downloaded first when it is not there yet.
 * Sessions that start at the same time share one download. A failed
 * download is tried again by the next session.
 */
export function ensureClaudeSdk(run: RunNpm = runNpm, log: (text: string) => void = () => undefined): Promise<string> {

    return ready ??= download(run, log).catch(error => {

        ready = undefined;

        throw error;
    });
}

/** Forgets the shared download. For tests. */
export function forgetClaudeSdk(): void {

    ready = undefined;
}

async function download(run: RunNpm, log: (text: string) => void): Promise<string> {

    const folder = claudeSdkFolder();
    const file = claudeSdkFile(folder);

    if (fs.existsSync(file))
        return file;

    const parent = path.dirname(folder);

    fs.mkdirSync(parent, { recursive: true });

    // Downloaded into a folder of its own, then renamed: a download cut
    // short never leaves a half-filled folder where the next start looks.
    const temp = fs.mkdtempSync(path.join(parent, `.${CLAUDE_SDK_VERSION}-`));

    try {

        log(`Downloading Claude's Agent SDK ${CLAUDE_SDK_VERSION} from npm. This happens once.`);

        fs.writeFileSync(path.join(temp, "package.json"), JSON.stringify({ private: true }));

        const result = await run(installArguments(), temp);

        if (!result.ok || !fs.existsSync(claudeSdkFile(temp)))
            throw new Error(
                `Eesha Code could not download Claude's Agent SDK ${CLAUDE_SDK_VERSION} from npm, which a claude session needs. `
                + `Check that npm can reach its registry, then start the session again. Or use the claude-cli runtime instead.\n\n`
                + lastLines(result.output));

        try {

            // A folder without the code file is broken, and a rename onto it fails.
            if (!fs.existsSync(file))
                await fs.promises.rm(folder, REMOVE);

            fs.renameSync(temp, folder);

        } catch (error) {

            // Another Eesha Code process finished the same download first.
            if (!fs.existsSync(file))
                throw new Error(
                    `Eesha Code downloaded Claude's Agent SDK but could not put it in ${folder}. `
                    + `Delete that folder if it is there, then start the session again.\n\n${(error as Error).message}`);
        }

        await removeOtherVersions(parent, log);

        return file;

    } finally {

        await removeQuietly(temp, log);
    }
}

/** Deletes copies of other SDK versions, left by an older Eesha Code. */
async function removeOtherVersions(parent: string, log: (text: string) => void): Promise<void> {

    for (const entry of fs.readdirSync(parent))
        if (entry !== CLAUDE_SDK_VERSION && !entry.startsWith("."))
            // eslint-disable-next-line no-await-in-loop
            await removeQuietly(path.join(parent, entry), log);
}

/** Windows refuses to delete a file another program has open, often only for a moment: tried a few times. */
const REMOVE = { recursive: true, force: true, maxRetries: 3, retryDelay: 100 };

/** Deletes a folder that is not needed. A failure is only logged: the SDK works without this. */
async function removeQuietly(folder: string, log: (text: string) => void): Promise<void> {

    try {

        await fs.promises.rm(folder, REMOVE);

    } catch (error) {

        log(`Could not delete ${folder}. ${(error as Error).message}`);
    }
}

function lastLines(text: string, count = 12): string {

    return text.trim().split(/\r?\n/).slice(-count).join("\n");
}

/**
 * Loads the SDK. `import()` because it is ESM-only and the code is
 * bundled as CommonJS. From source it comes from node_modules; in the
 * built package it is downloaded first.
 */
export async function importClaudeSdk(log?: (text: string) => void): Promise<unknown> {

    if (typeof __CLAUDE_SDK_FROM__ === "undefined" || __CLAUDE_SDK_FROM__ !== "download")
        return import("@anthropic-ai/claude-agent-sdk");

    return import(pathToFileURL(await ensureClaudeSdk(runNpm, log)).href);
}
