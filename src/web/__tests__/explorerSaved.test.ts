import { describe, expect, it } from "vitest";

import { NO_TABS, openTab, tabId } from "../editorTabs";
import { foldersInOrder, savedOf, tabsOf, withFileTabs } from "../explorerSaved";
import { WORKING_MARK } from "../explorerTree";

/*
 * File explorer's tabs and open folders: what is kept, and the tabs
 * brought back from it.
 */

const file = (path: string) => ({ title: path.split("/").pop()!, tip: path, what: { kind: "file" as const, path } });

describe("what File explorer keeps", () => {

    it("keeps the file tabs in order with the preview one marked, the one in front, and only the open folders", () => {

        let tabs = openTab(NO_TABS, file("D:/a.ts"), true);
        tabs = openTab(tabs, file("D:/b.ts"), false);

        expect(savedOf(tabs, { "D:/": true, "D:/old": false })).toEqual({
            tabs: [{ path: "D:/a.ts" }, { path: "D:/b.ts", preview: true }],
            active: "D:/b.ts",
            folders: ["D:/"]
        });
    });

    it("brings the tabs back as they were, the one in front too", () => {

        const back = tabsOf({ tabs: [{ path: "D:/a.ts" }, { path: "D:/b.ts", preview: true }], active: "D:/a.ts", folders: [] });

        expect(back.tabs.map(tab => [tab.title, tab.preview])).toEqual([["a.ts", false], ["b.ts", true]]);
        expect(back.active).toBe(tabId({ kind: "file", path: "D:/a.ts" }));
        expect(tabsOf({ tabs: [], folders: [] })).toEqual({ tabs: [] });
    });

    it("swaps only the file tabs when a page moves to another session, and keeps a spec tab in front", () => {

        let current = openTab(NO_TABS, file("D:/old.ts"), true);
        current = openTab(current, { title: "Spec", tip: "spec", what: { kind: "spec", workspace: "w", spec: "s" } }, true);

        const kept = tabsOf({ tabs: [{ path: "D:/new.ts" }], active: "D:/new.ts", folders: [] });
        const moved = withFileTabs(current, kept);

        expect(moved.tabs.map(tab => tab.title)).toEqual(["Spec", "new.ts"]);
        expect(moved.active).toBe(current.active);

        const noSpecFront = withFileTabs(openTab(NO_TABS, file("D:/old.ts"), true), kept);

        expect(noSpecFront.active).toBe(tabId({ kind: "file", path: "D:/new.ts" }));
        expect(withFileTabs(openTab(NO_TABS, file("D:/old.ts"), true), NO_TABS)).toEqual({ tabs: [] });
    });

    it("opens the folders above first, whatever the order they were kept in, marked ones too", () => {

        expect(foldersInOrder(["D:/Work/eesha", WORKING_MARK + "D:/Work", "D:/", "D:/Work"]))
            .toEqual(["D:/", WORKING_MARK + "D:/Work", "D:/Work", "D:/Work/eesha"]);
    });
});
