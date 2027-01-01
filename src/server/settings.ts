import * as path from "path";

import { eeshaPath, readJson } from "./paths";

/*
 * The server's own settings, read from `eesha` in
 * ~/.eesha/settings.json:
 *
 *   "eesha": {
 *     "port": 7420, "theme": "dark", "fontSize": 16,
 *     "workingFolders": ["C:\\src"],
 *     "runtimes": {
 *       "kiro-cli": { "toolsOff": ["str_replace", "fs_write"] }
 *     }
 *   }
 *
 * `workingFolders`: the folders where the person keeps their code. The
 * folder browser lists them beside the drives, and lists the git repos in
 * them (see gitReposIn in folders.ts) for a quick pick.
 *
 * `runtimes`: per runtime id, the runtime's own tools to turn off, by its
 * own names - the name in brackets on a tool call's log line.
 *
 * `windows`: where Eesha Code's pages open. "app" (the default): Chrome
 * or Edge with no address bar or tabs (core/process/appWindow.ts), for
 * `eesha start` and `eesha open` and for a link opened in a new window.
 * "tab": a normal browser tab, as any web page.
 *
 * `editorArea`: where a session's files open. "right" (the default): on
 * the right, the session in the center. "center": in the center, the chat
 * on the right.
 *
 * `commandCheck`: `{ "runtime": "claude", "model": "<model id>" }` - the
 * runtime and model a failed command block is checked with. A failed
 * block shows "Check with <model>" only while this is set and that
 * runtime is still shown in the picker (server/commandCheck.ts).
 *
 * `askBeforeWakeups`: false, the AI sets a wakeup with no question
 * asked - the chat shows a line and the strip has Cancel. True: each
 * wakeup it sets is asked first, in the tab showing the chat, and
 * refused when no tab does.
 *
 * Everything else in that file (runtimes, models, MCP servers, feature
 * flags) is read by the engine the same way as the profile's settings.json.
 */

export const DEFAULT_PORT = 7420;

/**
 * The page's text size in px: what the A+ and A- buttons on the settings
 * page change, one px a press. Every size on the page - text and icons -
 * is worked out from it.
 */
export const FONT_SIZE = { default: 16, min: 11, max: 24 } as const;

/** Whether a value is a text size the page takes: a whole number from 11 to 24. */
export function isFontSize(value: unknown): value is number {

    return typeof value === "number" && Number.isInteger(value) && value >= FONT_SIZE.min && value <= FONT_SIZE.max;
}

/** "system" follows the computer's own dark or light setting. */
export type Theme = "dark" | "light" | "system";

const THEMES: readonly Theme[] = ["dark", "light", "system"];

/** Where Eesha Code's pages open - see the note at the top. */
export type WindowMode = "app" | "tab";

export const WINDOW_MODES: readonly WindowMode[] = ["app", "tab"];

/** Which side of a session its open files take - `eesha.editorArea`. */
export type EditorAreaSide = "right" | "center";

export const EDITOR_AREAS: readonly EditorAreaSide[] = ["right", "center"];

/** What one runtime's sessions may use - `eesha.runtimes.<id>`. */
export interface RuntimeTools {

    /** The runtime's own tools to take away, by its own names. */
    toolsOff: string[];
}

/** The runtime and model a failed command block is checked with - `eesha.commandCheck`. */
export interface CommandCheckSetting {

    runtime: string;

    model: string;
}

export interface ServerSettings {

    port: number;

    theme: Theme;

    /** The page's text size in px - see FONT_SIZE. */
    fontSize: number;

    /** Where Eesha Code's pages open - see the note at the top. */
    windows: WindowMode;

    /** Where files open: right of the session, or in the center with the chat on the right. */
    editorArea: EditorAreaSide;

    /** Where the person keeps their code: full paths, each once, in the file's order. Ones that do not exist now are kept. */
    workingFolders: string[];

    /** Per runtime id - see {@link RuntimeTools}. A runtime not listed keeps all its tools. */
    runtimes: Record<string, RuntimeTools>;

    /** Each wakeup the AI sets is asked first - see the note at the top. */
    askBeforeWakeups: boolean;

    /** What checks a failed command block. Not set: no Check button. */
    commandCheck?: CommandCheckSetting;

    /** What was wrong with the file, said once at start. The defaults are used instead. */
    problems: string[];
}

/** The `eesha` block, with defaults for what is missing or wrong. */
export function readServerSettings(file: string = eeshaPath("settings.json")): ServerSettings {

    return serverSettingsFrom(readJson(file));
}

