import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useProfileDirectory } from "../../../loader/profilePaths";
import {
    CLAUDE_SDK_VERSION, claudeSdkFile, claudeSdkFolder, ensureClaudeSdk, forgetClaudeSdk, installArguments, RunNpm, runProgram
} from "../claudeProvider/sdkDownload";

/*
 * The Claude Agent SDK is downloaded from npm by the first Claude session,
 * not shipped in the package. These tests use a fake npm: no test downloads
 * anything.
 */

let profile: string;

beforeEach(() => {

    profile = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-sdk-"));
    useProfileDirectory(profile);
    forgetClaudeSdk();
});

afterEach(() => {

    useProfileDirectory(undefined);
    forgetClaudeSdk();
    fs.rmSync(profile, { recursive: true, force: true });
});

/** A fake npm that "installs" the SDK by writing its code file where npm would. */
function fakeNpm(calls: { args: readonly string[]; cwd: string }[], ok = true): RunNpm {

    return async (args, cwd) => {

        calls.push({ args, cwd });

        if (!ok)
            return { ok: false, output: "npm ERR! network request failed" };

        const file = claudeSdkFile(cwd);

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "export const query = () => undefined;\n");

        return { ok: true, output: "added 1 package" };
    };
}

/** Makes deleting these folders fail, as Windows does while another program has a file in them open. */
function refuseToDelete(which: (folder: string) => boolean) {

    const real = fs.promises.rm;

    return vi.spyOn(fs.promises, "rm").mockImplementation(async (folder, options) => {

        if (which(String(folder)))
            throw new Error("EBUSY: resource busy or locked");

        return real(folder, options);
    });
}

describe("the Claude Agent SDK download", () => {

    it("downloads the tested version once, without the Claude program and without install scripts", async () => {

        const calls: { args: readonly string[]; cwd: string }[] = [];

        const file = await ensureClaudeSdk(fakeNpm(calls));

        expect(file).toBe(claudeSdkFile(claudeSdkFolder()));
        expect(fs.existsSync(file)).toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0].args).toEqual(installArguments());
        expect(calls[0].args).toContain(`@anthropic-ai/claude-agent-sdk@${CLAUDE_SDK_VERSION}`);
        expect(calls[0].args).toEqual(expect.arrayContaining(["--omit=optional", "--omit=peer", "--ignore-scripts"]));

        // A later start finds the copy and does not run npm again.
        forgetClaudeSdk();

        expect(await ensureClaudeSdk(fakeNpm(calls))).toBe(file);
        expect(calls).toHaveLength(1);
    });

    it("shares one download between sessions that start together", async () => {

        const calls: { args: readonly string[]; cwd: string }[] = [];
        const npm = fakeNpm(calls);

        const [a, b] = await Promise.all([ensureClaudeSdk(npm), ensureClaudeSdk(npm)]);

        expect(a).toBe(b);
        expect(calls).toHaveLength(1);
    });

    it("says what failed, leaves no half-filled folder, and tries again next time", async () => {

        const calls: { args: readonly string[]; cwd: string }[] = [];

        await expect(ensureClaudeSdk(fakeNpm(calls, false))).rejects.toThrow(/could not download Claude's Agent SDK[\s\S]*network request failed/);

        expect(fs.existsSync(claudeSdkFolder())).toBe(false);
        expect(fs.readdirSync(path.dirname(claudeSdkFolder()))).toEqual([]);

        await ensureClaudeSdk(fakeNpm(calls));

        expect(calls).toHaveLength(2);
    });

    it("deletes the copy of another SDK version that an older Eesha Code left", async () => {

        const old = claudeSdkFolder("0.0.1");

        fs.mkdirSync(old, { recursive: true });

        await ensureClaudeSdk(fakeNpm([]));

        expect(fs.existsSync(old)).toBe(false);
        expect(fs.existsSync(claudeSdkFolder())).toBe(true);
    });

    it("repairs a version folder that has lost its code file", async () => {

        fs.mkdirSync(path.join(claudeSdkFolder(), "node_modules"), { recursive: true });
        fs.writeFileSync(path.join(claudeSdkFolder(), "package.json"), "{}");

        const file = await ensureClaudeSdk(fakeNpm([]));

        expect(fs.existsSync(file)).toBe(true);
    });

    it("still gives the SDK when an old copy cannot be deleted, and logs why", async () => {

        const old = claudeSdkFolder("0.0.1");
        const logged: string[] = [];

        fs.mkdirSync(old, { recursive: true });

        const rm = refuseToDelete(folder => folder === old);

        try {

            expect(fs.existsSync(await ensureClaudeSdk(fakeNpm([]), text => logged.push(text)))).toBe(true);

        } finally {

            rm.mockRestore();
        }

        expect(logged.join("\n")).toContain(`Could not delete ${old}. EBUSY`);
    });

    it("says what npm said, also when the download folder cannot be deleted", async () => {

        const rm = refuseToDelete(() => true);

        try {

            await expect(ensureClaudeSdk(fakeNpm([], false))).rejects.toThrow(/network request failed/);

        } finally {

            rm.mockRestore();
        }
    });

    it("stops a program that runs too long, with what it started, and answers", async () => {

        // Writes a file after 3 seconds, unless it is really stopped.
        fs.writeFileSync(path.join(profile, "slow.js"), "setTimeout(() => require('fs').writeFileSync('late.txt', ''), 3000);");

        const result = await runProgram("node", ["slow.js"], profile, 1000);

        expect(result.ok).toBe(false);
        expect(result.output).toContain("node did not finish within 1 seconds");

        await new Promise(resolve => setTimeout(resolve, 3000));

        expect(fs.existsSync(path.join(profile, "late.txt"))).toBe(false);
    });

    it("pins the same version package-lock.json installs, so what is downloaded is what was tested", () => {

        const lock = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "..", "..", "..", "package-lock.json"), "utf8")) as {
            packages: Record<string, { version?: string }>;
        };

        expect(lock.packages["node_modules/@anthropic-ai/claude-agent-sdk"].version).toBe(CLAUDE_SDK_VERSION);
    });
});

describe("the npm package", () => {

    it("does not ship the Claude Agent SDK", () => {

        const json = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "..", "..", "..", "package.json"), "utf8")) as {
            files: string[]; dependencies?: Record<string, string>;
        };

        expect(json.files.join(" ")).not.toMatch(/claude-agent-sdk/);
        expect(Object.keys(json.dependencies ?? {})).not.toContain("@anthropic-ai/claude-agent-sdk");
    });
});
