// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { EnvService } from "../../core/env/envService";
import type { MachineSetting } from "../../core/machines/machines";
import { CommandRuns, findShells, machineScript, type RunEnd } from "../commands";
import { machinesFor, TEST_COMMANDS, testMachine } from "../machines";

/*
 * Machines (docs/phase-2/6-machines.md): what a machine is sent, a run on
 * one through a stand-in program, real runs through a POSIX shell and a
 * PowerShell of this computer, and which machines a workspace offers.
 */

/** The server's environment, read without settings.json. */
const env = (): Record<string, string> => new EnvService({ env: EnvService.machine(), denied: [] }).spawnEnv();

/** A stand-in machine: a node script on its input, as `ssh devbox bash -s` would get it. */
function standIn(name: string, script: string): MachineSetting {

    return { name, command: process.execPath, args: ["-e", script], shell: "sh" };
}

/** Runs `code` on `machine`; resolves with what it printed and how it ended. `onText` gets all text so far, and a way to press Stop. */
function runOn(machine: MachineSetting, code: string, onText?: (text: string, stop: () => void) => void): Promise<{ text: string; done: RunEnd }> {

    return new Promise(resolve => {

        let text = "";
        let id = "";

        const runs: CommandRuns = new CommandRuns((_view, _id, part) => {

            if ("text" in part) {

                text += part.text;
                onText?.(text, () => runs.stop("view-1", id));
            }
            else
                resolve({ text, done: part.done });

        }, undefined, env);

        id = runs.startOn("view-1", machine, code);
    });
}

/** Whether a process is still running. */
function alive(pid: number): boolean {

    try {

        process.kill(pid, 0);

        return true;

    } catch {

        return false;
    }
}

describe("what a POSIX machine is sent", () => {

    const box = { name: "box", shell: "sh" } as const;

    it("puts the command between two end lines, as it was written, with Unix line ends and a last line end", () => {

        const script = machineScript(box, "echo 'a \"b\"'\r\nexit 3", "EESHA_END_TEST");

        expect(script).toContain("cat > \"$__eesha_file\" <<'EESHA_END_TEST'\necho 'a \"b\"'\nexit 3\nEESHA_END_TEST\n");
        expect(script).not.toContain("\r");
        expect(machineScript(box, "printf x", "E")).toContain("<<'E'\nprintf x\nE\n");
    });

    it("keeps the file to its own user, runs it in a session of its own when it can, and ends with the command's code", () => {

        const script = machineScript(box, "true", "E");

        expect(script.startsWith("umask 077\n")).toBe(true);
        expect(script).toContain("setsid \"${BASH:-sh}\" \"$__eesha_file\" </dev/null 3<&- &");
        expect(script).toContain("exit $__eesha_code");
    });

    it("keeps everything after the command in one block, so a shell that reads one byte at a time reads it all before the watcher starts", () => {

        const script = machineScript(box, "true", "E");
        const after = script.slice(script.indexOf("\nE\n") + 3);

        expect(after.startsWith("{\n")).toBe(true);
        expect(after.endsWith("\n}\n")).toBe(true);
    });

    it("gives every run its own end line", () => {

        expect(machineScript(box, "true")).not.toBe(machineScript(box, "true"));
    });

    it("moves into the machine's folder first, in quotes no folder name can end", () => {

        const script = machineScript({ ...box, folder: "/srv/it's here" }, "true", "E");

        expect(script.startsWith("cd '/srv/it'\\''s here' 2>/dev/null || { printf '%s\\n' 'The folder /srv/it'\\''s here is not on box.")).toBe(true);
    });
});

describe("what a Windows machine is sent", () => {

    const box = { name: "qmdev", shell: "powershell", folder: "D:\\déploy" } as const;

    it("is one line of plain ASCII: the command, the folder and the message go as base64", () => {

        const script = machineScript(box, "Write-Output 'héllo'\r\nif ($true) {\r\n  'two'\r\n}");

        expect(script.endsWith("\n")).toBe(true);
        expect(script.slice(0, -1)).not.toMatch(/[\r\n]/);
        expect(script).toMatch(/^[\x20-\x7e]*\n$/);
        expect(script).not.toContain("Write-Output 'h");
        expect(script).toContain(Buffer.from("D:\\déploy", "utf8").toString("base64"));
    });

    it("ends with the command's exit code, and ends the command when the input closes", () => {

        const script = machineScript(box, "true");

        expect(script).toContain("taskkill.exe /PID $__eesha_run.Id /T /F");
        expect(script.endsWith(";exit $__eesha_code\n")).toBe(true);
    });
});

