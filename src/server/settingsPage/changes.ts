import { alwaysPasses, EnvService } from "../../core/env/envService";
import { readJson as readSettingsJson, type EngineSettings } from "../../core/settings/engineSettings";
import { defaultRuntimeOf, startRuntime } from "../../chat/chatRules";
import { foundOnly } from "../doctor";
import { writeAtomic } from "../paths";
import type { SettingsChange } from "../protocol";
import { EDITOR_AREAS, serverSettingsFrom, FONT_SIZE, isCommandCheck, isFontSize, WINDOW_MODES, workingFoldersProblem } from "../settings";
import { PAGE_FLAGS, THEMES, checkSettingsText, fileText, knownRuntimes, load, settingsFile, shownRuntimes } from "../settingsPage";
import { runtimeToolsChange } from "./runtimes";

/*
 * Writing settings.json: one change from a simple control, an environment variable, an edit, or the whole file from the text box.
 */

/** The last change to settings.json that was asked for. */
let lastChange: Promise<unknown> = Promise.resolve();

/**
 * One change at a time: each reads the file, changes its own copy and
 * writes it whole, so two at once would lose one. Everything from the
 * read to the write goes in `work`. Never called from inside another `work`.
 */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {

    const done = lastChange.then(work);

    lastChange = done.catch(() => undefined);

    return done;
}

/** A section of the file as an object to change - a new one when it is missing. */
export function section(json: Record<string, unknown>, key: string): Record<string, unknown> {

    const value = json[key];

    return value && typeof value === "object" && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {};
}

/** One change from a simple control, written into settings.json. A problem when it cannot be. */
export function changeSettings(change: SettingsChange): Promise<{ problem: string } | { ok: true }> {

    return inTurn(() => applyChange(change));
}

async function applyChange(change: SettingsChange): Promise<{ problem: string } | { ok: true }> {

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

    if (change.editorArea !== undefined) {

        if (!EDITOR_AREAS.includes(change.editorArea))
            return { problem: "The editor area is on the right or in the center." };

        json.eesha = { ...section(json, "eesha"), editorArea: change.editorArea };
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

    if (change.commandCheck !== undefined) {

        const block = section(json, "eesha");

        if (change.commandCheck === null)
            delete block.commandCheck;

        else {

            if (!isCommandCheck(change.commandCheck))
                return { problem: "Pick a runtime and a model to check failed commands with." };

            const settings = await engine();

            if ("problem" in settings)
                return settings;

            if (!(shownAfter ?? shownRuntimes(settings)).includes(change.commandCheck.runtime))
                return { problem: `Tick ${change.commandCheck.runtime} first: failed commands are checked only with a runtime the picker shows.` };

            block.commandCheck = { runtime: change.commandCheck.runtime.trim(), model: change.commandCheck.model.trim() };
        }

        json.eesha = block;
    }

    return checkAndWrite(JSON.stringify(json, undefined, 2) + "\n");
}

/**
 * One environment variable allowed or denied, written into `json`:
 * allowed takes the name out of `env.denied` in any letter case, denied
 * adds it. The `env` section goes when nothing is left in it. A problem
 * when the change cannot be made.
 */
export function envChange(json: Record<string, unknown>, value: unknown): string | undefined {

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
 * without writing. Used by the connectors' choices (connectors/base/settings.ts)
 * and by the hooks below.
 */
export function editSettingsJson(edit: (json: Record<string, unknown>) => string | undefined): Promise<{ problem: string } | { ok: true }> {

    return inTurn(() => applyEdit(edit));
}

async function applyEdit(edit: (json: Record<string, unknown>) => string | undefined): Promise<{ problem: string } | { ok: true }> {

    let json: Record<string, unknown>;

    try {

        json = readSettingsJson(fileText(), settingsFile()) ?? {};

    } catch (error) {

        return { problem: `${(error as Error).message} Fix settings.json first.` };
    }

    const problem = edit(json);

    if (problem)
        return { problem };

    return checkAndWrite(JSON.stringify(json, undefined, 2) + "\n");
}

/** The whole file from the text box: checked, then written. */
export function saveSettingsText(text: string): Promise<{ problem: string } | { ok: true }> {

    return inTurn(() => checkAndWrite(text));
}

/** The file's new text, checked and written. Only from inside {@link inTurn}. */
export async function checkAndWrite(text: string): Promise<{ problem: string } | { ok: true }> {

    if (typeof text !== "string")
        return { problem: "Send the file's text." };

    const problem = await checkSettingsText(text);

    if (problem)
        return { problem };

    await writeSettings(text);

    return { ok: true };
}

/**
 * Writes settings.json. Windows refuses to replace a file that is open,
 * and this server itself may be reading it at that moment. So wait a
 * little and try again, for two seconds at most. The wait must not block
 * the server: the read that holds the file could then never finish.
 */
async function writeSettings(text: string): Promise<void> {

    for (let tries = 1; ; tries++) {

        try {

            return writeAtomic(settingsFile(), text);

        } catch (error) {

            const code = (error as NodeJS.ErrnoException).code;

            if (tries >= 40 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES"))
                throw error;

            await new Promise(resolve => setTimeout(resolve, 50));
        }
    }
}
