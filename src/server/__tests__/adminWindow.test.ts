// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { ADMIN_ASK, adminArgs, adminFiles, adminRunsHere, openAsAdmin } from "../adminWindow";
import { findShells, type Shell } from "../commands";

/*
 * Run as admin on a command block: the files the admin window gets, the
 * way its shell starts, and the start script run for real - without
 * admin, since a test cannot answer the Windows prompt.
 */

const powershell: Shell = { id: "powershell", label: "PowerShell", program: "powershell.exe", kind: "powershell" };
const cmd: Shell = { id: "cmd", label: "Command Prompt", program: "cmd.exe", kind: "cmd" };
const gitBash: Shell = { id: "gitbash", label: "Git Bash", program: "C:\\Git\\bin\\bash.exe", kind: "posix" };

describe("the files an admin window gets", () => {

    it("PowerShell: keeps the command as written, quotes the folder, waits for Enter, runs it at the prompt", () => {

        const files = adminFiles(powershell, "npm i -g x\nGet-Date", "C:\\code\\o'brien", "C:\\t\\1-admin-1");

        expect(files.command).toEqual({ file: "C:\\t\\1-admin-1-command.ps1", text: "npm i -g x\nGet-Date", bom: false });
        expect(files.start.file).toBe("C:\\t\\1-admin-1.ps1");
        expect(files.start.bom).toBe(true);
        expect(files.start.text).toContain("Set-Location -LiteralPath 'C:\\code\\o''brien'");
        expect(files.start.text).toContain(`$null = Read-Host '${ADMIN_ASK}'`);
        expect(files.start.text).toContain(". ([scriptblock]::Create($eeshaCommand))");
    });

    it("PowerShell: doubles the curly quotes too, which PowerShell also ends a string on", () => {

        const files = adminFiles(powershell, "x", "C:\\a\u2019b", "C:\\t\\1-admin-1");

        expect(files.start.text).toContain("Set-Location -LiteralPath 'C:\\a\u2019\u2019b'");
    });

    it("Command Prompt: keeps % and & as text, runs the command, deletes both files", () => {

        const files = adminFiles(cmd, "echo a\ncd", "C:\\100% & more", "C:\\t\\1-admin-1");

        expect(files.command.text).toBe("echo a\r\ncd\r\n");
        expect(files.start.text).toContain("cd /d \"C:\\100%% & more\"\r\n");
        expect(files.start.text).toContain("echo Eesha Code: this command runs as administrator in C:\\100%% ^& more\r\n");
        expect(files.start.text).toContain("call \"C:\\t\\1-admin-1-command.cmd\"\r\n");
        expect(files.start.text).toContain("@(goto) 2>nul & del \"%~f0\"");
    });

    it("Git Bash: forward slashes, single quotes kept, a login shell after", () => {

        const files = adminFiles(gitBash, "echo a\r\npwd", "C:\\code\\it's", "C:\\t\\1-admin-1");

        expect(files.command.text).toBe("echo a\npwd\n");
        expect(files.start.text).toContain("cd 'C:/code/it'\\''s'\n");
        expect(files.start.text).toContain("eval \"$eesha_command\"\n");
        expect(files.start.text.trimEnd().endsWith("exec bash --login -i")).toBe(true);
    });
});

describe("how the admin window's shell starts", () => {

    it("PowerShell stays open and reads the start script as text, so no script policy is changed", () => {

        expect(adminArgs(powershell, "C:\\t\\1-admin-1.ps1"))
            .toBe("-NoExit -NoLogo -Command \". ([scriptblock]::Create([System.IO.File]::ReadAllText('C:\\t\\1-admin-1.ps1')))\"");
    });

    it("Command Prompt stays open; Git Bash gets forward slashes", () => {

        expect(adminArgs(cmd, "C:\\t\\a b.cmd")).toBe("/k \"C:\\t\\a b.cmd\"");
        expect(adminArgs(gitBash, "C:\\t\\a.sh")).toBe("\"C:/t/a.sh\"");
    });

    it("works on Windows only", () => {

        expect(adminRunsHere("win32")).toBe(true);
        expect(adminRunsHere("darwin")).toBe(false);
        expect(adminRunsHere("linux")).toBe(false);
    });
});

/**
 * Runs a start script the way the admin window does, minus admin and
 * minus staying open, with Enter typed. What it printed.
 */
function runStart(shell: Shell, start: string, folder: string): Promise<string> {

    const args = shell.kind === "powershell"
        ? ["-NoLogo", "-NoProfile", "-Command", `. ([scriptblock]::Create([System.IO.File]::ReadAllText('${start}')))`]
        : shell.kind === "cmd" ? ["/d", "/c", start] : [start.replace(/\\/g, "/")];

    return new Promise((resolve, reject) => {

        const child = spawn(shell.program, args, { cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
        let text = "";

        child.stdout.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
        child.stderr.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
        child.on("error", reject);
        child.on("close", () => resolve(text));
        child.stdin.end("\r\n");
    });
}

describe.runIf(adminRunsHere())("the start script, run for real without admin", () => {

    for (const shell of adminRunsHere() ? findShells() : []) {

        it(`${shell.label}: shows the command, runs it in the folder after Enter, and deletes both files`, async () => {

            const folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-admin-run-"));
            const scripts = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-admin-scripts-"));

            // Writes a file in the folder it runs in, so the folder is proven too.
            const code = shell.kind === "powershell" ? "Set-Content -Path ran.txt -Value yes\nWrite-Output ran-ok"
                : shell.kind === "cmd" ? "echo yes> ran.txt\necho ran-ok" : "echo yes > ran.txt\necho ran-ok";

            const files = adminFiles(shell, code, folder, path.join(scripts, "1-admin-1"));

            for (const one of [files.command, files.start])
                fs.writeFileSync(one.file, (one.bom ? "\uFEFF" : "") + one.text, "utf8");

            const text = await runStart(shell, files.start.file, folder);

            expect(text).toContain(`this command runs as administrator in ${folder}`);
            expect(text).toContain(code.split("\n")[0]);
            expect(text).toContain("ran-ok");
            expect(fs.readFileSync(path.join(folder, "ran.txt"), "utf8").trim()).toBe("yes");
            expect(fs.readdirSync(scripts)).toEqual([]);

        }, 30_000);
    }
});

describe.runIf(adminRunsHere())("asking Windows for the admin window", () => {

    it("says why, and deletes both files, when Windows cannot open the shell", async () => {

        const scripts = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-admin-scripts-"));
        const missing: Shell = { ...powershell, program: path.join(scripts, "no-such-shell.exe") };

        const opened = await openAsAdmin(missing, "Get-Date", os.tmpdir(), { scriptFolder: scripts, env: () => ({ ...process.env } as Record<string, string>) });

        expect("problem" in opened && opened.problem).toBeTruthy();
        expect(fs.readdirSync(scripts)).toEqual([]);

    }, 30_000);

    it("does not start when its environment cannot be read, and says why", async () => {

        const scripts = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-admin-scripts-"));

        const opened = await openAsAdmin(powershell, "Get-Date", os.tmpdir(), {
            scriptFolder: scripts,
            env: () => { throw new Error("settings.json is not valid JSON"); }
        });

        expect(opened).toEqual({ problem: "settings.json is not valid JSON" });
        expect(fs.readdirSync(scripts)).toEqual([]);
    });
});
