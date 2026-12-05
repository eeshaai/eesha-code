/**
 * A tool call in the chat, drawn by its kind: its icon, what a run of
 * calls did in a few words, and what an opened call shows.
 *
 * The kind is the verb the engine puts at the start of a call's title
 * ("Reading app.js", "Executing 'npm test'" - see `toolLabel`). A title
 * with no known verb, such as an MCP tool's own name or a Kiro title we
 * cannot read, gets the plain look: the wrench, and its arguments.
 */

import { labelVerb } from "../../core/agent/providers/describe";
import type { ToolTextAsk } from "../../server/protocol";
import type { IconName } from "../ui";
import { argPairs } from "./toolKinds/ToolBody";
import { cut } from "./toolKinds/shared";

export { argPairs, ToolBody } from "./toolKinds/ToolBody";
export { type WatchedCommandProps, WatchedCommand } from "./toolKinds/WatchedCommand";
export { type ToolBodyProps, NO_LIVE_OUTPUT_NOTE } from "./toolKinds/shared";

/** The icon at the start of a call's row. */
export function toolIcon(name: string): IconName {

    if (name.startsWith("Searching web "))
        return "globe";

    switch (labelVerb(name)) {
        case "Reading": return "file";
        case "Writing": return "file-new";
        case "Editing": return "edit";
        case "Listing": return "folder-open";
        case "Searching": return "search";
        case "Executing": return "terminal";
        case "Fetching": return "globe";
        case "Running": return "tree";
        default: return "wrench";
    }
}

/**
 * What a run of calls did, in a few words: "read 2 files, ran 1
 * command". Each kind once, in the order it first came.
 *
 * Empty when every call is of no known kind: "8 other calls" next to the
 * group's own "Used 8 tools" says the same count twice.
 */
export function toolSummary(names: readonly string[]): string {

    const counts = new Map<string, number>();

    for (const name of names) {

        const verb = labelVerb(name) ?? "";

        counts.set(verb, (counts.get(verb) ?? 0) + 1);
    }

    if (counts.size === 1 && counts.has(""))
        return "";

    return [...counts].map(([verb, count]) => summaryPart(verb, count)).join(", ");
}

function summaryPart(verb: string, count: number): string {

    const of = (one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

    switch (verb) {
        case "Reading": return `read ${of("file", "files")}`;
        case "Writing": return `wrote ${of("file", "files")}`;
        case "Editing": return `edited ${of("file", "files")}`;
        case "Listing": return `listed ${of("folder", "folders")}`;
        case "Searching": return of("search", "searches");
        case "Executing": return `ran ${of("command", "commands")}`;
        case "Fetching": return `fetched ${of("page", "pages")}`;
        case "Running": return `started ${of("task", "tasks")}`;
        default: return of("other call", "other calls");
    }
}

/**
 * A titled call's row, split in two: the verb in plain bold ("Read",
 * "Run"), then what it acted on in code font ("app.js", "npm test"), with
 * the quotes the engine put round it taken off. Undefined for a call that
 * has no title we know - a bare tool name keeps its own look.
 */
export function toolHeading(name: string): { verb: string; target: string } | undefined {

    for (const [prefix, verb] of HEADINGS) {

        if (!name.startsWith(prefix))
            continue;

        const rest = name.slice(prefix.length);
        const target = /^'(.*)'$/s.exec(rest)?.[1] ?? rest;

        return target ? { verb, target } : undefined;
    }

    return undefined;
}

/**
 * A failed call's reason as one line under a closed group of calls: the
 * call as its row names it, then why ("Read app.js: no such file"), so
 * the line says which call it is about without opening the group.
 */
export function failureLine(name: string, reason: string): string {

    const heading = toolHeading(name);

    return `${heading ? `${heading.verb} ${heading.target}` : name}: ${reason}`;
}

/** Each title's opening words and the verb the row shows for them. "Searching web" comes before "Searching". */
const HEADINGS: ReadonlyArray<[string, string]> = [
    ["Searching web ", "Search web"],
    ["Running task ", "Task"],
    ["Reading ", "Read"],
    ["Writing ", "Write"],
    ["Editing ", "Edit"],
    ["Listing ", "List"],
    ["Searching ", "Search"],
    ["Executing ", "Run"],
    ["Fetching ", "Fetch"]
];

/** The argument names a file's path comes under, in the order `toolPath` tries them. */
const PATH_KEYS = ["file_path", "path", "filePath", "file", "target", "notebook_path"];

/**
 * The file a read opened, when the row can open it too: a full path that
 * the log did not cut short. A path relative to some folder is left
 * alone - a file is opened by its full path.
 */
export function readFile(name: string, detail: string | undefined): string | undefined {

    if (labelVerb(name) !== "Reading")
        return undefined;

    const pairs = argPairs(detail);
    const path = PATH_KEYS.map(key => pairs?.find(([one]) => one === key)?.[1]).find(Boolean);

    return path && !cut(path) && /^(?:[A-Za-z]:[\\/]|[\\/])/.test(path) ? path : undefined;
}

/**
 * Which lines a read asked for, as "lines 1-200" or "from line 40".
 * Claude sends `offset` (the first line) and `limit` (how many); Copilot
 * sends `view_range` as [first, last], where a last of -1 is the end of
 * the file. Undefined when the read took the whole file.
 */
export function readRange(name: string, detail: string | undefined): string | undefined {

    if (labelVerb(name) !== "Reading")
        return undefined;

    const pairs = argPairs(detail);
    const value = (key: string): string | undefined => pairs?.find(([one]) => one === key)?.[1];

    const range = /^\[(\d+),\s*(-?\d+)\]$/.exec(value("view_range") ?? "");

    if (range) {

        const [from, to] = [Number(range[1]), Number(range[2])];

        return to < 0 ? `from line ${from}` : `lines ${from}-${to}`;
    }

    const offset = Number(value("offset") ?? NaN);
    const limit = Number(value("limit") ?? NaN);

    if (Number.isInteger(limit) && limit > 0) {

        const from = Number.isInteger(offset) && offset > 0 ? offset : 1;

        return `lines ${from}-${from + limit - 1}`;
    }

    return Number.isInteger(offset) && offset > 0 ? `from line ${offset}` : undefined;
}

export type { ToolTextAsk };
