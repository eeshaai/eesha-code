import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { relayFlagOffText, relayFlagOn } from "../relayFlag";

/** A profile folder with this settings.json in it, or none. */
function profile(settings?: unknown): string {

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "relay-flag-"));

    if (settings !== undefined)
        fs.writeFileSync(path.join(folder, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings));

    return folder;
}

describe("the phoneRelay feature flag", () => {

    it("is off with no settings.json", async () => {

        expect(await relayFlagOn(profile())).toBe(false);
    });

    it("is off when settings.json does not name it", async () => {

        expect(await relayFlagOn(profile({ features: { steering: true } }))).toBe(false);
    });

    it("is on when settings.json turns it on", async () => {

        expect(await relayFlagOn(profile({ features: { phoneRelay: true } }))).toBe(true);
    });

    it("stays off when settings.json cannot be read", async () => {

        expect(await relayFlagOn(profile("{ not json"))).toBe(false);
    });

    it("says how to turn it on", () => {

        expect(relayFlagOffText()).toContain(`"features": { "phoneRelay": true }`);
    });
});
