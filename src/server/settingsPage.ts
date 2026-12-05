import * as fs from "fs";
import * as net from "net";
import { Providers } from "../core/agent/providerArgs";
import { alwaysPasses, EnvService, vetoedNames } from "../core/env/envService";
import { HOOK_KINDS, HOOK_MOMENTS, type HookSetting } from "../core/hooks/hooks";
import { type MachineSetting } from "../core/machines/machines";
import { logger } from "../core/logging/logger";
import { BUILT_IN_ACP_AGENTS, FEATURE_FLAGS, loadEngineSettings, readJson as readSettingsJson, type EngineSettings } from "../core/settings/engineSettings";
import { defaultRuntimeOf, startRuntime } from "../chat/chatRules";
import { checkRuntimes, foundOnly } from "./doctor";
import { eeshaHome, eeshaPath } from "./paths";
import type { SettingsView, ThemeChoice } from "./protocol";
import { serverSettingsFrom, readServerSettings } from "./settings";
import { scratchStats, trashStats } from "./storage";

export { changeSettings, editSettingsJson, saveSettingsText } from "./settingsPage/changes";
export { splitArgs, type NewRuntime, addRuntime, removeRuntime } from "./settingsPage/runtimes";
export { type NewHook, addHook, removeHook, type NewMachine, addMachine, editMachine, removeMachine } from "./settingsPage/hooksAndMachines";



/*
 * The settings page's side on the server: what it shows, and the two
 * ways it writes ~/.eesha/settings.json - a simple control's one
 * change, or the whole file from the text box. Either way the new text
 * is checked the way the engine reads it before it is written, so a
 * save can never leave a file every runtime then fails on.
 */

/**
 * The feature flags that change something in Eesha Code. The others
 * (spec documents) belong to the engine.
 */
export const PAGE_FLAGS = ["evals", "steering", "sessionCost", "hideCopilotPremiumRequests", "backgroundTasks"] as const;

export const THEMES: readonly ThemeChoice[] = ["dark", "light", "system"];

export function settingsFile(): string {

    return eeshaPath("settings.json");
}

export function fileText(): string {

    try {

        return fs.readFileSync(settingsFile(), "utf8");

    } catch {

        return "";
    }
}

/** The merged settings as the engine reads them - from the file, or from `text` in its place. */
export function load(text?: string): Promise<EngineSettings> {

    return loadEngineSettings(undefined, {
        profileDir: eeshaHome(),
        ...(text !== undefined ? { readFile: async (file: string) => file === settingsFile() ? text : undefined } : {})
    });
}

/** Every runtime Eesha Code knows, in the default picker order. */
export function knownRuntimes(settings: EngineSettings): string[] {

    return [...Providers, ...Object.keys(settings.ai.acpAgents).filter(id => !(Providers as readonly string[]).includes(id))];
}

/**
 * The runtimes the picker shows: `ai.providers` when the file lists
 * them, else the ones found on this machine - the same list the chat's
 * picker offers (see `unlisted` in ServerChatHost.ts).
 */
export function shownRuntimes(settings: EngineSettings): string[] {

    return settings.ai.providers ? [...settings.ai.providers] : foundOnly(knownRuntimes(settings), settings.ai.acpAgents, EnvService.machine());
}

/**
 * A runtime added by the person - an `ai.acpAgents` entry of their own,
 * not one built in. Only these can be removed from the settings page.
 */
export function isOwnRuntime(id: string): boolean {

    return !(Providers as readonly string[]).includes(id) && !Object.prototype.hasOwnProperty.call(BUILT_IN_ACP_AGENTS, id);
}

/** Why `text` cannot be the settings file, or nothing when it can. */
export async function checkSettingsText(text: string): Promise<string | undefined> {

    let json: Record<string, unknown> | undefined;

    try {

        json = readSettingsJson(text, settingsFile());

    } catch (error) {

        return (error as Error).message;
    }

    const own = serverSettingsFrom(json ?? {});

    if (own.problems.length)
        return own.problems.map(problem => problem.replace(/ - using .*$/, ".")).join(" ");

    try {

        await load(text);

    } catch (error) {

        return (error as Error).message;
    }

    return undefined;
}

