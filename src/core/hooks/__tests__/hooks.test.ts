import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { GateCall } from "../../agent/permissions/gate";
import { EnvService } from "../../env/envService";
import { afterTool, beforeTool, hooksOf, type HookPlace, type HookSetting, runHook, runLater, wakes } from "../hooks";

/*
 * Hooks (docs/phase-2/1-hooks.md): how settings.json writes one, how one
 * runs and what its exit code means, and the order of the before-tool
 * hooks of one call. Each hook here is a small node script.
 */

let folder: string;

/** A hook that runs `code` as a node script. */
function nodeHook(name: string, code: string, extra: Partial<HookSetting> = {}): HookSetting {

    const file = path.join(folder, `${name}.js`);

    fs.writeFileSync(file, code, "utf8");

    return { on: "beforeTool", run: `"${process.execPath}" "${file}"`, timeout: 10, ...extra };
}

const COMMAND: GateCall = { tool: "Bash", what: "command", command: "git push --force" };

/** The machine's whole environment - what a hook gets when nothing is denied. */
const machine = (): Record<string, string> => EnvService.machine();

let place: HookPlace;

beforeAll(() => {

    folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-hooks-"));
    place = { chatId: "chat-1", title: "Fix login", folder, runtime: "claude", env: machine };
});

afterAll(() => {

    fs.rmSync(folder, { recursive: true, force: true });
});

describe("hooksOf", () => {

    it("reads every key, and the default timeout when none is given", () => {

        expect(hooksOf([
            { on: "beforeTool", what: ["command", "edit"], run: "a", timeout: 5 },
            { on: "turnEnd", run: "b" }
        ], "s.json")).toEqual([
            { on: "beforeTool", what: ["command", "edit"], run: "a", timeout: 5 },
            { on: "turnEnd", run: "b", timeout: 30 }
        ]);
    });

    it("takes 'what' on an afterTool hook too", () => {

        expect(hooksOf([{ on: "afterTool", what: ["edit"], run: "a" }], "s.json"))
            .toEqual([{ on: "afterTool", what: ["edit"], run: "a", timeout: 30 }]);
    });

    it("refuses what it cannot run", () => {

        expect(() => hooksOf({}, "s.json")).toThrow(/'hooks' must be a list/);
        expect(() => hooksOf([{ on: "beforeTool" }], "s.json")).toThrow(/\.run must be the command/);
        expect(() => hooksOf([{ on: "beforeTool", run: "a", match: "x" }], "s.json")).toThrow(/unknown key 'match'/);
        expect(() => hooksOf([{ on: "turnEnd", run: "a", what: ["edit"] }], "s.json")).toThrow(/only for 'beforeTool'/);
        expect(() => hooksOf([{ on: "beforeTool", run: "a", what: ["housekeeping"] }], "s.json")).toThrow(/\.what must be a list of/);
        expect(() => hooksOf([{ on: "beforeTool", run: "a", timeout: 0 }], "s.json")).toThrow(/\.timeout must be/);
        expect(() => hooksOf([{ on: "beforeTool", run: "a", timeout: 601 }], "s.json")).toThrow(/at most 600/);
    });
});

describe("wakes", () => {

    it("wakes for the kinds asked for, never for the agent's own housekeeping", () => {

        const any: HookSetting = { on: "beforeTool", run: "a", timeout: 1 };
        const edits: HookSetting = { ...any, what: ["edit"] };

        expect(wakes(any, COMMAND)).toBe(true);
        expect(wakes(any, { tool: "TodoWrite", what: "housekeeping" })).toBe(false);
        expect(wakes(edits, COMMAND)).toBe(false);
        expect(wakes(edits, { tool: "Write", what: "edit", paths: [".env"] })).toBe(true);
        expect(wakes({ ...any, on: "turnEnd" }, COMMAND)).toBe(false);
    });

    it("wakes an afterTool hook only for the afterTool moment", () => {

        const after: HookSetting = { on: "afterTool", run: "a", timeout: 1, what: ["command"] };

        expect(wakes(after, COMMAND, "afterTool")).toBe(true);
        expect(wakes(after, COMMAND)).toBe(false);
        expect(wakes({ on: "beforeTool", run: "a", timeout: 1 }, COMMAND, "afterTool")).toBe(false);
        expect(wakes({ ...after, what: undefined }, { tool: "TodoWrite", what: "housekeeping" }, "afterTool")).toBe(false);
    });
});

