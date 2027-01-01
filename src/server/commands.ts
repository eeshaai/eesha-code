import { type ChildProcess, spawn, spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { StringDecoder } from "string_decoder";

import { runnableCommand } from "../core/agent/providers/mcpServers";
import type { MachineSetting } from "../core/machines/machines";
import { shellEnv } from "./shellEnv";

/*
 * Run on a command block in the chat: the command the
 * agent wrote runs once, in a shell the person picked, in one of the
 * session's folders. What it prints goes back to the page as it comes.
 * It gets the server's environment without the names settings.json
 * denies (see shellEnv.ts) - background jobs, worktree setup and plan
 * commands run here too, so they get the same.
 * Nobody types into it - its input is closed, so a program that waits
 * for an answer gets end-of-input instead of hanging. No real terminal:
 * full-screen programs (vim, top) do not work here.
 *
 * The command is written to a script file and the shell runs that file.
 * That way a command of many lines, or one full of quotes, reaches the
 * shell exactly as the agent wrote it.
 *
 * A command block can also run on another machine - a Vagrant box, a
 * server over SSH, a Windows server - see `startOn` and `machineScript`.
 */

/** A shell the page offers. */
export interface Shell {

    /** What the page sends back. */
    id: string;

    /** What the list shows. */
    label: string;

    /** The program. */
    program: string;

    kind: "powershell" | "cmd" | "posix";
}

/** How a run ended. `code` is null when it was stopped or could not start. */
export interface RunEnd {

    code: number | null;

    ms: number;

    stopped?: true;

    problem?: string;
}

/** The longest command the page may send. */
export const COMMAND_LIMIT = 20_000;

/** The shells on this machine, the default one first. */
export function findShells(): Shell[] {

    return process.platform === "win32" ? windowsShells() : posixShells();
}

function windowsShells(): Shell[] {

    const shells: Shell[] = [];

    // PowerShell 7 when it is installed, else the one Windows ships.
    const pwsh = onPath("pwsh.exe");

    if (pwsh)
        shells.push({ id: "pwsh", label: "PowerShell", program: pwsh, kind: "powershell" });

    const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
    const windowsPowerShell = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

    if (fs.existsSync(windowsPowerShell))
        shells.push({ id: "powershell", label: pwsh ? "Windows PowerShell" : "PowerShell", program: windowsPowerShell, kind: "powershell" });

    shells.push({ id: "cmd", label: "Command Prompt", program: process.env.ComSpec ?? path.join(systemRoot, "System32", "cmd.exe"), kind: "cmd" });

    // Git Bash: next to the git on PATH, or where its installer puts it.
    // Never the `bash.exe` in System32 - that one is WSL.
    const git = onPath("git.exe");
    const bashes = [
        ...(git ? [path.join(path.dirname(git), "..", "bin", "bash.exe")] : []),
        path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe")
    ];
    const bash = bashes.find(file => fs.existsSync(file));

    if (bash)
        shells.push({ id: "gitbash", label: "Git Bash", program: path.resolve(bash), kind: "posix" });

    return shells;
}

function posixShells(): Shell[] {

    const shells: Shell[] = [];
    const seen = new Set<string>();

    const add = (program: string): void => {

        if (seen.has(program) || !fs.existsSync(program))
            return;

        seen.add(program);
        shells.push({ id: path.basename(program), label: path.basename(program), program, kind: "posix" });
    };

    // The person's own shell first - it is the default.
    if (process.env.SHELL)
        add(process.env.SHELL);

    for (const program of ["/bin/bash", "/bin/zsh", "/usr/bin/zsh", "/usr/bin/fish", "/opt/homebrew/bin/fish", "/bin/sh"])
        if (!shells.some(shell => shell.id === path.basename(program)))
            add(program);

    return shells;
}

/** The full path of a program on PATH, or undefined. */
function onPath(name: string): string | undefined {

    for (const folder of (process.env.PATH ?? "").split(path.delimiter)) {

        if (!folder)
            continue;

        const file = path.join(folder, name);

        if (fs.existsSync(file))
            return file;
    }

    return undefined;
}

/** The script file's text and name ending for a shell. */
export function scriptFor(shell: Shell, code: string): { text: string; ext: string; bom: boolean } {

    switch (shell.kind) {

        case "powershell":
            return {
                text: powershellScript(code),
                ext: ".ps1",
                // Windows PowerShell reads a file with no BOM as the old code page.
                bom: true
            };

        case "cmd":
            return { text: ["@echo off", "chcp 65001 >nul", ...code.split(/\r?\n/), ""].join("\r\n"), ext: ".cmd", bom: false };

        default:
            return { text: code.replace(/\r\n/g, "\n") + "\n", ext: ".sh", bom: false };
    }
}

/**
 * A PowerShell script file's text: UTF-8 out, no progress bars, and the
 * last program's exit code as the run's - what a terminal would show.
 * The same on this computer and on a Windows machine.
 */
function powershellScript(code: string): string {

    return [
        "$ProgressPreference = 'SilentlyContinue'",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        code,
        "if ($LASTEXITCODE) { exit $LASTEXITCODE }",
        ""
    ].join("\r\n");
}

/** How the shell is started on the script file. */
export function argsFor(shell: Shell, file: string): string[] {

    switch (shell.kind) {

        case "powershell":
            // Bypass is for this one process only: no setting is changed.
            return ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file];

        case "cmd":
            return ["/d", "/c", file];

        default:
            // Git Bash takes a Windows path with forward slashes.
            return [process.platform === "win32" ? file.replace(/\\/g, "/") : file];
    }
}

