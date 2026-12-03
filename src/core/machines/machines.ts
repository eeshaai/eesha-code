import * as path from "path";

/*
 * Machines: other computers a command block can run on - a Vagrant box,
 * a server reached by SSH, a Docker container, a Windows server. Written
 * only in ~/.eesha/settings.json, under `machines`, keyed by the name the
 * shell list shows. Design: docs/phase-2/6-machines.md.
 *
 * A machine is a program on this computer that opens a shell on the
 * other one and reads what to run from its input - `ssh devbox bash -s`,
 * `vagrant ssh --no-tty -c "bash -s"`, `docker exec -i box sh -s`, or
 * `ssh winbox powershell -NoProfile -NonInteractive -Command -` for a
 * Windows machine. Eesha Code starts that program and writes the command
 * to its input (see `machineScript` in server/commands.ts). No terminal
 * on the machine: one would echo the script back and never see its end.
 *
 * Only the person's own file may have them: a machine runs a program on
 * this computer, so a file that comes with a clone may not add one.
 */

/** What the machine's shell speaks: a POSIX shell (sh, bash), or PowerShell on Windows. */
export type MachineShell = "sh" | "powershell";

/** Every shell a machine may speak, the default first. */
export const MACHINE_SHELLS: readonly MachineShell[] = ["sh", "powershell"];

/** One machine, as settings.json writes it, checked. */
export interface MachineSetting {

    /** The name the shell list shows - its key in `machines`. */
    name: string;

    /** The program on this computer that reaches the machine: ssh, vagrant, docker. */
    command: string;

    args: string[];

    /** What the shell the program opens on the machine speaks. `sh` when settings.json does not say. */
    shell: MachineShell;

    /** The folder on the machine the command block runs in. Absent: the folder the login starts in there. */
    folder?: string;

    /**
     * Where the program starts on this computer. Absent: the home
     * folder. `vagrant ssh` needs the folder with the Vagrantfile.
     */
    hostFolder?: string;
}

/** The longest name a machine may have. */
export const MACHINE_NAME_LIMIT = 40;

/** The keys a machine may have. */
const MACHINE_KEYS = ["command", "args", "shell", "folder", "hostFolder"];

/** What a full path on the machine looks like, and an example, by the machine's shell. */
const MACHINE_PATHS: Record<MachineShell, { test: RegExp; example: string }> = {
    sh: { test: /^\//, example: "/srv/app" },
    // A drive, or a share: D:\deploy, \\server\share.
    powershell: { test: /^(?:[A-Za-z]:[\\/]|\\\\[^\\])/, example: "D:\\deploy" }
};

/** The `machines` section of one settings file, checked. Loud on anything wrong, like the rest of that file. */
export function machinesOf(value: unknown, source: string): MachineSetting[] {

    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error(`'${source}': 'machines' must be an object: each machine's name, then its command.`);

    const machines: MachineSetting[] = [];

    for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {

        const at = `'machines.${name}'`;

        if (!name.trim() || name !== name.trim() || name.length > MACHINE_NAME_LIMIT || /[\x00-\x1f]/.test(name))
            throw new Error(`'${source}': ${at} - a machine's name is 1 to ${MACHINE_NAME_LIMIT} characters on one line, with no space at either end.`);

        if (machines.some(one => one.name.toLowerCase() === name.toLowerCase()))
            throw new Error(`'${source}': two machines are called '${name}'. Give each its own name.`);

        if (!entry || typeof entry !== "object" || Array.isArray(entry))
            throw new Error(`'${source}': ${at} must be an object with 'command'.`);

        const { command, args, shell, folder, hostFolder, ...rest } = entry as Record<string, unknown>;

        const unknown = Object.keys(rest);

        if (unknown.length)
            throw new Error(`'${source}': ${at} has an unknown key '${unknown[0]}'. Valid keys: ${MACHINE_KEYS.join(", ")}.`);

        if (typeof command !== "string" || !command.trim())
            throw new Error(`'${source}': ${at}.command must be the program that reaches the machine, like ssh or vagrant.`);

        if (args !== undefined && (!Array.isArray(args) || !args.every(one => typeof one === "string")))
            throw new Error(`'${source}': ${at}.args must be a list of text.`);

        if (shell !== undefined && !MACHINE_SHELLS.includes(shell as MachineShell))
            throw new Error(`'${source}': ${at}.shell must be ${MACHINE_SHELLS.join(" or ")}: sh for a Linux or macOS machine, powershell for a Windows one.`);

        const speaks = (shell as MachineShell | undefined) ?? "sh";
        const paths = MACHINE_PATHS[speaks];

        if (folder !== undefined && (typeof folder !== "string" || !paths.test.test(folder) || /[\x00-\x1f]/.test(folder)))
            throw new Error(`'${source}': ${at}.folder must be a full path on the machine, like ${paths.example}.`);

        if (hostFolder !== undefined && (typeof hostFolder !== "string" || !path.isAbsolute(hostFolder)))
            throw new Error(`'${source}': ${at}.hostFolder must be a full path on this computer.`);

        machines.push({
            name,
            command: command.trim(),
            args: [...(args as string[] | undefined ?? [])],
            shell: speaks,
            ...(folder !== undefined ? { folder: folder as string } : {}),
            ...(hostFolder !== undefined ? { hostFolder: hostFolder as string } : {})
        });
    }

    return machines;
}