describe("runHook", () => {

    it("goes on with exit code 0", async () => {

        expect(await runHook(nodeHook("ok", "process.exit(0)"), {}, folder, machine)).toEqual({ kind: "ok" });
    });

    it("blocks with exit code 2, its error output as the reason", async () => {

        const hook = nodeHook("no", "process.stderr.write('no force push'); process.exit(2)");

        expect(await runHook(hook, {}, folder, machine)).toEqual({ kind: "blocked", reason: "no force push" });
    });

    it("fails with any other exit code", async () => {

        const end = await runHook(nodeHook("one", "process.stderr.write('broken'); process.exit(1)"), {}, folder, machine);

        expect(end).toEqual({ kind: "failed", why: "it ended with exit code 1: broken" });
    });

    it("fails when it takes longer than its timeout", async () => {

        const end = await runHook(nodeHook("slow", "setTimeout(() => {}, 60000)", { timeout: 0.5 }), {}, folder, machine);

        expect(end).toEqual({ kind: "failed", why: "it took longer than 0.5 seconds" });
    });

    it("gets the event as one line of JSON on its input, in the session's folder", async () => {

        const hook = nodeHook("echo", [
            "let text = '';",
            "process.stdin.on('data', part => text += part);",
            "process.stdin.on('end', () => { process.stderr.write(JSON.stringify({ text, cwd: process.cwd() })); process.exit(2); });"
        ].join("\n"));

        const end = await runHook(hook, { on: "beforeTool", n: 1 }, folder, machine);

        expect(end.kind).toBe("blocked");

        const said = JSON.parse((end as { reason: string }).reason) as { text: string; cwd: string };

        expect(said.text).toBe(`{"on":"beforeTool","n":1}\n`);
        expect(fs.realpathSync(said.cwd)).toBe(fs.realpathSync(folder));
    });

    it("goes on when the hook never reads its input", async () => {

        expect(await runHook(nodeHook("deaf", "process.exit(0)"), { big: "x".repeat(200_000) }, folder, machine)).toEqual({ kind: "ok" });
    });

    it("starts with the environment it is given, and nothing else", async () => {

        const hook = nodeHook("env", "process.stderr.write(JSON.stringify({ given: process.env.HOOK_GIVEN ?? null, kept: process.env.HOOK_KEPT ?? null })); process.exit(2);");

        const env = (): Record<string, string> => new EnvService({
            env: { ...EnvService.machine(), HOOK_GIVEN: "yes", HOOK_KEPT: "secret" },
            denied: ["hook_kept"]
        }).spawnEnv();

        const end = await runHook(hook, {}, folder, env);

        expect(JSON.parse((end as { reason: string }).reason)).toEqual({ given: "yes", kept: null });
    });

    it("fails without starting when its environment cannot be read", async () => {

        const end = await runHook(nodeHook("never", "process.exit(0)"), {}, folder, () => { throw new Error("settings.json is not valid JSON"); });

        expect(end).toEqual({ kind: "failed", why: "it could not start: settings.json is not valid JSON" });
    });
});

describe("beforeTool", () => {

    it("goes on when every hook says so - the permission check decides then", async () => {

        expect(await beforeTool([nodeHook("a", "process.exit(0)")], COMMAND, place)).toBeUndefined();
    });

    it("refuses the call when a hook blocks it, and runs no hook after it", async () => {

        const marker = path.join(folder, "ran-after");
        const after = nodeHook("after", `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`);

        const decision = await beforeTool([nodeHook("block", "process.stderr.write('never force push\\nmore'); process.exit(2)"), after], COMMAND, place);

        expect(decision).toEqual({
            verdict: "deny",
            reason: "A hook blocked this: never force push\nmore",
            note: "Blocked by hook: never force push"
        });
        expect(fs.existsSync(marker)).toBe(false);
    });

    it("refuses the call when a hook fails", async () => {

        const hook = nodeHook("crash", "throw new Error('oops')");

        const decision = await beforeTool([hook], COMMAND, place);

        expect(decision?.verdict).toBe("deny");
        expect(decision?.note).toMatch(/^Hook failed: '.*crash\.js"' failed: it ended with exit code 1/);
    });

    it("gives the hook the call in the same shape on every runtime", async () => {

        const hook = nodeHook("shape", [
            "let text = '';",
            "process.stdin.on('data', part => text += part);",
            "process.stdin.on('end', () => { process.stderr.write(text.trim()); process.exit(2); });"
        ].join("\n"));

        const decision = await beforeTool([hook], COMMAND, place);
        const input = JSON.parse(decision!.reason.replace("A hook blocked this: ", "")) as Record<string, unknown>;

        expect(input).toEqual({
            on: "beforeTool",
            chatId: "chat-1",
            title: "Fix login",
            workspace: null,
            folder,
            runtime: "claude",
            tool: { name: "Bash", what: "command", command: "git push --force", paths: [], server: null, mcpTool: null, url: null, search: null }
        });
    });

    it("skips hooks for other kinds of call", async () => {

        const hook = nodeHook("edits", "process.exit(2)", { what: ["edit"] });

        expect(await beforeTool([hook], COMMAND, place)).toBeUndefined();
    });
});

