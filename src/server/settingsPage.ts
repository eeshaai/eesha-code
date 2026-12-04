import * as fs from "fs";
import * as net from "net";

import { Providers } from "../core/agent/providerArgs";
import { alwaysPasses, EnvService, vetoedNames } from "../core/env/envService";
import { HOOK_KINDS, HOOK_MOMENTS, hooksOf, type HookSetting } from "../core/hooks/hooks";
import { machinesOf, type MachineSetting } from "../core/machines/machines";
import { logger } from "../core/logging/logger";
import { BUILT_IN_ACP_AGENTS, FEATURE_FLAGS, loadEngineSettings, readJson as readSettingsJson, type EngineSettings } from "../core/settings/engineSettings";
import { defaultRuntimeOf, startRuntime } from "../chat/chatRules";
import { checkRuntimes, foundOnly } from "./doctor";
import { eeshaHome, eeshaPath, writeAtomic } from "./paths";
import type { SettingsChange, SettingsView, ThemeChoice } from "./protocol";
import { serverSettingsFrom, FONT_SIZE, isFontSize, readServerSettings, WINDOW_MODES, workingFoldersProblem } from "./settings";
import { probeAcp, type ProbeResult } from "./runtimeProbe";
import { scratchStats, trashStats } from "./storage";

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

const THEMES: readonly ThemeChoice[] = ["dark", "light", "system"];

function settingsFile(): string {

    return eeshaPath("settings.json");
}

function fileText(): string {

    try {

        return fs.readFileSync(settingsFile(), "utf8");

    } catch {

        return "";
    }
}

/** The merged settings as the engine reads them - from the file, or from `text` in its place. */
function load(text?: string): Promise<EngineSettings> {

    return loadEngineSettings(undefined, {
        profileDir: eeshaHome(),
        ...(text !== undefined ? { readFile: async (file: string) => file === settingsFile() ? text : undefined } : {})
    });
}

/** Every runtime Eesha Code knows, in the default picker order. */
function knownRuntimes(settings: EngineSettings): string[] {

    return [...Providers, ...Object.keys(settings.ai.acpAgents).filter(id => !(Providers as readonly string[]).includes(id))];
}

/**
 * The runtimes the picker shows: `ai.providers` when the file lists
 * them, else the ones found on this machine - the same list the chat's
 * picker offers (see `unlisted` in ServerChatHost.ts).
 */
function shownRuntimes(settings: EngineSettings): string[] {

    return settings.ai.providers ? [...settings.ai.providers] : foundOnly(knownRuntimes(settings), settings.ai.acpAgents, EnvService.machine());
}

/**
 * A runtime added by the person - an `ai.acpAgents` entry of their own,
 * not one built in. Only these can be removed from the settings page.
 */
