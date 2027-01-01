// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as os from "os";
import * as path from "path";
import { describe, expect, it } from "vitest";

import type { PathJail } from "../../core/agent/providers/pathJail";
import { CHECK_OUTPUT_LIMIT, checkGate, checkLabel, checkPrompt, lastPart } from "../commandCheck";
import { serverSettingsFrom } from "../settings";

const root = path.join(os.tmpdir(), "eesha-check-root");

describe("what the check may do", () => {

    // The session's folders: everything under `root`.
    const jail = {
        escape: (input: { paths: string[] }) => {

            const asked = path.resolve(root, input.paths[0]);
            const relative = path.relative(root, asked);

            return relative.startsWith("..") || path.isAbsolute(relative) ? { asked, resolved: asked } : undefined;
        }
    } as unknown as PathJail;

    const gate = checkGate();

    it("reads inside the session's folders and keeps its to-do list, and never asks", () => {

        expect(gate.decide({ tool: "Read", what: "read", paths: ["package.json"] }, jail).verdict).toBe("allow");
        expect(gate.decide({ tool: "TodoWrite", what: "housekeeping" }, jail).verdict).toBe("allow");
    });

    it("runs no command at all, read-only ones included, and refuses edits, reads outside, the web and MCP", () => {

        for (const call of [
            { tool: "Bash", what: "command" as const, command: "git status" },
            { tool: "Bash", what: "command" as const, command: "node --version" },
            { tool: "Edit", what: "edit" as const, paths: ["a.ts"] },
            { tool: "Read", what: "read" as const, paths: ["../secret.txt"] },
            { tool: "WebFetch", what: "web" as const, url: "https://example.com" },
            { tool: "mcp", what: "mcp" as const, server: "s", mcpTool: "t" }
        ]) {

            const decision = gate.decide(call, jail);

            expect(decision.verdict, call.tool).toBe("deny");

            if (decision.verdict === "deny")
                expect(decision.reason).toContain("No command runs here");
        }
    });
});

describe("what the check is told", () => {

    const run = { code: "npm ci", language: "powershell", output: "npm ERR! missing package-lock.json", exit: 1, shell: "PowerShell 7", folder: "C:\\code\\web" };

    it("names the command, where it ran, the exit code and the output, and says to run nothing", () => {

        const prompt = checkPrompt(run, "Windows_NT 10.0");

        expect(prompt).toContain("```powershell\nnpm ci\n```");
        expect(prompt).toContain("It ran on Windows_NT 10.0, in PowerShell 7, in the folder C:\\code\\web.");
        expect(prompt).toContain("exit code 1");
        expect(prompt).toContain("npm ERR! missing package-lock.json");
        expect(prompt).toContain("Do not run any command");
        expect(prompt).toContain("one ```powershell code block");
    });

    it("says when there was no exit code, no output, or a machine it cannot read", () => {

        const prompt = checkPrompt({ code: "make", language: "bash", output: "", machine: "qmdev" });

        expect(prompt).toContain("did not end with an exit code");
        expect(prompt).toContain("(nothing)");
        expect(prompt).toContain("the machine \"qmdev\"");
        expect(prompt).toContain("you cannot read them");
    });

    it("sends only the end of long output, and says so", () => {

        const long = "a".repeat(CHECK_OUTPUT_LIMIT) + "THE ERROR";

        expect(lastPart(long)).toEqual({ text: long.slice(long.length - CHECK_OUTPUT_LIMIT), cut: true });
        expect(lastPart("short")).toEqual({ text: "short", cut: false });

        const prompt = checkPrompt({ ...run, output: long });

        expect(prompt).toContain("THE ERROR");
        expect(prompt).toContain(`only the last ${CHECK_OUTPUT_LIMIT} characters`);
        expect(prompt).not.toContain("a".repeat(CHECK_OUTPUT_LIMIT + 1));
    });

    it("fences output that holds a fence of its own so it cannot end early", () => {

        const prompt = checkPrompt({ ...run, output: "before\n```\nafter" });

        expect(prompt).toContain("````text\nbefore\n```\nafter\n````");
    });
});

describe("the button's model name", () => {

    const check = { runtime: "claude", model: "claude-haiku-4-5" };

    it("is the runtime's own name for the model, else its id", () => {

        expect(checkLabel(check, [{ id: "claude-haiku-4-5", name: "Haiku 4.5" }])).toBe("Haiku 4.5");
        expect(checkLabel(check, [{ id: "other" }])).toBe("claude-haiku-4-5");
        expect(checkLabel(check, undefined)).toBe("claude-haiku-4-5");
    });
});

describe("eesha.commandCheck in settings.json", () => {

    it("is read when it names a runtime and a model, and said and left out when not", () => {

        expect(serverSettingsFrom({ eesha: { commandCheck: { runtime: " claude ", model: "haiku" } } }).commandCheck).toEqual({ runtime: "claude", model: "haiku" });
        expect(serverSettingsFrom({}).commandCheck).toBeUndefined();

        const wrong = serverSettingsFrom({ eesha: { commandCheck: { runtime: "claude" } } });

        expect(wrong.commandCheck).toBeUndefined();
        expect(wrong.problems.join(" ")).toContain("eesha.commandCheck");
    });
});
