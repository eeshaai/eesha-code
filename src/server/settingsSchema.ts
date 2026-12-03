import * as fs from "fs";
import * as path from "path";

import { logger, messageOf } from "../core/logging/logger";
import { readJson as readSettingsJson, SCHEMA_KEY } from "../core/settings/engineSettings";
import { eeshaPath, writeAtomic } from "./paths";

/*
 * Help as you type in ~/.eesha/settings.json, in VS Code and Kiro. At
 * every start the server copies this version's settings schema beside
 * the file, as settings.schema.json, and the file gets the line
 * "$schema": "./settings.schema.json" when it has no "$schema" line.
 * The editor reads that line and checks the file against the schema of
 * the version you run, with no internet.
 *
 * A file with a "$schema" line of its own keeps it. The team's
 * .eesha/settings.json in a repository is never touched.
 */

/** The copy's name, beside settings.json. */
export const SCHEMA_FILE = "settings.schema.json";

/** What the `$schema` line says: the copy, by a path the editor reads from the file's own folder. */
export const SCHEMA_LINK = `./${SCHEMA_FILE}`;

/** Copies the schema in `resources` beside settings.json, then adds the `$schema` line when the file has none. Never throws: a failure is logged. */
export function linkSettingsSchema(resources: string): void {

    try {

        const shipped = fs.readFileSync(path.join(resources, "schemas", SCHEMA_FILE), "utf8");
        const copy = eeshaPath(SCHEMA_FILE);

        if (textOf(copy) !== shipped)
            writeAtomic(copy, shipped);

        const file = eeshaPath("settings.json");
        const text = textOf(file);
        const linked = text === undefined ? undefined : withSchemaLine(text);

        if (linked !== undefined) {

            writeAtomic(file, linked);
            logger.info(`Eesha Code: added "${SCHEMA_KEY}": "${SCHEMA_LINK}" to ${file}, so VS Code and Kiro check the file as you type.`);
        }

    } catch (error) {

        logger.warning(`Eesha Code: could not set up the settings schema beside settings.json. ${messageOf(error)}`);
    }
}

/**
 * The settings file's text with the `$schema` line added as its first
 * key, the rest kept as written. Nothing when it needs no line: it has
 * one, it is empty, or it is not a JSON object (the engine says what is
 * wrong with it when it reads it).
 */
export function withSchemaLine(text: string): string | undefined {

    let json: Record<string, unknown> | undefined;

    try {

        json = readSettingsJson(text, "settings.json");

    } catch {

        return undefined;
    }

    if (!json || Object.prototype.hasOwnProperty.call(json, SCHEMA_KEY))
        return undefined;

    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const indent = /\{[ \t]*\r?\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
    const line = `${JSON.stringify(SCHEMA_KEY)}: ${JSON.stringify(SCHEMA_LINK)}`;

    if (!Object.keys(json).length)
        return `{${eol}${indent}${line}${eol}}${eol}`;

    const open = text.indexOf("{");
    const linked = `${text.slice(0, open + 1)}${eol}${indent}${line},${text.slice(open + 1).replace(/^[ \t]*\r?\n/, eol)}`;

    // Checked, not trusted: a file this cannot add to safely is left as it is.
    try {

        JSON.parse(linked);

    } catch {

        return undefined;
    }

    return linked;
}

/** A file's text, or nothing when it cannot be read. */
function textOf(file: string): string | undefined {

    try {

        return fs.readFileSync(file, "utf8");

    } catch {

        return undefined;
    }
}
