import * as fs from "fs";
import * as path from "path";

import { PURPOSE_KEY } from "../agent/providers/describe";
import type { LogMeta, ToolArg } from "../models/run";
import { toolText, WHOLE_INPUT } from "./shortText";

/**
 * The whole text of a tool call - each argument it was given, and what
 * it returned - and the short form a chat keeps of it.
 *
 * A chat's file keeps a short text whole. Of a long one it keeps only the
 * first and last lines and the line count, so the file stays small and a
 * chat opens fast. The whole text goes in a file of its own, in a folder
 * beside the chat's file named like it: `chats/<chatId>.jsonl` keeps its
 * calls' texts in `chats/<chatId>/`. The chat opens one in the editor.
 *
 * Only a call with an id gets such a file - the id is its name. Every
 * runtime gives one; a call without one keeps only its short form.
 */

export { EDGE_LINES, WHOLE_INPUT, WHOLE_LINES, toolText } from "./shortText";

/** Which text of a call a file holds: its arguments, or what it returned. */
export type ToolTextPart = "input" | "output";

/** One argument's value as text: a string as it is, any other value as indented JSON. */
export function argText(value: unknown): string {

    if (typeof value === "string")
        return value;

    if (value === undefined || value === null)
        return "";

    if (typeof value === "number" || typeof value === "boolean")
        return String(value);

    return jsonOf(value);
}

/** Any value as indented JSON. Empty for one that cannot be written as JSON. */
function jsonOf(value: unknown): string {

    try {

        return JSON.stringify(value, undefined, 2) ?? "";

    } catch {

        return "";
    }
}

/**
 * A call's arguments, each as text. An input that is not a set of named
 * arguments - a bare string, a list - is one argument named "input".
 * The purpose an MCP client adds is left out: the row's title already
 * says it (see `toolTitle`).
 */
function wholeArgs(input: unknown): Array<{ name: string; value: string }> {

    if (input === undefined || input === null)
        return [];

    if (typeof input !== "object" || Array.isArray(input))
        return [{ name: WHOLE_INPUT, value: argText(input) }];

    return Object.entries(input as Record<string, unknown>)
        .filter(([name, value]) => name !== PURPOSE_KEY && value !== undefined && value !== null)
        .map(([name, value]) => ({ name, value: argText(value) }));
}

/** The folder beside an events file where its calls' whole texts go: the file's own path without `.jsonl`. */
export function toolTextsFolder(eventsFile: string): string {

    return eventsFile.replace(/\.jsonl$/i, "");
}

/**
 * A call id as a file name. Only letters, digits, `.`, `_` and `-`; no
 * leading dot, so it can never name a folder above or a hidden file.
 */
function fileStem(callId: string): string {

    return callId.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 150) || "call";
}

/** The file one text of one call is kept in. */
export function toolTextFile(eventsFile: string, callId: string, part: ToolTextPart): string {

    return path.join(toolTextsFolder(eventsFile), `${fileStem(callId)}.${part === "input" ? "input.json" : "output.txt"}`);
}

/**
 * A line as the chat keeps it. A tool call's whole input and output
 * become `args` and `returned`; a long one is written whole to its own
 * file beside `eventsFile` first. Any other line comes back as it is.
 *
 * `failed` hears a file that could not be written. The line is kept all
 * the same - its short form is still right, only Open will say the whole
 * text is missing.
 */
export function keepToolTexts<T extends LogMeta>(line: T, eventsFile: string | undefined, failed?: (error: unknown) => void): T {

    if (!("wholeInput" in line) && !("wholeOutput" in line))
        return line;

    const { wholeInput, wholeOutput, ...kept } = line;

    const write = (part: ToolTextPart, text: string): void => {

        if (!eventsFile || !line.callId)
            return;

        try {

            const file = toolTextFile(eventsFile, line.callId, part);

            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text, "utf8");

        } catch (error) {

            try {

                failed?.(error);

            } catch {

                // A failing callback must not stop the line either.
            }
        }
    };

    const whole = wholeArgs(wholeInput);
    const args: ToolArg[] = whole.map(({ name, value }) => ({ name, text: toolText(value) }));

    // As JSON whatever it is, so reading one argument back is one parse.
    if (args.some(arg => arg.text.tail !== undefined))
        write("input", jsonOf(wholeInput));

    const returned = wholeOutput !== undefined ? toolText(wholeOutput) : undefined;

    if (returned?.tail !== undefined)
        write("output", wholeOutput!);

    return {
        ...kept,
        ...(args.length ? { args } : {}),
        ...(returned ? { returned } : {})
    } as T;
}

/**
 * One whole text of a call, read back from its file. `arg`: of the
 * input, only that argument - the text a Write was given, say. Nothing
 * when there is no such file or argument.
 */
export function readToolText(eventsFile: string, callId: string, part: ToolTextPart, arg?: string): string | undefined {

    let text: string;

    try {

        text = fs.readFileSync(toolTextFile(eventsFile, callId, part), "utf8");

    } catch {

        return undefined;
    }

    if (part === "output" || arg === undefined)
        return text;

    try {

        return wholeArgs(JSON.parse(text)).find(one => one.name === arg)?.value;

    } catch {

        return undefined;
    }
}

/** Removes the whole texts of an events file's calls - the chat was deleted. Never throws. */
export function removeToolTexts(eventsFile: string): void {

    try {

        fs.rmSync(toolTextsFolder(eventsFile), { recursive: true, force: true });

    } catch {

        // Left behind costs only disk space.
    }
}

/** Copies the whole texts of one events file's calls to another's - a chat copied before going back. Never throws. */
export function copyToolTexts(fromEventsFile: string, toEventsFile: string): void {

    try {

        const from = toolTextsFolder(fromEventsFile);

        if (fs.existsSync(from))
            fs.cpSync(from, toolTextsFolder(toEventsFile), { recursive: true });

    } catch {

        // The copy keeps its short texts; only Open will say the whole one is missing.
    }
}