describe("a run on a machine", () => {

    it("sends the whole script on the program's input, shows what it prints, and ends with its exit code", async () => {

        const machine = standIn("stand-in", [
            "let input = '';",
            "process.stdin.on('data', chunk => {",
            "  input += chunk;",
            "  if (/\\n}\\n$/.test(input)) {",
            "    process.stdout.write(input.includes('echo from the block') ? 'the command came\\n' : 'no command\\n');",
            "    process.exit(3);",
            "  }",
            "});"
        ].join("\n"));

        const { text, done } = await runOn(machine, "echo from the block");

        expect(text).toBe("the command came\n");
        expect(done.code).toBe(3);
        expect(done.problem).toBeUndefined();

    }, 30_000);

    it("ends at once on Stop, as stopped, while the program still waits", async () => {

        const machine = standIn("waits", "process.stdout.write('ready\\n'); setInterval(() => undefined, 1000);");

        const { done } = await runOn(machine, "sleep 100", (text, stop) => { if (text.includes("ready")) stop(); });

        expect(done.stopped).toBe(true);
        expect(done.code).toBeNull();

    }, 30_000);

    it("does not start when the machine's host folder is not there, and says which", async () => {

        const missing = path.join(os.tmpdir(), "eesha-no-such-folder", "box");

        const { done } = await runOn({ ...standIn("box", ""), hostFolder: missing }, "true");

        expect(done.code).toBeNull();
        expect(done.problem).toBe(`The host folder settings.json gives for box is not on this computer: ${missing}`);
    });

    it("starts the program in the machine's host folder", async () => {

        const hostFolder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-machine-")));

        const { text, done } = await runOn({ ...standIn("here", "process.stdout.write(process.cwd()); process.exit(0);"), hostFolder }, "true");

        expect(fs.realpathSync(text)).toBe(hostFolder);
        expect(done.code).toBe(0);
    });
});

/** A POSIX shell of this computer standing in for the machine's: sh, or Git Bash on Windows. */
const localShell = process.platform === "win32" ? findShells().find(one => one.id === "gitbash")?.program : "/bin/sh";

describe.skipIf(!localShell)("a real run through a POSIX shell", () => {

    const machine: MachineSetting = { name: "local", command: localShell!, args: ["-s"], shell: "sh" };

    it("runs the command as written, gives a program that reads its input end-of-input, and ends with the command's code", async () => {

        const { text, done } = await runOn(machine, "echo \"one 'two'\"\nread x && echo got || echo none\nexit 5");

        expect(text).toBe("one 'two'\nnone\n");
        expect(done.code).toBe(5);

    }, 30_000);

    it("ends with the last command's code when the command does not exit", async () => {

        const { done } = await runOn(machine, "false");

        expect(done.code).toBe(1);

    }, 30_000);

    it("runs the command in the machine's folder", async () => {

        const { text, done } = await runOn({ ...machine, folder: "/" }, "pwd");

        expect(text).toBe("/\n");
        expect(done.code).toBe(0);

    }, 30_000);

    it("does not run the command when the machine's folder is not there, says so, and ends with code 1", async () => {

        const { text, done } = await runOn({ ...machine, folder: "/no/such/eesha-folder" }, "echo ran");

        expect(text).toBe("The folder /no/such/eesha-folder is not on local. Check the machine's folder in settings.json.\n");
        expect(done.code).toBe(1);

    }, 30_000);

    // Git Bash has no setsid: there only the stand-in test above covers Stop.
    it.skipIf(process.platform === "win32")("ends the command and what it started on Stop", async () => {

        const { text, done } = await runOn(machine, "echo start\nsleep 20 &\nwait\necho end", (printed, stop) => { if (printed.includes("start")) stop(); });

        expect(text).not.toContain("end");
        expect(done.stopped).toBe(true);

    }, 30_000);
});

/** Windows PowerShell of this computer standing in for a Windows machine's. */
const localPowerShell = process.platform === "win32" ? findShells().find(one => one.id === "powershell")?.program : undefined;

