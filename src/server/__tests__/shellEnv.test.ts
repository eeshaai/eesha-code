// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, describe, expect, it } from "vitest";

import { alwaysPasses, EnvService } from "../../core/env/envService";
import { useProfileDirectory } from "../../core/loader/profilePaths";
import { shellEnv } from "../shellEnv";

/*
 * The environment every shell Eesha Code starts gets: the server's own
 * without the names `env.denied` lists, read from settings.json at each
 * start.
 */

/** A profile folder of its own, with `settings` as its settings.json. */
function profile(settings: string | undefined): void {

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-profile-"));

    if (settings !== undefined)
        fs.writeFileSync(path.join(folder, "settings.json"), settings, "utf8");

    useProfileDirectory(folder);
}

afterEach(() => useProfileDirectory(undefined));

describe("shellEnv", () => {

    it("drops a denied name, in any letter case, and keeps the rest", () => {

        const name = Object.keys(EnvService.machine()).find(one => !alwaysPasses(one))!;

        profile(JSON.stringify({ env: { denied: [name.toLowerCase()] } }));

        const env = shellEnv();

        expect(Object.keys(env).some(one => one.toUpperCase() === name.toUpperCase())).toBe(false);
        expect(Object.keys(env).some(one => one.toUpperCase() === "PATH")).toBe(true);
    });

    it("keeps everything when there is no settings.json", () => {

        profile(undefined);

        expect(shellEnv()).toEqual(EnvService.machine());
    });

    it("throws, saying nothing was started, when settings.json cannot be read", () => {

        profile("{ not json");

        expect(() => shellEnv()).toThrow(/Nothing was started.*not valid JSON/);
    });
});
