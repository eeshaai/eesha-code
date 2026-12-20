import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useProfileDirectory } from "../../../loader/profilePaths";
import {
    CLAUDE_SDK_VERSION, claudeSdkFile, claudeSdkFolder, ensureClaudeSdk, forgetClaudeSdk, installArguments, RunNpm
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