/** What a machine's script needs to know of it. */
type MachineTarget = Pick<MachineSetting, "name" | "shell" | "folder">;

/**
 * What a machine is sent on its input (docs/phase-2/6-machines.md): the
 * command inside a small script in the machine's own shell - see
 * {@link posixMachineScript} and {@link powershellMachineScript}. `end`
 * is for tests: the POSIX script's end line.
 */
export function machineScript(machine: MachineTarget, code: string, end?: string): string {

    return machine.shell === "powershell" ? powershellMachineScript(machine, code) : posixMachineScript(machine, code, end);
}

/** The message a machine gives when its folder is not there. */
function missingFolder(machine: MachineTarget): string {

    return `The folder ${machine.folder} is not on ${machine.name}. Check the machine's folder in settings.json.`;
}

/** Text in single quotes for sh: nothing in it is read as code. */
function shQuoted(text: string): string {

    return `'${text.replace(/'/g, "'\\''")}'`;
}

/**
 * The POSIX script. Plain sh, tried on bash, dash and busybox sh:
 *
 * 0. With a folder on the machine, the shell moves into it first. When it
 *    is not there, the shell says so and ends with code 1: the command
 *    does not run.
 * 1. The command goes into a file of its own in the machine's /tmp,
 *    readable only by its user, between two lines no command can hold
 *    (`end`, with a random part). Run from a file, a command of many
 *    lines or full of quotes reaches the shell as it was written, and a
 *    program in it that reads its input gets end-of-input, not the rest
 *    of the script.
 * 2. The file runs in the machine's shell - bash when the machine's
 *    shell is bash - in a session of its own when `setsid` is there, so
 *    Stop can end it and everything it started.
 * 3. A watcher reads the connection's input, which Eesha Code keeps open
 *    while the run goes. When it closes - Stop, or the connection is
 *    lost - the watcher ends the run. Without `setsid` only the shell
 *    running the file is ended.
 * 4. The rest sits in one `{ }` block: bash reads its input one byte at
 *    a time, and the block makes it read all of it before the watcher
 *    starts reading the same input.
 * 5. When the command is done, the watcher is ended and waited for, both
 *    with their errors hidden. Without the wait, bash (the `sh` of
 *    macOS) writes "Terminated: 15" and the watcher's line into the run's
 *    output when it sees the watcher end.
 *
 * The machine's shell then ends with the command's exit code.
 */
