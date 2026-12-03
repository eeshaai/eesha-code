import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { Shell } from "./commands";
import { shellEnv } from "./shellEnv";

/*
 * Run as admin on a command block - Windows only. The command does not
 * run on the server: the picked shell opens in its own window as
 * administrator, once the person says Yes to the Windows prompt. The
 * window shows the command and waits for Enter before it runs it, then
 * stays open as an admin shell in the session's folder. What it prints
 * shows only in that window.
 *
 * Two files go to the temp folder: the command as the agent wrote it, and
 * a small start script that shows it, waits for Enter and runs it. They
 * are deleted when the command is read (PowerShell, Git Bash) or has run
 * (Command Prompt), or when the window does not open.
 *
 * Windows gives the admin window the person's own Windows environment,
 * not the server's: the names settings.json keeps away from commands do
 * not apply in it.
 */

/** What the admin window asks before it runs the command. */
export const ADMIN_ASK = "Press Enter to run it, or close this window to cancel";

/** Windows' code for "the person said No" to its admin prompt. */
const SAID_NO = 1223;

/** Whether Run as admin works on this machine. */
export function adminRunsHere(platform: NodeJS.Platform = process.platform): boolean {

    return platform === "win32";
}

/** One file to write: its text, and whether it starts with a UTF-8 BOM. */
export interface AdminFile {

    file: string;

    text: string;

    bom: boolean;
}

/** The two files of one admin window. */
export interface AdminFiles {

    /** The command, as the agent wrote it. */
    command: AdminFile;

    /** Shows the command, waits for Enter, runs it. */
    start: AdminFile;
}

/**
 * The files for `code` in `folder`. `base` is the path both are named
 * from, without an ending: `<base>-command.ps1` and `<base>.ps1`, say.
 */
export function adminFiles(shell: Shell, code: string, folder: string, base: string): AdminFiles {

    const title = `Eesha Code: this command runs as administrator in ${folder}`;

    switch (shell.kind) {

        case "powershell": {

            const command = `${base}-command.ps1`;
            const start = `${base}.ps1`;

            return {
                command: { file: command, text: code, bom: false },
                start: {
                    file: start,
                    text: [
                        `Set-Location -LiteralPath ${psQuote(folder)}`,
                        `$eeshaCommand = [System.IO.File]::ReadAllText(${psQuote(command)})`,
                        `Remove-Item -LiteralPath ${psQuote(command)}, ${psQuote(start)} -Force -ErrorAction SilentlyContinue`,
                        `Write-Host ${psQuote(title)} -ForegroundColor Yellow`,
                        "Write-Host ''",
                        "Write-Host $eeshaCommand",
                        "Write-Host ''",
                        `$null = Read-Host ${psQuote(ADMIN_ASK)}`,
                        // Dot: it runs as if typed at the prompt, so a folder or
                        // variable it sets stays for what you type next.
                        ". ([scriptblock]::Create($eeshaCommand))",
                        ""
                    ].join("\r\n"),
                    // Windows PowerShell reads a file with no BOM as the old code page.
                    bom: true
                }
            };
        }

        case "cmd": {

            const command = `${base}-command.cmd`;
            const start = `${base}.cmd`;

            return {
                command: { file: command, text: [...code.split(/\r?\n/), ""].join("\r\n"), bom: false },
                start: {
                    file: start,
                    text: [
                        "@echo off",
                        "chcp 65001 >nul",
                        `cd /d "${cmdPercent(folder)}"`,
                        `echo ${cmdEcho(title)}`,
                        "echo.",
                        `type "${cmdPercent(command)}"`,
                        "echo.",
                        "echo.",
                        `set /p "EESHA_GO=${cmdPercent(ADMIN_ASK)}: "`,
                        "set \"EESHA_GO=\"",
                        `call "${cmdPercent(command)}"`,
                        `del "${cmdPercent(command)}" 2>nul`,
                        // The prompt back for what you type next, and this
                        // file deleted - `(goto)` leaves it first, so cmd does
                        // not look for its next line.
                        "@echo on",
                        "@(goto) 2>nul & del \"%~f0\"",
                        ""
                    ].join("\r\n"),
                    bom: false
                }
            };
        }

        default: {

            const command = `${base}-command.sh`;
            const start = `${base}.sh`;

            return {
                command: { file: command, text: code.replace(/\r\n/g, "\n") + "\n", bom: false },
                start: {
                    file: start,
                    text: [
                        `cd ${shQuote(slashes(folder))}`,
                        `printf '%s\\n\\n' ${shQuote(title)}`,
                        `eesha_command=$(cat ${shQuote(slashes(command))})`,
                        `rm -f ${shQuote(slashes(command))} ${shQuote(slashes(start))}`,
                        "printf '%s\\n\\n' \"$eesha_command\"",
                        `read -r -p ${shQuote(`${ADMIN_ASK}: `)} _`,
                        "eval \"$eesha_command\"",
                        // A shell to type into, in the folder the command left.
                        "exec bash --login -i",
                        ""
                    ].join("\n"),
                    bom: false
                }
            };
        }
    }
}

