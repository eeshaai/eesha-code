// eslint-disable-next-line import/no-unassigned-import
import "./homeGuard";

import { spawnSync } from "child_process";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { isSqliteWarning } from "../hideSqliteWarning";

describe("hideSqliteWarning", () => {

    it("knows Node's SQLite warning, in each way Node can send it", () => {

        expect(isSqliteWarning("SQLite is an experimental feature and might change at any time", "ExperimentalWarning")).toBe(true);
        expect(isSqliteWarning("SQLite is an experimental feature and might change at any time", { type: "ExperimentalWarning" })).toBe(true);

        const error = new Error("SQLite is an experimental feature and might change at any time");
        error.name = "ExperimentalWarning";

        expect(isSqliteWarning(error)).toBe(true);
    });

    it("leaves every other warning alone", () => {

        expect(isSqliteWarning("VM Modules is an experimental feature", "ExperimentalWarning")).toBe(false);
        expect(isSqliteWarning("SQLite is an experimental feature", "DeprecationWarning")).toBe(false);
        expect(isSqliteWarning("Something else")).toBe(false);
    });

    it("stops Node printing the warning when SQLite is loaded, and still prints others", () => {

        // A real Node process, so the test sees what a person sees in the terminal.
        const guard = path.join(__dirname, "..", "hideSqliteWarning.ts");

        const script = [
            "require(process.argv[1]);",
            "require('node:sqlite');",
            "process.emitWarning('still shown', 'ExperimentalWarning');"
        ].join("\n");

        const result = spawnSync(process.execPath, ["--experimental-strip-types", "-e", script, guard], { encoding: "utf8" });

        expect(result.stderr).not.toMatch(/SQLite/);
        expect(result.stderr).toMatch(/still shown/);
    });
});
