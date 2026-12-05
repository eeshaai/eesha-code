import { hooksOf } from "../../core/hooks/hooks";
import { machinesOf } from "../../core/machines/machines";
import { editSettingsJson } from "./changes";
import { settingsFile } from "../settingsPage";
import { splitArgs } from "./runtimes";

/*
 * Hooks and machines on the settings page: adding, editing and removing them.
 */

/** What the Add a hook form sends - `POST /api/settings/hook/add`. Left-out keys are not written. */
export interface NewHook {

    on?: unknown;

    run?: unknown;

    what?: unknown;

    timeout?: unknown;
}

/**
 * Adds a hook at the end of `hooks` (docs/phase-2/1-hooks.md). The new
 * list is checked the way the engine reads it (`hooksOf`), and a wrong
 * hook is refused with that check's words. Only the four hook keys are
 * written, and only the ones sent.
 */
export function addHook(input: NewHook): Promise<{ problem: string } | { ok: true }> {

    const { on, run, what, timeout } = input ?? {};

    const hook: Record<string, unknown> = { on, run: typeof run === "string" ? run.trim() : run };

    if (what !== undefined)
        hook.what = what;

    if (timeout !== undefined)
        hook.timeout = timeout;

    return editSettingsJson(json => {

        // Not a list: left as it is, so the check below says so.
        const hooks = json.hooks === undefined ? [hook] : Array.isArray(json.hooks) ? [...json.hooks, hook] : json.hooks;

        try {

            hooksOf(hooks, settingsFile());

        } catch (error) {

            return (error as Error).message;
        }

        json.hooks = hooks;

        return undefined;
    });
}

/**
 * Removes the hook at `index` in `hooks`. `run` must be that hook's
 * command: when the file changed since the page showed it, nothing is
 * removed. The key goes when the list is left empty.
 */
export function removeHook(index: unknown, run: unknown): Promise<{ problem: string } | { ok: true }> {

    return editSettingsJson(json => {

        const hooks = json.hooks;

        if (!Array.isArray(hooks) || typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= hooks.length)
            return "That hook is not in settings.json. Load the page again to see the hooks as they are now.";

        const entry = hooks[index] as Record<string, unknown> | null;

        if (!entry || typeof entry !== "object" || entry.run !== run)
            return "settings.json changed since the page showed it. Load the page again to see the hooks as they are now.";

        const rest = hooks.filter((_, at) => at !== index);

        if (rest.length)
            json.hooks = rest;
        else
            delete json.hooks;

        return undefined;
    });
}

/** What the Add a machine form sends - `POST /api/settings/machine/add`. */
export interface NewMachine {

    name?: unknown;

    command?: unknown;

    /**
     * The arguments as typed on one line - see {@link splitArgs} - or,
     * from Edit when the line was not changed, the list as it was, so an
     * argument the line cannot spell (one with a double quote) stays.
     */
    args?: unknown;

    /** `sh` or `powershell`. Left out: sh, and nothing is written. */
    shell?: unknown;

    /** The folder on the machine. Empty or left out: the folder the login starts in there. */
    folder?: unknown;

    /** The folder on this computer the program starts in. Empty or left out: the home folder. */
    hostFolder?: unknown;
}

/**
 * The name and the settings.json entry the Add or Edit window sent:
 * values trimmed, and only what differs from the default written. Not
 * checked yet - `machinesOf` does that on the whole section.
 */
export function machineEntry(input: NewMachine): { key: string; machine: Record<string, unknown> } | { problem: string } {

    const { name, command, args, shell, folder, hostFolder } = input ?? {};
    const typedArgs = Array.isArray(args) && args.every(one => typeof one === "string")
        ? [...args as string[]]
        : splitArgs(typeof args === "string" ? args : "");

    if (!typedArgs)
        return { problem: "A double quote in the arguments is not closed." };

    const trimmed = (value: unknown): unknown => typeof value === "string" ? value.trim() : value;
    const onMachine = trimmed(folder);
    const onHost = trimmed(hostFolder);

    // sh is the default: only another shell is written.
    const machine: Record<string, unknown> = {
        command: trimmed(command),
        ...(typedArgs.length ? { args: typedArgs } : {}),
        ...(shell !== undefined && shell !== "sh" ? { shell } : {}),
        ...(onMachine !== undefined && onMachine !== "" ? { folder: onMachine } : {}),
        ...(onHost !== undefined && onHost !== "" ? { hostFolder: onHost } : {})
    };

    return { key: typeof name === "string" ? name.trim() : "", machine };
}