function isOwnRuntime(id: string): boolean {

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

/** Phase 2 work is turned on (`features.phase2`). Off when the settings cannot be read. */
export async function phase2On(): Promise<boolean> {

    try {

        return (await load()).features.phase2 === true;

    } catch {

        return false;
    }
}

/**
 * The person's hooks in force (docs/phase-2/1-hooks.md): none while the
 * phase2 flag is off. None, and a line in the log, when the settings
 * cannot be read - a hook written wrong is said there.
 */
export async function hooksInForce(): Promise<HookSetting[]> {

    try {

        const settings = await load();

        return settings.features.phase2 === true ? settings.hooks : [];

    } catch (error) {

        logger.warning(`Eesha Code: no hooks run - settings.json could not be read. ${(error as Error).message}`);

        return [];
    }
}

/**
 * The person's machines on offer (docs/phase-2/6-machines.md): none while
 * the phase2 flag is off. None, and a line in the log, when the settings
 * cannot be read - a machine written wrong is said there.
 */
export async function machinesInForce(): Promise<MachineSetting[]> {

    try {

        const settings = await load();

        return settings.features.phase2 === true ? settings.machines : [];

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

/** A section of the file as an object to change - a new one when it is missing. */
function section(json: Record<string, unknown>, key: string): Record<string, unknown> {

    const value = json[key];

    return value && typeof value === "object" && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {};
}

/** One change from a simple control, written into settings.json. A problem when it cannot be. */
export async function changeSettings(change: SettingsChange): Promise<{ problem: string } | { ok: true }> {

    let json: Record<string, unknown>;

    try {

        json = readSettingsJson(fileText(), settingsFile()) ?? {};

    } catch (error) {

        return { problem: `${(error as Error).message} Fix it in the text box below first.` };
    }

    if (change.theme !== undefined) {

        if (!THEMES.includes(change.theme))
            return { problem: "The theme is dark, light or system." };

        json.eesha = { ...section(json, "eesha"), theme: change.theme };
    }

    if (change.fontSize !== undefined) {

        if (!isFontSize(change.fontSize))
            return { problem: `The text size is a whole number from ${FONT_SIZE.min} to ${FONT_SIZE.max}.` };

        json.eesha = { ...section(json, "eesha"), fontSize: change.fontSize };
    }

    if (change.windows !== undefined) {

        if (!WINDOW_MODES.includes(change.windows))
            return { problem: "Pages open in an app window or a browser tab." };

        json.eesha = { ...section(json, "eesha"), windows: change.windows };
    }

    if (change.port !== undefined) {

        if (!Number.isInteger(change.port) || change.port < 1024 || change.port > 65535)
            return { problem: "The port is a whole number from 1024 to 65535." };

        json.eesha = { ...section(json, "eesha"), port: change.port };
    }

    if (change.workingFolders !== undefined) {

        const problem = workingFoldersProblem(change.workingFolders);

        if (problem)
            return { problem: problem.replace("eesha.workingFolders", "the working folders").replace(/^t/, "T") };

        // Read back the way the server reads it: full paths, each once.
        const folders = serverSettingsFrom({ eesha: { workingFolders: change.workingFolders } }).workingFolders;

        const block = section(json, "eesha");

        if (folders.length)
            block.workingFolders = folders;
        else
            delete block.workingFolders;

        json.eesha = block;
    }

    if (change.runtimeTools !== undefined) {

        const tools = runtimeToolsChange(change.runtimeTools);

        if ("problem" in tools)
            return tools;

        const block = section(json, "eesha");
        const runtimes = section(block, "runtimes");

        if (tools.toolsOff.length)
            runtimes[tools.id] = { toolsOff: tools.toolsOff };
        else
            delete runtimes[tools.id];

        if (Object.keys(runtimes).length)
            block.runtimes = runtimes;
        else
            delete block.runtimes;

        json.eesha = block;
    }

    // The settings as they are now, read once and only when a runtime
    // change needs them.
    let current: EngineSettings | undefined;

    const engine = async (): Promise<EngineSettings | { problem: string }> => {

        try {

            return current ??= await load();

        } catch (error) {

            return { problem: `${(error as Error).message} Fix it in the text box below first.` };
        }
    };

    // The runtimes the picker shows once this change is written.
    let shownAfter: string[] | undefined;

    if (change.providers !== undefined) {

        const providers = change.providers;

        if (!Array.isArray(providers) || providers.some(id => typeof id !== "string") || new Set(providers).size !== providers.length)
            return { problem: "Send the runtimes as a list of ids, each once." };

        if (!providers.length)
            return { problem: "Keep at least one runtime in the picker." };

        const settings = await engine();

        if ("problem" in settings)
            return settings;

        const ai = section(json, "ai");

        // The runtimes found, in the default order: the same as no list,
        // and a runtime installed later shows by itself.
        const found = foundOnly(knownRuntimes(settings), settings.ai.acpAgents, EnvService.machine());

        if (providers.length === found.length && providers.every((id, index) => id === found[index]))
            delete ai.providers;
        else
            ai.providers = providers;

        // Ticking or unticking a runtime never moves the default: with
        // none named, the one in effect now is written down. It also
        // keeps the engine's rule that the list holds ai@1's runtime -
        // without a name that is ghcp, which may not be ticked.
        const before = startRuntime(shownRuntimes(settings), defaultRuntimeOf(settings));

        if (defaultRuntimeOf(settings) === undefined && before && providers.includes(before))
            ai["ai@1"] = { ...section(ai, "ai@1"), provider: before };

        shownAfter = providers;

        if (Object.keys(ai).length)
            json.ai = ai;
        else
            delete json.ai;
    }

    if (change.defaultRuntime !== undefined) {

        const id = change.defaultRuntime;

        if (typeof id !== "string" || !id.trim())
            return { problem: "Send the default runtime's id." };

        const settings = await engine();

        if ("problem" in settings)
            return settings;

        if (!(shownAfter ?? shownRuntimes(settings)).includes(id))
            return { problem: `Tick ${id} first: the default runtime must be one the picker shows.` };

        const ai = section(json, "ai");

        ai["ai@1"] = { ...section(ai, "ai@1"), provider: id };
        json.ai = ai;
    }

    if (change.flag !== undefined) {

        const flag = change.flag as { name?: unknown; on?: unknown } | null;

        if (!flag || typeof flag !== "object" || !(PAGE_FLAGS as readonly unknown[]).includes(flag.name) || typeof flag.on !== "boolean")
            return { problem: "Not a flag this page changes." };

        json.features = { ...section(json, "features"), [flag.name as string]: flag.on };
    }

    if (change.env !== undefined) {

        const problem = envChange(json, change.env);

        if (problem)
            return { problem };
    }

    return saveSettingsText(JSON.stringify(json, undefined, 2) + "\n");
}

/**
 * One environment variable allowed or denied, written into `json`:
 * allowed takes the name out of `env.denied` in any letter case, denied
 * adds it. The `env` section goes when nothing is left in it. A problem
 * when the change cannot be made.
 */
function envChange(json: Record<string, unknown>, value: unknown): string | undefined {

    const { name, allowed } = (value ?? {}) as { name?: unknown; allowed?: unknown };

    if (typeof name !== "string" || !name.trim() || name !== name.trim() || name.includes("=") || name.includes("${{") || typeof allowed !== "boolean")
        return "Send the environment variable's name, and whether it is allowed.";

    if (alwaysPasses(name))
        return `${name} always passes: commands cannot run without it.`;

    const block = section(json, "env");

    if (block.denied !== undefined && !Array.isArray(block.denied))
        return "'env.denied' in settings.json is not a list. Fix it in the text box below first.";

    const rest = ((block.denied ?? []) as unknown[]).filter(one => typeof one !== "string" || one.toUpperCase() !== name.toUpperCase());
    const denied = allowed ? rest : [...rest, name];

    if (denied.length)
        block.denied = denied;
    else
        delete block.denied;

    if (Object.keys(block).length)
        json.env = block;
    else
        delete json.env;

    return undefined;
}

/**
 * Reads settings.json, lets `edit` change it, then checks and writes it
 * the same way a control's change is. `edit` returns a problem to stop
 * without writing. Used by the connectors' choices (connectors/config.ts)
 * and by the hooks below.
 */
export async function editSettingsJson(edit: (json: Record<string, unknown>) => string | undefined): Promise<{ problem: string } | { ok: true }> {

    let json: Record<string, unknown>;

    try {

        json = readSettingsJson(fileText(), settingsFile()) ?? {};

    } catch (error) {

        return { problem: `${(error as Error).message} Fix settings.json first.` };
    }

    const problem = edit(json);

    if (problem)
        return { problem };

    return saveSettingsText(JSON.stringify(json, undefined, 2) + "\n");
}

/** The whole file from the text box: checked, then written. */
export async function saveSettingsText(text: string): Promise<{ problem: string } | { ok: true }> {

    if (typeof text !== "string")
        return { problem: "Send the file's text." };

    const problem = await checkSettingsText(text);

    if (problem)
        return { problem };

    writeAtomic(settingsFile(), text);

    return { ok: true };
}

/**
 * One runtime's tool settings from the page, checked: a runtime id, and
 * tool names with no comma (the page splits on commas), each once.
 */
function runtimeToolsChange(value: unknown): { problem: string } | { id: string; toolsOff: string[] } {

    const { id, toolsOff } = (value ?? {}) as Record<string, unknown>;

    if (typeof id !== "string" || !RUNTIME_ID.test(id))
        return { problem: "Send the runtime's id." };

    if (!Array.isArray(toolsOff) || !toolsOff.every(one => typeof one === "string" && one.trim() && !one.includes(",")))
        return { problem: "Tools to turn off are tool names, separated by commas." };

    return { id, toolsOff: [...new Set((toolsOff as string[]).map(one => one.trim()))] };
}

/** A runtime's id: letters, digits, dot, dash and underscore, starting with a letter or digit. */
const RUNTIME_ID = /^[a-z0-9][a-z0-9._-]{0,39}$/i;

/**
 * The arguments box's text as a list: split on spaces, with "double
 * quotes" around an argument that holds spaces. Nothing when a quote is
 * left open.
 */
export function splitArgs(text: string): string[] | undefined {

    const args: string[] = [];
    let current = "";
    let quoted = false;
    let started = false;

    for (const char of text) {

        if (char === "\"") {

            quoted = !quoted;
            started = true;

        } else if (/\s/.test(char) && !quoted) {

            if (started)
                args.push(current);

            current = "";
            started = false;

        } else {

            current += char;
            started = true;
        }
    }

    if (quoted)
        return undefined;

    if (started)
        args.push(current);

    return args;
}

/** What the Add runtime form sends - `POST /api/settings/runtime/add`. */
export interface NewRuntime {

    id?: unknown;

    command?: unknown;

    /** The arguments as typed on one line - see {@link splitArgs}. */
    args?: unknown;
}

/** The file as JSON, and the settings as the engine reads them. A problem when either cannot be read. */
async function readBoth(): Promise<{ json: Record<string, unknown>; settings: EngineSettings } | { problem: string }> {

    try {

        return { json: readSettingsJson(fileText(), settingsFile()) ?? {}, settings: await load() };

    } catch (error) {

        return { problem: `${(error as Error).message} Fix it in the text box below first.` };
    }
}

/**
 * Adds a runtime from the settings page: checks it, starts it once to
 * see that it speaks ACP (see runtimeProbe.ts), then writes it into
 * `ai.acpAgents`. When the file lists the runtimes the picker shows
 * (`ai.providers`), the new one goes on the end of that list; with no
 * list it shows by itself, since its program was just found.
 */
export async function addRuntime(input: NewRuntime, probe: typeof probeAcp = probeAcp): Promise<{ problem: string } | { ok: true }> {

    const id = typeof input.id === "string" ? input.id.trim() : "";
    const command = typeof input.command === "string" ? input.command.trim() : "";

    if (!RUNTIME_ID.test(id))
        return { problem: "The id is 1 to 40 letters, digits, dots, dashes or underscores, starting with a letter or a digit - for example my-agent." };

    if (!command)
        return { problem: "Type the command that starts the program - its name on PATH, or its full path." };

    const args = splitArgs(typeof input.args === "string" ? input.args : "");

    if (!args)
        return { problem: "A double quote in the arguments is not closed." };

    const both = await readBoth();

    if ("problem" in both)
        return both;

    const { json, settings } = both;

    if (knownRuntimes(settings).some(known => known.toLowerCase() === id.toLowerCase()))
        return { problem: `There is already a runtime called ${id}. Pick another id.` };

    const env = EnvService.machine();

    // The same lookup as "Found": on PATH, or a file at a full path.
    const [check] = checkRuntimes([id], { [id]: { agent: { command }, source: "settings page" } as never }, env);

    if (!check.found)
        return { problem: `'${command}' is not found on this machine: not on PATH, and not a file at that path.` };

    const answer: ProbeResult = await probe(command, args, env);

    if ("problem" in answer)
        return answer;

    const ai = section(json, "ai");
    const agents = section(ai, "acpAgents");

    agents[id] = { command, ...(args.length ? { args } : {}) };
    ai.acpAgents = agents;

    if (Array.isArray(ai.providers))
        ai.providers = [...ai.providers, id];

    json.ai = ai;

    return saveSettingsText(JSON.stringify(json, undefined, 2) + "\n");
}

/**
 * Removes a runtime the person added (see {@link isOwnRuntime}) from
 * `ai.acpAgents`, and from `ai.providers` when the file lists it. The
 * default runtime cannot be removed - another is picked first.
 */
export async function removeRuntime(id: unknown): Promise<{ problem: string } | { ok: true }> {

    if (typeof id !== "string" || !isOwnRuntime(id))
        return { problem: "Only a runtime you added can be removed." };

    const both = await readBoth();

    if ("problem" in both)
        return both;

    const { json, settings } = both;
    const ai = section(json, "ai");
    const agents = section(ai, "acpAgents");

    if (!Object.prototype.hasOwnProperty.call(agents, id))
        return { problem: `${id} is not in settings.json.` };

    if (startRuntime(shownRuntimes(settings), defaultRuntimeOf(settings)) === id)
        return { problem: `${id} is the default runtime. Pick another default first.` };

    delete agents[id];

    if (Object.keys(agents).length)
        ai.acpAgents = agents;
    else
        delete ai.acpAgents;

    if (Array.isArray(ai.providers))
        ai.providers = ai.providers.filter(one => one !== id);

    if (Object.keys(ai).length)
        json.ai = ai;
    else
        delete json.ai;

    return saveSettingsText(JSON.stringify(json, undefined, 2) + "\n");
}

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
function machineEntry(input: NewMachine): { key: string; machine: Record<string, unknown> } | { problem: string } {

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
function machinesIn(json: Record<string, unknown>): Record<string, unknown> | undefined {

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
