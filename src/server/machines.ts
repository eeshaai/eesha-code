import type { MachineSetting, MachineShell } from "../core/machines/machines";
import { CommandRuns, type RunEnd } from "./commands";
import type { MachineTest, Workspace } from "./protocol";

/*
 * Machines on the server (docs/phase-2/6-machines.md): which ones a
 * workspace offers, and Test on the settings page.
 */

/** How long Test waits for the machine before it stops. */
export const TEST_MS = 60_000;

/**
 * What Test runs, by the machine's shell: the machine's own name, the
 * user it runs as, and the folder the command runs in - the machine's
 * folder, so a wrong one shows at Test. The POSIX programs are in every
 * POSIX system.
 */
export const TEST_COMMANDS: Record<MachineShell, string> = {
    sh: "echo \"Reached $(uname -n) as $(id -un) in $(pwd)\"",
    powershell: "Write-Output \"Reached $env:COMPUTERNAME as $env:USERNAME in $((Get-Location).Path)\""
};

/** The most Test keeps of what the machine printed. */
const TEST_TEXT_LIMIT = 4000;

/** The machines a workspace offers: all of them, but those it hides. No workspace: all of them. */
export function machinesFor(machines: readonly MachineSetting[], workspace: Workspace | undefined): MachineSetting[] {

    const hidden = new Set((workspace?.hiddenMachines ?? []).map(name => name.toLowerCase()));

    return machines.filter(machine => !hidden.has(machine.name.toLowerCase()));
}

/**
 * Runs {@link TEST_COMMANDS} on the machine and waits for it to end -
 * stopped after `ms`. What it printed comes back with how it ended, so
 * the page shows a password prompt or "Could not resolve host" as it
 * came.
 */
export function testMachine(machine: MachineSetting, ms = TEST_MS, env?: () => Record<string, string>): Promise<MachineTest> {

    return new Promise(resolve => {

        let text = "";

        const runs = new CommandRuns((_view, _id, part) => {

            if ("text" in part)
                text = (text + part.text).slice(-TEST_TEXT_LIMIT);
            else
                finish(part.done);

        }, undefined, env);

        const timer = setTimeout(() => runs.stopAll(), ms);

        const finish = (done: RunEnd): void => {

            clearTimeout(timer);
            resolve({ text, done });
        };

        runs.startOn("test", machine, TEST_COMMANDS[machine.shell]);
    });
}