/** What the settings page shows. `inUse`: the chats the server holds, whose scratch folders are never counted. */
export async function settingsView(runningPort: number, inUse: ReadonlySet<string>): Promise<SettingsView> {

    const own = readServerSettings(settingsFile());

    const base = {
        file: settingsFile(),
        text: fileText(),
        theme: own.theme,
        fontSize: own.fontSize,
        windows: own.windows,
        port: own.port,
        runningPort,
        workingFolders: own.workingFolders,
        runtimeTools: own.runtimes,
        hookMoments: [...HOOK_MOMENTS],
        hookKinds: [...HOOK_KINDS],
        storage: { trash: trashStats(), scratch: scratchStats(inUse) }
    };

    let settings: EngineSettings;

    try {

        settings = await load();

    } catch (error) {

        return { ...base, problem: (error as Error).message, runtimes: [], providersListed: false, flags: [], hooks: [], env: [], machines: [] };
    }

    const listed = settings.ai.providers;
    const known = knownRuntimes(settings);
    const shown = shownRuntimes(settings);
    const start = startRuntime(shown, defaultRuntimeOf(settings));

    // The picker's order: the listed ones as listed, then the rest.
    const order = listed ? [...listed, ...known.filter(id => !listed.includes(id))] : known;

    return {
        ...base,
        runtimes: checkRuntimes(order, settings.ai.acpAgents, EnvService.machine())
            .map(check => ({ ...check, shown: shown.includes(check.id), own: isOwnRuntime(check.id) })),
        providersListed: listed !== undefined,
        ...(start ? { defaultRuntime: start } : {}),
        flags: PAGE_FLAGS.map(name => ({ name, text: FEATURE_FLAGS[name], on: settings.features[name] === true })),
        hooks: settings.hooks.map(hook => ({ on: hook.on, run: hook.run, ...(hook.what ? { what: [...hook.what] } : {}), timeout: hook.timeout })),
        env: envView(settings.env.denied),
        machines: settings.machines.map(machine => ({ ...machine, args: [...machine.args] }))
    };
}

/**
 * The Environment section's list (`SettingsView.env`): the server's own
 * variables and any denied name it does not have, each once, sorted
 * without regard to letter case. A name is allowed unless `denied` lists
 * it, in any letter case. The names that always pass are left out.
 */
export function envView(denied: readonly string[], machine: Record<string, string> = EnvService.machine()): { name: string; allowed: boolean }[] {

    const vetoed = vetoedNames(denied);
    const byKey = new Map<string, string>();

    for (const name of [...Object.keys(machine), ...denied])
        if (!alwaysPasses(name) && !byKey.has(name.toUpperCase()))
            byKey.set(name.toUpperCase(), name);

    return [...byKey.values()]
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
        .map(name => ({ name, allowed: !vetoed.has(name.toUpperCase()) }));
}

/** The Evaluator is turned on (`features.evals`). Off when the settings cannot be read. */
export async function evalsOn(): Promise<boolean> {

    try {

        return (await load()).features.evals === true;

    } catch {

        return false;
    }
}

/**
 * The person's hooks in force (docs/phase-2/1-hooks.md). None, and a line in the log, when the settings
 * cannot be read - a hook written wrong is said there.
 */
export async function hooksInForce(): Promise<HookSetting[]> {

    try {

        return (await load()).hooks;

    } catch (error) {

        logger.warning(`Eesha Code: no hooks run - settings.json could not be read. ${(error as Error).message}`);

        return [];
    }
}

/**
 * The person's machines on offer (docs/phase-2/6-machines.md). None, and a line in the log, when the settings
 * cannot be read - a machine written wrong is said there.
 */
export async function machinesInForce(): Promise<MachineSetting[]> {

    try {

        return (await load()).machines;

    } catch (error) {

        logger.warning(`Eesha Code: no machines offered - settings.json could not be read. ${(error as Error).message}`);

        return [];
    }
}

/** Background work is turned on (`features.backgroundTasks`). Off when the settings cannot be read. */
export async function backgroundOn(): Promise<boolean> {

    try {

        return (await load()).features.backgroundTasks === true;

    } catch {

        return false;
    }
}

/**
 * A port nothing listens on right now: the system picks one when asked
 * for port 0. Only a suggestion - the settings page puts it in the box,
 * and it is used from the next start once saved.
 */
export function freePort(): Promise<number> {

    return new Promise((resolve, reject) => {

        const server = net.createServer();

        server.once("error", reject);

        server.listen(0, "127.0.0.1", () => {

            const address = server.address();
            const port = typeof address === "object" && address ? address.port : 0;

            server.close(() => port ? resolve(port) : reject(new Error("The system gave no port.")));
        });
    });
}