function posixMachineScript(machine: MachineTarget, code: string, end = `EESHA_SCRIPT_END_${crypto.randomBytes(8).toString("hex")}`): string {

    const body = code.replace(/\r\n/g, "\n").replace(/\n?$/, "\n");

    return [
        ...(machine.folder ? [`cd ${shQuoted(machine.folder)} 2>/dev/null || { printf '%s\\n' ${shQuoted(missingFolder(machine))} >&2; exit 1; }`] : []),
        "umask 077",
        "__eesha_file=/tmp/eesha-run-$$.sh",
        `cat > "$__eesha_file" <<'${end}'`,
        body + end,
        "{",
        "exec 3<&0",
        "if command -v setsid >/dev/null 2>&1; then",
        "  setsid \"${BASH:-sh}\" \"$__eesha_file\" </dev/null 3<&- &",
        "else",
        "  \"${BASH:-sh}\" \"$__eesha_file\" </dev/null 3<&- &",
        "fi",
        "__eesha_run=$!",
        "{ cat <&3; kill -TERM -$__eesha_run || kill -TERM $__eesha_run; } >/dev/null 2>&1 &",
        "__eesha_watch=$!",
        "exec 3<&-",
        "wait $__eesha_run",
        "__eesha_code=$?",
        "{ kill $__eesha_watch; wait $__eesha_watch; } 2>/dev/null",
        "rm -f \"$__eesha_file\"",
        "exit $__eesha_code",
        "}",
        ""
    ].join("\n");
}

/** Text as base64 of its UTF-8, for the PowerShell script. */
function base64(text: string): string {

    return Buffer.from(text, "utf8").toString("base64");
}

/**
 * The PowerShell script, for a Windows machine whose program runs
 * `powershell -Command -` (or `pwsh`). Tried on Windows PowerShell 5.1,
 * started straight and through cmd as Windows' SSH server starts it.
 *
 * It is one line. PowerShell reads `-Command -` input one line at a
 * time, the way a console does, so a command of many lines sent as it is
 * could be cut where a line looks complete. Every text in it - the
 * command, the folder, the message - goes as base64 of its UTF-8: the
 * line is plain ASCII, so the machine's code page cannot change it, and
 * no quote in the text can end a string.
 *
 * 1. With a folder on the machine that is not there, it says so and ends
 *    with code 1: the command does not run.
 * 2. The command goes into a file of its own in the user's temp folder,
 *    the same script a PowerShell of this computer runs (see
 *    `powershellScript`).
 * 3. That file runs in a PowerShell of its own - the same program as
 *    this one - in the folder, with its input closed, so a command that
 *    asks gets end-of-input. Its output goes straight to the connection.
 * 4. Meanwhile this one reads the connection's input, which Eesha Code
 *    keeps open while the run goes. When it closes - Stop, or the
 *    connection is lost - it ends that PowerShell and everything it
 *    started (`taskkill /T`).
 * 5. The file is deleted, and this PowerShell ends with the command's
 *    exit code.
 */
function powershellMachineScript(machine: MachineTarget, code: string): string {

    return [
        "$ProgressPreference='SilentlyContinue'",
        "$__eesha_utf8=New-Object Text.UTF8Encoding $false",
        "[Console]::OutputEncoding=$__eesha_utf8",
        "function __eesha_text($b){$__eesha_utf8.GetString([Convert]::FromBase64String($b))}",
        `$__eesha_dir=__eesha_text '${base64(machine.folder ?? "")}'`,
        `if($__eesha_dir -and -not (Test-Path -LiteralPath $__eesha_dir -PathType Container)){[Console]::Error.WriteLine((__eesha_text '${base64(machine.folder ? missingFolder(machine) : "")}'));exit 1}`,
        "$__eesha_file=Join-Path ([IO.Path]::GetTempPath()) ('eesha-run-'+$PID+'.ps1')",
        `[IO.File]::WriteAllText($__eesha_file,(__eesha_text '${base64(powershellScript(code))}'),(New-Object Text.UTF8Encoding $true))`,
        "$__eesha_start=New-Object Diagnostics.ProcessStartInfo",
        "$__eesha_start.FileName=(Get-Process -Id $PID).Path",
        "$__eesha_start.Arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"'+$__eesha_file+'\"'",
        "$__eesha_start.UseShellExecute=$false",
        "$__eesha_start.RedirectStandardInput=$true",
        "if($__eesha_dir){$__eesha_start.WorkingDirectory=$__eesha_dir}",
        "$__eesha_run=[Diagnostics.Process]::Start($__eesha_start)",
        "$__eesha_run.StandardInput.Close()",
        "$__eesha_in=[Console]::OpenStandardInput()",
        "$__eesha_byte=New-Object byte[] 1",
        "$__eesha_read=$__eesha_in.ReadAsync($__eesha_byte,0,1)",
        "while(-not $__eesha_run.WaitForExit(200)){if($__eesha_read.IsCompleted){if($__eesha_read.Result -eq 0){& taskkill.exe /PID $__eesha_run.Id /T /F 2>$null|Out-Null;break};$__eesha_read=$__eesha_in.ReadAsync($__eesha_byte,0,1)}}",
        "$__eesha_run.WaitForExit()",
        "$__eesha_code=$__eesha_run.ExitCode",
        "Remove-Item -LiteralPath $__eesha_file -Force -ErrorAction SilentlyContinue",
        "exit $__eesha_code"
    ].join(";") + "\n";
}

