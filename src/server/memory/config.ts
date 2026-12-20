import { eeshaPath, readJson } from "../paths";
import type { ConnectorAccess, MemoryChoices, MemoryPick, MemoryRuntime } from "../protocol";
import { editSettingsJson } from "../settingsPage";

/*
 * What the person chose for memory, kept in ~/.eesha/settings.json:
 *
 *   "eesha": { "memory": { "access": "write", "askOnSave": false, "use": { "claude": "own" } } }
 *
 * With no entry, memory is on with read and write, the AI's saves do not
 * ask, and no runtime's memory has been picked yet.
 */

const ACCESS: readonly ConnectorAccess[] = ["off", "read", "write"];

export const DEFAULT_MEMORY: MemoryChoices = { access: "write", askOnSave: false, use: {} };

const RUNTIMES: readonly MemoryRuntime[] = ["claude", "kiro", "copilot"];

const PICKS: readonly MemoryPick[] = ["eesha", "own"];

/**
 * The picks in a saved block. One of the wrong shape is left out. Before
 * there was a pick, `claudeMemoryOff: true` said Claude uses ours.
 */
function picksFrom(own: Record<string, unknown>): MemoryChoices["use"] {

    const saved = own.use && typeof own.use === "object" ? own.use as Record<string, unknown> : {};
    const use: MemoryChoices["use"] = own.claudeMemoryOff === true ? { claude: "eesha" } : {};

    for (const runtime of RUNTIMES)
        if (PICKS.includes(saved[runtime] as MemoryPick))
            use[runtime] = saved[runtime] as MemoryPick;

    return use;
}

/** The `eesha.memory` block of a settings file's JSON. A value of the wrong shape takes its default. */
export function memoryFrom(json: unknown): MemoryChoices {

    const block = json && typeof json === "object" ? (json as Record<string, unknown>).eesha : undefined;
    const own = block && typeof block === "object" ? (block as Record<string, unknown>).memory : undefined;

    if (!own || typeof own !== "object" || Array.isArray(own))
        return { ...DEFAULT_MEMORY };

    const { access, askOnSave } = own as Record<string, unknown>;

    return {
        access: ACCESS.includes(access as ConnectorAccess) ? access as ConnectorAccess : DEFAULT_MEMORY.access,
        askOnSave: typeof askOnSave === "boolean" ? askOnSave : DEFAULT_MEMORY.askOnSave,
        use: picksFrom(own as Record<string, unknown>)
    };
}

/** Whether the connector was turned off - `enabled: false`. The other choices stay as they were. */
function turnedOff(json: unknown): boolean {

    return (json as { eesha?: { memory?: { enabled?: unknown } } } | undefined)?.eesha?.memory?.enabled === false;
}

/** The choices that count now, from ~/.eesha/settings.json. Turned off on the Connectors page: access is off. */
export function readMemoryChoices(file: string = eeshaPath("settings.json")): MemoryChoices {

    const json = readJson(file);

    return { ...memoryFrom(json), ...(turnedOff(json) ? { access: "off" as const } : {}) };
}

/** The choices as they are saved, also while memory is turned off. */
export function savedMemoryChoices(file: string = eeshaPath("settings.json")): MemoryChoices {

    return memoryFrom(readJson(file));
}

/** Checks a change the page sent: only the three known values, each of its own kind. */
export function checkMemoryChange(value: unknown): { change: Partial<MemoryChoices> } | { problem: string } {

    if (!value || typeof value !== "object" || Array.isArray(value))
        return { problem: "Send the memory choices to change." };

    const { access, askOnSave, use } = value as Record<string, unknown>;
    const change: Partial<MemoryChoices> = {};

    if (access !== undefined) {

        if (!ACCESS.includes(access as ConnectorAccess))
            return { problem: "Memory access must be off, read or write." };

        change.access = access as ConnectorAccess;
    }

    if (askOnSave !== undefined) {

        if (typeof askOnSave !== "boolean")
            return { problem: "Send the ask-before-saving choice as true or false." };

        change.askOnSave = askOnSave;
    }

    if (use !== undefined) {

        const picks = use && typeof use === "object" && !Array.isArray(use) ? Object.entries(use) : [];

        if (!picks.length || !picks.every(([runtime, pick]) => RUNTIMES.includes(runtime as MemoryRuntime) && PICKS.includes(pick as MemoryPick)))
            return { problem: "Send which memory claude, kiro or copilot uses: eesha or own." };

        change.use = Object.fromEntries(picks) as MemoryChoices["use"];
    }

    return { change };
}

/** Writes a change into `eesha.memory`, keeping what it does not name - the other runtimes' picks too. */
export function saveMemoryChoices(change: Partial<MemoryChoices>): Promise<{ problem: string } | { ok: true }> {

    return editSettingsJson(json => {

        const eesha = json.eesha && typeof json.eesha === "object" && !Array.isArray(json.eesha)
            ? { ...json.eesha as Record<string, unknown> }
            : {};

        const before = memoryFrom(json);

        eesha.memory = { ...before, ...change, use: { ...before.use, ...change.use }, ...(turnedOff(json) ? { enabled: false } : {}) };
        json.eesha = eesha;

        return undefined;
    });
}
