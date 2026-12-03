// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import type { SettingsView } from "../protocol";
import { runtimeName } from "../../shared/runtimeNames";
import type { SettingsSection } from "../../web/pageRoute";
import { findSettings, settingRows } from "../../web/settingsSearch";

/** Only what the search reads; the rest of the view does not matter here. */
const view = {
    runtimes: [
        { id: "claude", program: "claude-agent-acp", found: "C:/bin/claude.exe", install: "", shown: true, own: false },
        { id: "gemini", program: "gemini", install: "npm i gemini", shown: false, own: false }
    ],
    runtimeTools: {},
    defaultRuntime: "claude",
    hooks: [{ on: "beforeTool", run: "node no-push.js", timeout: 30 }],
    machines: [{ name: "qmdev", command: "ssh" }],
    env: [{ name: "GITHUB_TOKEN", allowed: false }, { name: "NODE_OPTIONS", allowed: true }]
} as unknown as SettingsView;

const ORDER: SettingsSection[] = ["general", "connectors", "memory", "runtimes", "hooks", "machines", "environment", "storage"];
const LABEL = (section: SettingsSection): string => section[0]!.toUpperCase() + section.slice(1);

const keys = (typed: string, order: SettingsSection[] = ORDER, phase2 = true): string[] =>
    findSettings(settingRows(view, phase2), typed, order, LABEL).map(one => one.key);

describe("the settings search", () => {

    it("finds nothing while nothing is typed", () => {

        expect(keys("")).toEqual([]);
        expect(keys("   ")).toEqual([]);
    });

    it("lists one row per runtime, a tools box only where the program is found, and the hooks and machines only with phase2", () => {

        const all = settingRows(view, true).map(one => one.key);

        expect(all).toEqual(expect.arrayContaining(["runtime:claude", "tools:claude", "runtime:gemini", "runtime:add", "hook:0", "hooks:add", "machine:qmdev", "machines:add", "env:GITHUB_TOKEN"]));
        expect(all).not.toContain("tools:gemini");

        const off = settingRows(view, false).map(one => one.key);

        expect(off).not.toContain("hook:0");
        expect(off).not.toContain("machines:add");
    });

    it("puts the names that start with the text first, then the names that have it, then the ones found by other words", () => {

        const found = findSettings(settingRows(view, true), "port", ORDER, LABEL);

        expect(found[0]).toMatchObject({ key: "port", match: [0, 4] });
        expect(found.filter(one => one.section === "general").map(one => one.key)).toEqual(["port"]);
    });

    it("says which word matched when the name did not", () => {

        const theme = findSettings(settingRows(view, true), "dark", ORDER, LABEL).find(one => one.key === "theme");

        expect(theme?.match).toBeUndefined();
        expect(theme?.note).toBe('Look · matches "dark"');
    });

    it("needs every word typed, in any letter case", () => {

        expect(keys("GITHUB token")).toEqual(["env:GITHUB_TOKEN"]);
        expect(keys("github zzz")).toEqual([]);
    });

    it("keeps the menu's order of sections, and leaves out the sections the menu does not show", () => {

        const found = keys("add");
        const sections = findSettings(settingRows(view, true), "add", ORDER, LABEL).map(one => one.section);

        expect(sections).toEqual([...sections].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)));
        expect(found).toContain("runtime:add");
        expect(keys("add", ORDER.filter(one => one !== "runtimes"))).not.toContain("runtime:add");
    });

    it("names a runtime as the picker does, and says when it is the default", () => {

        const claude = findSettings(settingRows(view, true), runtimeName("claude"), ORDER, LABEL).find(one => one.key === "runtime:claude");

        expect(claude?.note).toBe("Default runtime");
    });
});
