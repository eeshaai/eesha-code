import { EnvService } from "../../core/env/envService";
import { readJson as readSettingsJson, type EngineSettings } from "../../core/settings/engineSettings";
import { defaultRuntimeOf, startRuntime } from "../../chat/chatRules";
import { checkRuntimes } from "../doctor";
import { probeAcp, type ProbeResult } from "../runtimeProbe";
import { fileText, isOwnRuntime, knownRuntimes, load, settingsFile, shownRuntimes } from "../settingsPage";
import { checkAndWrite, editSettingsJson, inTurn, section } from "./changes";

/*
 * Runtimes on the settings page: their tool settings, the arguments box, and adding or removing one.
 */

/**
 * One runtime's tool settings from the page, checked: a runtime id, and
 * tool names with no comma (the page splits on commas), each once.
 */
export function runtimeToolsChange(value: unknown): { problem: string } | { id: string; toolsOff: string[] } {

    const { id, toolsOff } = (value ?? {}) as Record<string, unknown>;

    if (typeof id !== "string" || !RUNTIME_ID.test(id))
        return { problem: "Send the runtime's id." };

    if (!Array.isArray(toolsOff) || !toolsOff.every(one => typeof one === "string" && one.trim() && !one.includes(",")))
        return { problem: "Tools to turn off are tool names, separated by commas." };

    return { id, toolsOff: [...new Set((toolsOff as string[]).map(one => one.trim()))] };
}

/** A runtime's id: letters, digits, dot, dash and underscore, starting with a letter or digit. */
export const RUNTIME_ID = /^[a-z0-9][a-z0-9._-]{0,39}$/i;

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
export async function readBoth(): Promise<{ json: Record<string, unknown>; settings: EngineSettings } | { problem: string }> {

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

    if (knownRuntimes(both.settings).some(known => known.toLowerCase() === id.toLowerCase()))
        return { problem: `There is already a runtime called ${id}. Pick another id.` };

    const env = EnvService.machine();

    // The same lookup as "Found": on PATH, or a file at a full path.
    const [check] = checkRuntimes([id], { [id]: { agent: { command }, source: "settings page" } as never }, env);

    if (!check.found)
        return { problem: `'${command}' is not found on this machine: not on PATH, and not a file at that path.` };

    const answer: ProbeResult = await probe(command, args, env);

    if ("problem" in answer)
        return answer;

    // Starting the program took a while: the file is read again, so a change made meanwhile stays.
    return editSettingsJson(json => {

        const ai = section(json, "ai");
        const agents = section(ai, "acpAgents");

        if (Object.keys(agents).some(known => known.toLowerCase() === id.toLowerCase()))
            return `There is already a runtime called ${id}. Pick another id.`;

        agents[id] = { command, ...(args.length ? { args } : {}) };
        ai.acpAgents = agents;

        if (Array.isArray(ai.providers))
            ai.providers = [...ai.providers, id];

        json.ai = ai;

        return undefined;
    });
}

/**
 * Removes a runtime the person added (see {@link isOwnRuntime}) from
 * `ai.acpAgents`, and from `ai.providers` when the file lists it. The
 * default runtime cannot be removed - another is picked first.
 */
export function removeRuntime(id: unknown): Promise<{ problem: string } | { ok: true }> {

    return inTurn(() => takeOut(id));
}

async function takeOut(id: unknown): Promise<{ problem: string } | { ok: true }> {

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

    return checkAndWrite(JSON.stringify(json, undefined, 2) + "\n");
}