describe.skipIf(!localPowerShell)("a real run through PowerShell", () => {

    const machine: MachineSetting = { name: "local", command: localPowerShell!, args: ["-NoProfile", "-NonInteractive", "-Command", "-"], shell: "powershell" };

    it("runs a command of many lines as written, keeps text that is not ASCII, and ends with the command's code", async () => {

        const code = [
            "$x = 2",
            "if ($x -eq 2) {",
            "  Write-Output \"one 'two'\"",
            "}",
            "$h = @'",
            "here \"string\"",
            "'@",
            "Write-Output $h",
            "Write-Output 'héllo ✓'",
            "exit 3"
        ].join("\n");

        const { text, done } = await runOn(machine, code);

        expect(text).toBe("one 'two'\r\nhere \"string\"\r\nhéllo ✓\r\n");
        expect(done.code).toBe(3);

    }, 30_000);

    it("ends with the last program's code, and a command that asks gets no answer instead of hanging", async () => {

        expect((await runOn(machine, "cmd /c exit 7")).done.code).toBe(7);

        const asked = await runOn(machine, "try { Read-Host 'name' } catch { Write-Output 'no answer' }\nWrite-Output after");

        expect(asked.text).toBe("no answer\r\nafter\r\n");
        expect(asked.done.code).toBe(0);

    }, 60_000);

    it("runs the command in the machine's folder", async () => {

        const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha machine '")));

        const { text, done } = await runOn({ ...machine, folder }, "(Get-Location).Path\n[Environment]::CurrentDirectory");

        expect(text).toBe(`${folder}\r\n${folder}\r\n`);
        expect(done.code).toBe(0);

    }, 30_000);

    it("does not run the command when the machine's folder is not there, says so, and ends with code 1", async () => {

        const missing = path.join(os.tmpdir(), "eesha-no-such-folder", "déploy");

        const { text, done } = await runOn({ ...machine, folder: missing }, "Write-Output ran");

        expect(text).toBe(`The folder ${missing} is not on local. Check the machine's folder in settings.json.\r\n`);
        expect(done.code).toBe(1);

    }, 30_000);

    it("ends the command and what it started when its input closes, then ends itself and leaves no file", async () => {

        const program = spawn(localPowerShell!, machine.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

        let text = "";
        let started = 0;

        program.stdout.on("data", (chunk: Buffer) => {

            text += chunk.toString("utf8");

            const child = /started (\d+)/.exec(text);

            // Stop, as the machine hears it: the input closes, and nothing is killed from here.
            if (child && !started) {

                started = Number(child[1]);
                program.stdin.end();
            }
        });

        program.stdin.write(machineScript(machine, [
            "$child = Start-Process -PassThru -NoNewWindow -FilePath powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep 40'",
            "Write-Output \"started $($child.Id)\"",
            "Start-Sleep 30",
            "Write-Output end"
        ].join("\n")));

        const code = await new Promise<number | null>(resolve => program.on("close", resolve));

        expect(started).toBeGreaterThan(0);
        expect(text).not.toContain("end");
        expect(code).not.toBe(0);
        expect(alive(started)).toBe(false);
        expect(fs.readdirSync(os.tmpdir()).filter(name => name === `eesha-run-${program.pid}.ps1`)).toEqual([]);

    }, 60_000);
});

describe("Test on the settings page", () => {

    it("gives what the machine printed and how it ended", async () => {

        const machine = standIn("box", "process.stdin.once('data', () => { process.stdout.write('Reached box as dev\\n'); process.exit(0); });");

        const tested = await testMachine(machine, 20_000, env);

        expect(tested.text).toBe("Reached box as dev\n");
        expect(tested.done.code).toBe(0);

    }, 30_000);

    it("stops a machine that does not answer in time", async () => {

        const machine = standIn("silent", "setInterval(() => undefined, 1000);");

        const tested = await testMachine(machine, 500, env);

        expect(tested.done.stopped).toBe(true);

    }, 30_000);

    it.skipIf(!localPowerShell)("says a Windows machine's name, user and folder", async () => {

        const folder = fs.realpathSync(os.tmpdir());

        const tested = await testMachine({ name: "local", command: localPowerShell!, args: ["-NoProfile", "-NonInteractive", "-Command", "-"], shell: "powershell", folder }, 30_000, env);

        expect(tested.text).toBe(`Reached ${process.env.COMPUTERNAME} as ${process.env.USERNAME} in ${folder}\r\n`);
        expect(tested.done.code).toBe(0);

    }, 40_000);

    it("runs a command each shell knows", () => {

        expect(TEST_COMMANDS.sh).toContain("$(uname -n)");
        expect(TEST_COMMANDS.powershell).toContain("$env:COMPUTERNAME");
    });
});

describe("the machines a workspace offers", () => {

    const machines: MachineSetting[] = [
        { name: "Vagrant box", command: "vagrant", args: [], shell: "sh" },
        { name: "devbox", command: "ssh", args: [], shell: "sh" }
    ];

    it("is every machine with no workspace, or one that hides none", () => {

        expect(machinesFor(machines, undefined)).toEqual(machines);
        expect(machinesFor(machines, { name: "w", folders: ["C:/w"] })).toEqual(machines);
    });

    it("leaves out the ones the workspace hides, in any letter case", () => {

        expect(machinesFor(machines, { name: "w", folders: ["C:/w"], hiddenMachines: ["vagrant BOX", "gone"] }).map(one => one.name)).toEqual(["devbox"]);
    });
});
