import * as path from "path";
import { WORKFLOWS_DIR } from "../../loader/constants";
import { PluginArgSchema } from "../Plugin";
import type { TaskExecutionContext } from "../PluginHost";

/*
 * The log's view of a call: where each arg came from, the anchors, and values cut to one line.
 */

/**
 * The args block: one line per arg the plugin will receive, led by a tag
 * naming its source - `task` (the caller's own `args:`; SDD merges
 * settings into the args it passes, so those arrive as the caller's),
 * `settings(ws)` / `settings(up)` (a settings.json default, workspace or
 * user profile), or `manifest` (the plugin's own default). Columns are
 * padded to line up.
 *
 * Long values are cut in the column so they do not bury the next arg.
 * What was cut is written out in full underneath, one block per clipped
 * arg.
 */
export function describeArgSources(
    args: Record<string, unknown>,
    origins: Record<string, string> | undefined,
    scopes: Record<string, "workspace" | "profile"> | undefined,
    schema: PluginArgSchema | undefined
): string | undefined {

    // An arg declared `logged: false` is left out. An arg the schema says
    // nothing about (a `passthrough:` plugin's extras) is logged.
    const names = Object.keys(args).filter(name => schema?.[name]?.logged !== false);

    if (!names.length)
        return undefined;

    const tagFor = (name: string): string => {

        const origin = origins?.[name];

        if (origin === "plugin manifest default")
            return "manifest";

        if (origin?.startsWith("settings.json default"))
            return `settings(${scopes?.[name] === "profile" ? "up" : "ws"})`;

        return "task";
    };

    const tags = names.map(tagFor);
    const tagWidth = Math.max(...tags.map(tag => tag.length));
    const nameWidth = Math.max(...names.map(name => name.length));

    const lines = names.map((name, index) =>
        `  [${tags[index].padEnd(tagWidth)}] ${name.padEnd(nameWidth)} = ${briefValue(args[name])}`);

    // Only the args the column could not hold. Asked through `clipped`
    // rather than measured here: whitespace is collapsed before the
    // clip, so the value's own length is not what decides.
    const full = names
        .filter(name => clipped(args[name]))
        .map(name => `  ${name}:\n${indent(fullValue(args[name]))}`);

    return `Args:\n${lines.join("\n")}`
        + (full.length ? `\n\n${full.join("\n\n")}` : "");
}

/** Every line of a value pushed in, so a long one reads as one block rather than as loose output. */
export function indent(value: string): string {

    return value.split("\n").map(line => `    ${line}`).join("\n");
}

/** A value as text, whole - a string as itself, anything else as JSON. */
export function fullValue(value: unknown): string {

    if (typeof value === "string")
        return value;

    try {

        return JSON.stringify(value, undefined, 2) ?? String(value);

    } catch {

        return String(value);
    }
}

/** The four anchors, as one block. `workspaceConfig` is derived: it is always the workspace's `.eesha`. */
export function describeAnchors(context: TaskExecutionContext): string {

    return describeValues("Anchors", {
        workspaceFolder: context.workspace,
        workspaceConfig: path.join(context.workspace, WORKFLOWS_DIR),
        cwd: context.cwd,
        home: context.home
    }) ?? "Anchors: none";
}

/**
 * A named block of values, one per line, names padded so the column
 * lines up. Returns nothing for an empty map, so no heading over no rows.
 */
export function describeValues(title: string, values: Record<string, unknown>): string | undefined {

    const names = Object.keys(values);

    if (!names.length)
        return undefined;

    const width = Math.max(...names.map(name => name.length));

    const lines = names.map(name => `  ${name.padEnd(width)} = ${briefValue(values[name])}`);

    return `${title}:\n${lines.join("\n")}`;
}

/** How much of a value the provenance column holds before the rest goes underneath. */
export const VALUE_LINE = 120;

/** Whether the column had to cut this value. */
export function clipped(value: unknown): boolean {

    return oneLine(value).length > VALUE_LINE;
}

/** A value as one log-safe line, however long that is. */
export function oneLine(value: unknown): string {

    let text: string;

    try {

        text = JSON.stringify(value) ?? String(value);

    } catch {

        text = String(value);
    }

    return text.replace(/\s+/g, " ");
}

/** A value as one short log-safe line - never the whole document. */
export function briefValue(value: unknown): string {

    const line = oneLine(value);

    return clipped(value) ? `${line.slice(0, VALUE_LINE)}...` : line;
}
