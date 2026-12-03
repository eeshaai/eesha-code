// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { beforeEach, describe, expect, it } from "vitest";

import { parseEngineSettings } from "../../core/settings/engineSettings";
import { eeshaPath } from "../paths";
import { linkSettingsSchema, SCHEMA_FILE, withSchemaLine } from "../settingsSchema";

/*
 * Help as you type in ~/.eesha/settings.json: the schema copied beside
 * it at start, and the "$schema" line that names the copy.
 */

const LINE = "\"$schema\": \"./settings.schema.json\"";

describe("the $schema line added to settings.json", () => {

    it("goes in as the first key, and the rest stays as written", () => {

        const text = "{\n  \"ai\": {\n    \"providers\": [\"claude\"]\n  }\n}\n";

        expect(withSchemaLine(text)).toBe(`{\n  ${LINE},\n  "ai": {\n    "providers": ["claude"]\n  }\n}\n`);
    });

    it("keeps Windows line ends and the file's own indent", () => {

        expect(withSchemaLine("{\r\n\t\"eesha\": {}\r\n}\r\n")).toBe(`{\r\n\t${LINE},\r\n\t"eesha": {}\r\n}\r\n`);
    });

    it("fills an empty object, and still reads as JSON in a file on one line", () => {

        expect(withSchemaLine("{}")).toBe(`{\n  ${LINE}\n}\n`);
        expect(JSON.parse(withSchemaLine("{\"eesha\":{\"port\":7421}}")!)).toEqual({ $schema: "./settings.schema.json", eesha: { port: 7421 } });
    });

    it("is not added to a file with a $schema line of its own, an empty file, or a file that is not a JSON object", () => {

        expect(withSchemaLine("{ \"$schema\": \"https://example.com/mine.json\" }")).toBeUndefined();
        expect(withSchemaLine("  \n")).toBeUndefined();
        expect(withSchemaLine("{ not json")).toBeUndefined();
        expect(withSchemaLine("[1]")).toBeUndefined();
    });

    it("leaves a file the engine reads as before", () => {

        const linked = withSchemaLine("{\n  \"features\": { \"steering\": true }\n}\n")!;

        expect(parseEngineSettings(linked, "settings.json").features).toEqual({ steering: true });
    });
});

describe("the schema copied at start", () => {

    const settings = (): string => eeshaPath("settings.json");
    const copy = (): string => eeshaPath(SCHEMA_FILE);

    let resources: string;

    beforeEach(() => {

        resources = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-resources-"));
        fs.mkdirSync(path.join(resources, "schemas"));
        fs.writeFileSync(path.join(resources, "schemas", SCHEMA_FILE), "{ \"title\": \"v2\" }");

        fs.rmSync(settings(), { force: true });
        fs.rmSync(copy(), { force: true });
    });

    it("copies this version's schema beside settings.json, and names it in the file", () => {

        fs.mkdirSync(path.dirname(settings()), { recursive: true });
        fs.writeFileSync(settings(), "{\n  \"eesha\": { \"port\": 7421 }\n}\n");

        linkSettingsSchema(resources);

        expect(fs.readFileSync(copy(), "utf8")).toBe("{ \"title\": \"v2\" }");
        expect(fs.readFileSync(settings(), "utf8")).toBe(`{\n  ${LINE},\n  "eesha": { "port": 7421 }\n}\n`);
    });

    it("replaces a copy left by another version, and adds the line only once", () => {

        fs.mkdirSync(path.dirname(settings()), { recursive: true });
        fs.writeFileSync(copy(), "{ \"title\": \"v1\" }");
        fs.writeFileSync(settings(), "{}");

        linkSettingsSchema(resources);
        linkSettingsSchema(resources);

        expect(fs.readFileSync(copy(), "utf8")).toBe("{ \"title\": \"v2\" }");
        expect(fs.readFileSync(settings(), "utf8")).toBe(`{\n  ${LINE}\n}\n`);
    });

    it("makes no settings.json when there is none", () => {

        linkSettingsSchema(resources);

        expect(fs.existsSync(copy())).toBe(true);
        expect(fs.existsSync(settings())).toBe(false);
    });

    it("does not stop the start, nor touch settings.json, when this version has no schema", () => {

        fs.mkdirSync(path.dirname(settings()), { recursive: true });
        fs.writeFileSync(settings(), "{}");

        expect(() => linkSettingsSchema(path.join(resources, "missing"))).not.toThrow();
        expect(fs.readFileSync(settings(), "utf8")).toBe("{}");
    });
});