interface Run {

    id: string;

    /** The page that started it. */
    view: string;

    stop(): void;
}

/**
 * The runs going now. Output and the end are handed to `send` with the
 * id of the page that started the run; the server finds that page's
 * stream when it sends, so a stream that reconnects keeps getting it.
 */
export class CommandRuns {

    private readonly runs = new Map<string, Run>();

    private next = 1;

    /** `env`: the environment each run starts with, read at its start. A throw means the run does not start, and says why. Tests pass their own. */
    constructor(
        private readonly send: (view: string, id: string, part: { text: string } | { done: RunEnd }) => void,
        private readonly scriptFolder: string = path.join(os.tmpdir(), "eesha-runs"),
        private readonly env: () => Record<string, string> = shellEnv) {
    }

    /** Starts `code` in `folder` with `shell`. Gives the run's id; what it prints comes through `send`. */
    start(view: string, shell: Shell, code: string, folder: string): string {

        const id = `run-${this.next++}`;
        const script = scriptFor(shell, code);
        const file = path.join(this.scriptFolder, `${process.pid}-${id}${script.ext}`);

        // Git Bash on Windows: the programs the shell starts are tracked
        // by Git Bash itself, and Windows' tree kill does not reach them
        // (a `sleep` outlived Stop). The shell writes its own Git Bash
        // process id first, so Stop can end its whole group the Git Bash
        // way - see `stopGitBashGroup`.
        const pidFile = process.platform === "win32" && shell.kind === "posix" ? `${file}.pid` : undefined;

        if (pidFile)
            script.text = `echo $$ > '${pidFile.replace(/\\/g, "/").replace(/'/g, "'\\''")}'\n${script.text}`;

        return this.follow(view, id, {

            open: () => {

                const env = this.env();

                fs.mkdirSync(this.scriptFolder, { recursive: true });
                fs.writeFileSync(file, (script.bom ? "\uFEFF" : "") + script.text, "utf8");

                return spawn(shell.program, argsFor(shell, file), {
                    cwd: folder,
                    env,
                    stdio: ["ignore", "pipe", "pipe"],
                    windowsHide: true,
                    // Its own process group, so Stop takes what it started too.
                    detached: process.platform !== "win32"
                });
            },

            beforeStop: () => {

                if (pidFile)
                    stopGitBashGroup(shell, pidFile);
            },

            cleanUp: () => {

                try {

                    fs.rmSync(file, { force: true });

                    if (pidFile)
                        fs.rmSync(pidFile, { force: true });

                } catch {

                    // Still held open for a moment on Windows - the temp folder is cleaned by the system.
                }
            }
        });
    }

    /**
     * Starts `code` on a machine (docs/phase-2/6-machines.md): its program
     * starts in the machine's host folder on this computer, and gets
     * `machineScript` on its input. The input stays open while the run
     * goes; Stop closes it and ends the program, and the machine then
     * ends the command. Gives the run's id; what it prints comes through
     * `send`.
     */
    startOn(view: string, machine: MachineSetting, code: string): string {

        const id = `run-${this.next++}`;

        return this.follow(view, id, {

            open: () => {

                const env = this.env();
                const folder = machine.hostFolder ?? os.homedir();

                if (!fs.existsSync(folder))
                    throw new Error(`The host folder settings.json gives for ${machine.name} is not on this computer: ${folder}`);

                // An npm-style `.cmd` program on Windows starts through cmd - the same rule as a runtime's command.
                const { command, args } = runnableCommand(machine.command, machine.args) ?? { command: machine.command, args: machine.args };

                const child = spawn(command, args, {
                    cwd: folder,
                    env,
                    stdio: ["pipe", "pipe", "pipe"],
                    windowsHide: true,
                    detached: process.platform !== "win32"
                });

                // The program can end before it reads everything - it could not reach the machine.
                child.stdin.on("error", () => undefined);
                child.stdin.write(machineScript(machine, code));

                return child;
            },

            // The machine hears Stop as its input closing.
            beforeStop: child => child.stdin?.end()
        });
    }

