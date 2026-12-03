import * as os from "os";

import { describe, expect, it } from "vitest";

import { MACHINE_NAME_LIMIT, machinesOf } from "../machines";

/* The `machines` section of settings.json, checked (docs/phase-2/6-machines.md). */

const SOURCE = "settings.json";

describe("the machines section", () => {

    it("reads each machine by its name, in the file's order, sh when no shell is written, folders only when written", () => {

        const hostFolder = os.homedir();

        expect(machinesOf({
            "Vagrant box": { command: "vagrant", args: ["ssh", "--no-tty", "-c", "bash -s"], folder: "/vagrant", hostFolder },
            devbox: { command: " ssh " },
            qmdev: { command: "ssh", args: ["qmdev", "powershell", "-Command", "-"], shell: "powershell", folder: "D:\\deploy" }
        }, SOURCE)).toEqual([
            { name: "Vagrant box", command: "vagrant", args: ["ssh", "--no-tty", "-c", "bash -s"], shell: "sh", folder: "/vagrant", hostFolder },
            { name: "devbox", command: "ssh", args: [], shell: "sh" },
            { name: "qmdev", command: "ssh", args: ["qmdev", "powershell", "-Command", "-"], shell: "powershell", folder: "D:\\deploy" }
        ]);
    });

    it("takes a Windows machine's folder as a drive or a share, with either slash", () => {

        for (const folder of ["D:\\deploy", "c:/work", "\\\\server\\share"])
            expect(machinesOf({ box: { command: "ssh", shell: "powershell", folder } }, SOURCE)[0].folder).toBe(folder);
    });

    it("refuses a folder on the machine that is not a full path in the machine's own form, naming an example", () => {

        expect(() => machinesOf({ box: { command: "ssh", folder: "D:\\deploy" } }, SOURCE)).toThrow(/'machines.box'.folder must be a full path on the machine, like \/srv\/app/);
        expect(() => machinesOf({ box: { command: "ssh", folder: "srv/app" } }, SOURCE)).toThrow(/like \/srv\/app/);
        expect(() => machinesOf({ box: { command: "ssh", shell: "powershell", folder: "/srv/app" } }, SOURCE)).toThrow(/'machines.box'.folder must be a full path on the machine, like D:\\deploy/);
        expect(() => machinesOf({ box: { command: "ssh", shell: "powershell", folder: "deploy" } }, SOURCE)).toThrow(/like D:\\deploy/);
        expect(() => machinesOf({ box: { command: "ssh", folder: "/srv/a\nb" } }, SOURCE)).toThrow(/must be a full path on the machine/);
        expect(() => machinesOf({ box: { command: "ssh", folder: 7 } }, SOURCE)).toThrow(/must be a full path on the machine/);
    });

    it("is empty for an empty section", () => {

        expect(machinesOf({}, SOURCE)).toEqual([]);
    });

    it("refuses a section that is not an object", () => {

        expect(() => machinesOf([], SOURCE)).toThrow(/'machines' must be an object/);
        expect(() => machinesOf("ssh", SOURCE)).toThrow(/'machines' must be an object/);
    });

    it("refuses a name that is empty, too long, padded, or on two lines", () => {

        for (const name of ["", " box", "box ", "a\nb", "x".repeat(MACHINE_NAME_LIMIT + 1)])
            expect(() => machinesOf({ [name]: { command: "ssh" } }, SOURCE)).toThrow(/a machine's name is 1 to 40 characters/);
    });

    it("refuses two names that differ only in letter case", () => {

        expect(() => machinesOf({ box: { command: "ssh" }, Box: { command: "ssh" } }, SOURCE)).toThrow(/two machines are called 'Box'/);
    });

    it("refuses a machine written wrong, naming it", () => {

        expect(() => machinesOf({ box: "ssh" }, SOURCE)).toThrow(/'machines.box' must be an object with 'command'/);
        expect(() => machinesOf({ box: { command: "" } }, SOURCE)).toThrow(/'machines.box'.command must be the program/);
        expect(() => machinesOf({ box: { command: "ssh", args: "devbox" } }, SOURCE)).toThrow(/'machines.box'.args must be a list of text/);
        expect(() => machinesOf({ box: { command: "ssh", args: [1] } }, SOURCE)).toThrow(/'machines.box'.args must be a list of text/);
        expect(() => machinesOf({ box: { command: "ssh", hostFolder: "box" } }, SOURCE)).toThrow(/'machines.box'.hostFolder must be a full path on this computer/);
        expect(() => machinesOf({ box: { command: "ssh", shell: "bash" } }, SOURCE)).toThrow(/'machines.box'.shell must be sh or powershell/);
        expect(() => machinesOf({ box: { command: "ssh", startIn: "C:\\box" } }, SOURCE)).toThrow(/unknown key 'startIn'. Valid keys: command, args, shell, folder, hostFolder/);
    });
});