/** The `eesha` block of a settings file's JSON - see {@link readServerSettings}. */
export function serverSettingsFrom(json: unknown): ServerSettings {

    const problems: string[] = [];

    const block = json && typeof json === "object" ? (json as Record<string, unknown>).eesha : undefined;

    if (block !== undefined && (typeof block !== "object" || block === null))
        problems.push("eesha must be an object - using the defaults.");

    const own = block && typeof block === "object" ? block as Record<string, unknown> : {};

    let port = DEFAULT_PORT;

    if (own.port !== undefined) {

        if (typeof own.port === "number" && Number.isInteger(own.port) && own.port >= 1024 && own.port <= 65535)
            port = own.port;
        else
            problems.push(`eesha.port must be a whole number from 1024 to 65535 - using ${DEFAULT_PORT}.`);
    }

    let theme: Theme = "dark";

    if (own.theme !== undefined) {

        if (THEMES.includes(own.theme as Theme))
            theme = own.theme as Theme;
        else
            problems.push("eesha.theme must be \"dark\", \"light\" or \"system\" - using dark.");
    }

    let fontSize: number = FONT_SIZE.default;

    if (own.fontSize !== undefined) {

        if (isFontSize(own.fontSize))
            fontSize = own.fontSize;
        else
            problems.push(`eesha.fontSize must be a whole number from ${FONT_SIZE.min} to ${FONT_SIZE.max} - using ${FONT_SIZE.default}.`);
    }

    let windows: WindowMode = "app";

    if (own.windows !== undefined) {

        if (WINDOW_MODES.includes(own.windows as WindowMode))
            windows = own.windows as WindowMode;
        else
            problems.push("eesha.windows must be \"app\" or \"tab\" - using app.");
    }

    let editorArea: EditorAreaSide = "right";

    if (own.editorArea !== undefined) {

        if (EDITOR_AREAS.includes(own.editorArea as EditorAreaSide))
            editorArea = own.editorArea as EditorAreaSide;
        else
            problems.push("eesha.editorArea must be \"right\" or \"center\" - using right.");
    }

    const workingFolders = workingFoldersFrom(own.workingFolders, problems);

    const runtimes = runtimeToolsFrom(own.runtimes, problems);

    let askBeforeWakeups = false;

    if (own.askBeforeWakeups !== undefined) {

        if (typeof own.askBeforeWakeups === "boolean")
            askBeforeWakeups = own.askBeforeWakeups;
        else
            problems.push("eesha.askBeforeWakeups must be true or false - using false.");
    }

    const commandCheck = commandCheckFrom(own.commandCheck, problems);

    return { port, theme, fontSize, windows, editorArea, workingFolders, runtimes, askBeforeWakeups, ...(commandCheck ? { commandCheck } : {}), problems };
}

/** Whether a value is a `commandCheck`: a runtime id and a model id, both filled in. */
export function isCommandCheck(value: unknown): value is CommandCheckSetting {

    if (!value || typeof value !== "object" || Array.isArray(value))
        return false;

    const { runtime, model } = value as Record<string, unknown>;

    return typeof runtime === "string" && !!runtime.trim() && typeof model === "string" && !!model.trim();
}

/** `eesha.commandCheck`, or nothing - a wrong one is said and left out. */
function commandCheckFrom(value: unknown, problems: string[]): CommandCheckSetting | undefined {

    if (value === undefined)
        return undefined;

    if (!isCommandCheck(value)) {

        problems.push("eesha.commandCheck must be { \"runtime\": \"<id>\", \"model\": \"<id>\" } - failed commands get no Check button.");

        return undefined;
    }

    return { runtime: value.runtime.trim(), model: value.model.trim() };
}

/** Why `value` cannot be `eesha.workingFolders`, or nothing when it can. */
export function workingFoldersProblem(value: unknown): string | undefined {

    if (!Array.isArray(value) || value.some(one => typeof one !== "string" || !one.trim()))
        return "eesha.workingFolders must be a list of folder paths.";

    const relative = (value as string[]).find(one => !path.isAbsolute(one.trim()));

    if (relative !== undefined)
        return `"${relative}" in eesha.workingFolders is not a full folder path.`;

    return undefined;
}

/** `eesha.workingFolders`, each once. Nothing when it is wrong - the problem is said. */
function workingFoldersFrom(value: unknown, problems: string[]): string[] {

    if (value === undefined)
        return [];

    const problem = workingFoldersProblem(value);

    if (problem) {

        problems.push(`${problem.replace(/\.$/, "")} - no working folders are used.`);

        return [];
    }

    const folders: string[] = [];

    for (const one of value as string[]) {

        const resolved = path.resolve(one.trim());

        if (!folders.some(other => sameFolder(other, resolved)))
            folders.push(resolved);
    }

    return folders;
}

/** Whether two full paths are the same folder: case does not count on Windows. */
export function sameFolder(left: string, right: string): boolean {

    return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** `eesha.runtimes`, with what is wrong said and left out. */
function runtimeToolsFrom(value: unknown, problems: string[]): Record<string, RuntimeTools> {

    if (value === undefined)
        return {};

    if (!value || typeof value !== "object" || Array.isArray(value)) {

        problems.push("eesha.runtimes must be an object of runtime ids - no tools are turned off.");

        return {};
    }

    const runtimes: Record<string, RuntimeTools> = {};

    for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {

        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {

            problems.push(`eesha.runtimes.${id} must be an object with toolsOff - left out.`);

            continue;
        }

        const { toolsOff } = entry as Record<string, unknown>;

        if (toolsOff === undefined) {

            runtimes[id] = { toolsOff: [] };

            continue;
        }

        if (!Array.isArray(toolsOff) || toolsOff.some(one => typeof one !== "string" || !one.trim())) {

            problems.push(`eesha.runtimes.${id}.toolsOff must be a list of tool names - left out.`);

            runtimes[id] = { toolsOff: [] };

            continue;
        }

        runtimes[id] = { toolsOff: [...new Set((toolsOff as string[]).map(one => one.trim()))] };
    }

    return runtimes;
}