    /**
     * The part every run shares: `open` starts the program (a throw means
     * it did not start, and says why); what it prints goes to `send` as it
     * comes, then how it ended. `beforeStop` runs first on Stop, `cleanUp`
     * once it ended either way.
     */
    private follow(view: string, id: string, how: { open(): ChildProcess; beforeStop?(child: ChildProcess): void; cleanUp?(): void }): string {

        const started = Date.now();

        let ended = false;
        let stopped = false;
        let child: ChildProcess | undefined;

        const end = (result: Omit<RunEnd, "ms">): void => {

            if (ended)
                return;

            ended = true;
            this.runs.delete(id);
            how.cleanUp?.();
            child?.stdin?.destroy();

            this.send(view, id, { done: { ...result, ms: Date.now() - started, ...(stopped ? { stopped: true } : {}) } });
        };

        try {

            child = how.open();

        } catch (error) {

            // Sent after the id is handed back, so the page knows the run.
            setImmediate(() => end({ code: null, problem: (error as Error).message }));

            return id;
        }

        const running = child;

        this.runs.set(id, {
            id,
            view,
            stop: () => {

                if (ended)
                    return;

                stopped = true;

                how.beforeStop?.(running);
                stopTree(running);

                // Ended now, not when the pipes close: a program Git Bash
                // started can outlive the shell and hold them open.
                running.stdout?.destroy();
                running.stderr?.destroy();
                end({ code: null });
            }
        });

        // One decoder per stream, so a character split across two chunks stays whole.
        for (const stream of [running.stdout, running.stderr]) {

            const decoder = new StringDecoder("utf8");

            stream?.on("data", (chunk: Buffer) => {

                const text = decoder.write(chunk);

                if (text)
                    this.send(view, id, { text });
            });
        }

        running.on("error", error => end({ code: null, problem: error.message }));
        running.on("close", code => end({ code: stopped ? null : code }));

        return id;
    }

    /** Stops one run - only for the page that started it. */
    stop(view: string, id: string): void {

        const run = this.runs.get(id);

        if (run && run.view === view)
            run.stop();
    }

    /** Stops every run a page started - the page is gone. */
    stopView(view: string): void {

        for (const run of [...this.runs.values()])
            if (run.view === view)
                run.stop();
    }

    stopAll(): void {

        for (const run of [...this.runs.values()])
            run.stop();
    }

    /** Whether a page has a run going. */
    has(view: string): boolean {

        return [...this.runs.values()].some(run => run.view === view);
    }
}

/**
 * Ends every program a Git Bash script started, by the group of the
 * shell's own Git Bash process id (written to `pidFile` as the script's
 * first line), with Git Bash's own `kill`. Nothing when the id was not
 * written yet or `kill.exe` is not beside the shell.
 */
function stopGitBashGroup(shell: Shell, pidFile: string): void {

    try {

        const id = fs.readFileSync(pidFile, "utf8").trim();

        if (!/^\d+$/.test(id))
            return;

        const kill = path.resolve(path.dirname(shell.program), "..", "usr", "bin", "kill.exe");

        if (fs.existsSync(kill))
            spawnSync(kill, ["-9", "--", `-${id}`], { windowsHide: true, stdio: "ignore" });

    } catch {

        // No id yet - the shell had not started; the tree kill below does the rest.
    }
}

/** Stops the shell and everything it started. */
function stopTree(child: ReturnType<typeof spawn>): void {

    if (child.exitCode !== null || child.pid === undefined)
        return;

    if (process.platform === "win32") {

        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        return;
    }

    try {

        // The minus: the whole process group.
        process.kill(-child.pid, "SIGTERM");

    } catch {

        child.kill("SIGTERM");
    }
}