/** The arguments the shell's admin window starts with, as one Windows command line. */
export function adminArgs(shell: Shell, start: string): string {

    switch (shell.kind) {

        case "powershell":
            // The start script is read as text, not run as a file, so the
            // machine's script policy needs no Bypass, and the window keeps
            // the person's own policy for what they type next.
            return `-NoExit -NoLogo -Command ". ([scriptblock]::Create([System.IO.File]::ReadAllText(${psQuote(start)})))"`;

        case "cmd":
            return `/k "${start}"`;

        default:
            return `"${slashes(start)}"`;
    }
}

/**
 * The script that asks Windows to open `EESHA_ADMIN_PROGRAM` as admin.
 * It ends with 0 when the window opened, 3 when the person said No, and
 * 2, with the reason on its error output, when Windows could not open it.
 */
export const OPEN_SCRIPT = [
    "$info = New-Object System.Diagnostics.ProcessStartInfo",
    "$info.FileName = $env:EESHA_ADMIN_PROGRAM",
    "$info.Arguments = $env:EESHA_ADMIN_ARGS",
    "$info.WorkingDirectory = $env:EESHA_ADMIN_FOLDER",
    "$info.UseShellExecute = $true",
    "$info.Verb = 'runas'",
    "try { $null = [System.Diagnostics.Process]::Start($info); exit 0 }",
    "catch {",
    "    $e = $_.Exception",
    "    while ($e -and $e -isnot [System.ComponentModel.Win32Exception]) { $e = $e.InnerException }",
    `    if ($e -and $e.NativeErrorCode -eq ${SAID_NO}) { exit 3 }`,
    "    [Console]::Error.WriteLine($(if ($e) { $e.Message } else { $_.Exception.Message }))",
    "    exit 2",
    "}"
].join("\n");

/** How asking for the admin window went. */
export type AdminOpened = { ok: true } | { problem: string };

let next = 1;

/**
 * Opens `shell` as admin in `folder`, with `code` shown and waiting for
 * Enter. Ends when the person has answered the Windows prompt.
 * `env`: the environment of the program that asks Windows - tests pass
 * their own. `program`: that program; tests pass a stand-in.
 */
export function openAsAdmin(shell: Shell, code: string, folder: string, options: {
    scriptFolder?: string;
    env?: () => Record<string, string>;
    program?: string;
} = {}): Promise<AdminOpened> {

    const scriptFolder = options.scriptFolder ?? path.join(os.tmpdir(), "eesha-runs");
    const files = adminFiles(shell, code, folder, path.join(scriptFolder, `${process.pid}-admin-${next++}`));

    const removeFiles = (): void => {

        for (const one of [files.command, files.start])
            fs.rmSync(one.file, { force: true });
    };

    return new Promise<AdminOpened>(resolve => {

        const end = (result: AdminOpened): void => {

            if ("problem" in result) {

                try {

                    removeFiles();

                } catch {

                    // Held open for a moment - the temp folder is cleaned by the system.
                }
            }

            resolve(result);
        };

        let child: ReturnType<typeof spawn>;

        try {

            const env = (options.env ?? shellEnv)();

            fs.mkdirSync(scriptFolder, { recursive: true });

            for (const one of [files.command, files.start])
                fs.writeFileSync(one.file, (one.bom ? "\uFEFF" : "") + one.text, "utf8");

            const windowsPowerShell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

            child = spawn(options.program ?? windowsPowerShell, [
                "-NoLogo", "-NoProfile", "-NonInteractive",
                "-EncodedCommand", Buffer.from(OPEN_SCRIPT, "utf16le").toString("base64")
            ], {
                cwd: folder,
                env: { ...env, EESHA_ADMIN_PROGRAM: shell.program, EESHA_ADMIN_ARGS: adminArgs(shell, files.start.file), EESHA_ADMIN_FOLDER: folder },
                stdio: ["ignore", "ignore", "pipe"],
                windowsHide: true
            });

        } catch (error) {

            return end({ problem: (error as Error).message });
        }

        let said = "";

        child.stderr?.on("data", (chunk: Buffer) => { said += chunk.toString("utf8"); });
        child.on("error", error => end({ problem: error.message }));

        child.on("close", code => {

            if (code === 0)
                return end({ ok: true });

            if (code === 3)
                return end({ problem: "You said No to the Windows prompt." });

            end({ problem: said.trim() || `Windows did not open it (code ${code}).` });
        });
    });
}

/** In single quotes for PowerShell. PowerShell also takes the curly quotes as quotes, so those are doubled too. */
function psQuote(text: string): string {

    return `'${text.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&")}'`;
}

/** In single quotes for a POSIX shell. */
function shQuote(text: string): string {

    return `'${text.replace(/'/g, "'\\''")}'`;
}

/** A Windows path with forward slashes, which Git Bash takes. */
function slashes(file: string): string {

    return file.replace(/\\/g, "/");
}

/** For a cmd line inside double quotes: only % is special there. */
function cmdPercent(text: string): string {

    return text.replace(/%/g, "%%");
}

/** For a cmd `echo` line: every special sign kept as text. */
function cmdEcho(text: string): string {

    return text.replace(/[%^&|<>()]/g, sign => sign === "%" ? "%%" : `^${sign}`);
}