describe("runLater", () => {

    it("runs only the hooks of its moment, with the moment's own fields", async () => {

        const out = path.join(folder, "turn-end.json");

        const turnEnd = nodeHook("end", [
            "let text = '';",
            "process.stdin.on('data', part => text += part);",
            `process.stdin.on('end', () => require('fs').writeFileSync(${JSON.stringify(out)}, text));`
        ].join("\n"), { on: "turnEnd" });

        const asked = nodeHook("asked", `require('fs').writeFileSync(${JSON.stringify(path.join(folder, "asked-ran"))}, 'x')`, { on: "asked" });

        await runLater([turnEnd, asked], "turnEnd", place, { outcome: "done" });

        expect(JSON.parse(fs.readFileSync(out, "utf8"))).toMatchObject({ on: "turnEnd", chatId: "chat-1", outcome: "done" });
        expect(fs.existsSync(path.join(folder, "asked-ran"))).toBe(false);
    });
});

describe("afterTool", () => {

    /** A hook that writes its input to `<name>.json` in the test folder. */
    function writing(name: string, extra: Partial<HookSetting> = {}): { hook: HookSetting; out: string } {

        const out = path.join(folder, `${name}.json`);

        const hook = nodeHook(name, [
            "let text = '';",
            "process.stdin.on('data', part => text += part);",
            `process.stdin.on('end', () => require('fs').writeFileSync(${JSON.stringify(out)}, text));`
        ].join("\n"), { on: "afterTool", ...extra });

        return { hook, out };
    }

    it("runs only afterTool hooks, with the call in the same shape as beforeTool and its outcome", async () => {

        const { hook, out } = writing("after-shape");
        const before = nodeHook("before-ran", `require('fs').writeFileSync(${JSON.stringify(path.join(folder, "before-ran"))}, 'x')`);

        await afterTool([before, hook], COMMAND, place, "failed");

        expect(JSON.parse(fs.readFileSync(out, "utf8"))).toEqual({
            on: "afterTool",
            chatId: "chat-1",
            title: "Fix login",
            workspace: null,
            folder,
            runtime: "claude",
            tool: { name: "Bash", what: "command", command: "git push --force", paths: [], server: null, mcpTool: null, url: null, search: null },
            outcome: "failed"
        });
        expect(fs.existsSync(path.join(folder, "before-ran"))).toBe(false);
    });

    it("runs only for the kinds of call it asked for, and never for the agent's own housekeeping", async () => {

        const edits = writing("after-edits", { what: ["edit"] });
        const any = writing("after-any");

        await afterTool([edits.hook, any.hook], COMMAND, place, "done");

        expect(fs.existsSync(edits.out)).toBe(false);
        expect(JSON.parse(fs.readFileSync(any.out, "utf8"))).toMatchObject({ on: "afterTool", outcome: "done", tool: { name: "Bash" } });

        fs.rmSync(any.out);

        await afterTool([any.hook], { tool: "TodoWrite", what: "housekeeping" }, place, "done");

        expect(fs.existsSync(any.out)).toBe(false);
    });

    it("never fails, whatever the hook does - a crash and exit code 2 included", async () => {

        const crash = nodeHook("after-crash", "throw new Error('oops')", { on: "afterTool" });
        const two = nodeHook("after-two", "process.exit(2)", { on: "afterTool" });
        const missing: HookSetting = { on: "afterTool", run: "no-such-command-anywhere-at-all", timeout: 10 };

        await expect(afterTool([crash, two, missing], COMMAND, place, "done")).resolves.toBeUndefined();
    });
});