/** settings.json's `machines`, when it is there and an object. */
export function machinesIn(json: Record<string, unknown>): Record<string, unknown> | undefined {

    const machines = json.machines;

    return machines && typeof machines === "object" && !Array.isArray(machines) ? machines as Record<string, unknown> : undefined;
}

/**
 * Adds a machine to `machines` (docs/phase-2/6-machines.md). The new
 * section is checked the way the engine reads it (`machinesOf`), and a
 * wrong machine is refused with that check's words. Nothing is started:
 * the page runs Test after.
 */
export function addMachine(input: NewMachine): Promise<{ problem: string } | { ok: true }> {

    const entry = machineEntry(input);

    if ("problem" in entry)
        return Promise.resolve(entry);

    const { key, machine } = entry;

    return editSettingsJson(json => {

        if (!key)
            return "Give the machine a name - the Run list shows it.";

        const machines = json.machines ?? {};

        if (!machines || typeof machines !== "object" || Array.isArray(machines))
            return "'machines' in settings.json is not an object. Fix it in the text box below first.";

        if (Object.keys(machines).some(one => one.toLowerCase() === key.toLowerCase()))
            return `There is already a machine called ${key}. Pick another name.`;

        const next = { ...machines as Record<string, unknown>, [key]: machine };

        try {

            machinesOf(next, settingsFile());

        } catch (error) {

            return (error as Error).message;
        }

        json.machines = next;

        return undefined;
    });
}

/**
 * Replaces the machine called `was` with what the Edit window sent, in
 * the same place in `machines`, so the Run list keeps its order. The
 * name may change; another machine's name, in any letter case, is
 * refused. Checked the way {@link addMachine} is. The workspaces that
 * hide it are the caller's: see `renameHiddenMachine`.
 */
export function editMachine(was: unknown, input: NewMachine): Promise<{ problem: string } | { ok: true }> {

    const entry = machineEntry(input);

    if ("problem" in entry)
        return Promise.resolve(entry);

    const { key, machine } = entry;

    return editSettingsJson(json => {

        const machines = machinesIn(json);

        if (typeof was !== "string" || !machines || !Object.prototype.hasOwnProperty.call(machines, was))
            return "That machine is not in settings.json. Load the page again to see the machines as they are now.";

        if (!key)
            return "Give the machine a name - the Run list shows it.";

        if (Object.keys(machines).some(one => one !== was && one.toLowerCase() === key.toLowerCase()))
            return `There is already a machine called ${key}. Pick another name.`;

        const next = Object.fromEntries(Object.entries(machines).map(([name, one]) => name === was ? [key, machine] : [name, one]));

        try {

            machinesOf(next, settingsFile());

        } catch (error) {

            return (error as Error).message;
        }

        json.machines = next;

        return undefined;
    });
}

/** Removes the machine with this name from `machines`. The key goes when none is left. */
export function removeMachine(name: unknown): Promise<{ problem: string } | { ok: true }> {

    return editSettingsJson(json => {

        const machines = json.machines;

        if (typeof name !== "string" || !machines || typeof machines !== "object" || Array.isArray(machines) || !Object.prototype.hasOwnProperty.call(machines, name))
            return "That machine is not in settings.json. Load the page again to see the machines as they are now.";

        const rest = { ...machines as Record<string, unknown> };

        delete rest[name];

        if (Object.keys(rest).length)
            json.machines = rest;
        else
            delete json.machines;

        return undefined;
    });
}
