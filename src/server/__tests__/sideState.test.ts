// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { afterEach, describe, expect, it, vi } from "vitest";

import { CHAT_MAX, CHAT_MIN, CHAT_WIDTH, DEFAULT_WIDTHS, DRAWER_HEIGHT, DRAWER_MAX, DRAWER_MIN, editorFits, loadClosedGroups, loadGitTree, loadPanelPlace, loadPanels, loadWidths, NAV_MIN, PAGE_MIN, PAGE_WIDTH, pageWidth, PANEL_ON_LOAD, pickDrawer, pickView, saveClosedGroups, saveGitTree, savePanelPlace, savePanels, saveWidths } from "../../web/sideState";

/** A browser's storage, holding what a test puts in it. */
function storage(saved: Record<string, string> = {}) {

    const kept = new Map(Object.entries(saved));

    vi.stubGlobal("localStorage", {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => { kept.set(key, value); }
    });

    return kept;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("the page's layout", () => {

    it("starts with the panel shown on Sessions and no drawer", () => {

        expect(PANEL_ON_LOAD).toEqual({ open: true, view: "sessions" });
    });

    it("shows one view at a time from its icon or key, and hides the panel when that view is on screen already", () => {

        const git = pickView(PANEL_ON_LOAD, "git");

        expect(git).toEqual({ open: true, view: "git" });
        expect(pickView(git, "files")).toEqual({ open: true, view: "files" });

        // The view on screen: the panel hides, and keeps the view for next time.
        const hidden = pickView(git, "git");

        expect(hidden).toEqual({ open: false, view: "git" });

        // Hidden: any view's icon shows the panel on that view.
        expect(pickView(hidden, "git")).toEqual({ open: true, view: "git" });
        expect(pickView(hidden, "specs")).toEqual({ open: true, view: "specs" });
    });

    it("opens the drawer on the asked tab, switches tab, and closes it on the open tab", () => {

        const jobs = pickDrawer(PANEL_ON_LOAD, "jobs");

        expect(jobs).toEqual({ ...PANEL_ON_LOAD, drawer: "jobs" });
        expect(pickDrawer(jobs, "logs")).toEqual({ ...PANEL_ON_LOAD, drawer: "logs" });
        expect(pickDrawer(jobs, "jobs")).toEqual(PANEL_ON_LOAD);
    });

    it("says whether the editor keeps its 560px with the panel open", () => {

        // 1280 - 48 - 272 - 400 = 560: fits, so a 1280px window keeps the panel.
        expect(editorFits(1280, NAV_MIN, 400)).toBe(true);

        // The panel dragged to 300: 532 is left, so the panel has to close.
        expect(editorFits(1280, 300, 400)).toBe(false);

        // The same window without the panel: 832, fits.
        expect(editorFits(1280, undefined, 400)).toBe(true);
    });

    it("draws the page at least 1280 wide, so a narrower window scrolls sideways", () => {

        expect(pageWidth(1100)).toBe(PAGE_WIDTH);
        expect(pageWidth(1280)).toBe(1280);
        expect(pageWidth(1920)).toBe(1920);
        expect(PAGE_MIN).toBe(1024);
    });

    it("starts on the default widths when nothing was saved", () => {

        storage();

        expect(loadWidths()).toEqual({ chat: CHAT_WIDTH, drawer: DRAWER_HEIGHT });
    });

    it("keeps the dragged widths and the drawer's height, held inside their limits", () => {

        const kept = storage();

        saveWidths({ chat: 450, drawer: 300 });

        expect(loadWidths()).toEqual({ chat: 450, drawer: 300 });

        kept.set("eesha.widths", JSON.stringify({ chat: 9000, drawer: 9000, panel: 10 }));
        expect(loadWidths()).toEqual({ chat: CHAT_MAX, drawer: DRAWER_MAX });

        kept.set("eesha.widths", JSON.stringify({ chat: 10, drawer: 10 }));
        expect(loadWidths()).toEqual({ chat: CHAT_MIN, drawer: DRAWER_MIN });

        // Kept before the drawer existed: its height is the default.
        kept.set("eesha.widths", JSON.stringify({ chat: 450 }));
        expect(loadWidths()).toEqual({ chat: 450, drawer: DRAWER_HEIGHT });
    });

    it("is the default when the browser keeps nothing", () => {

        vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });

        expect(loadWidths()).toEqual(DEFAULT_WIDTHS);
        expect(() => saveWidths(DEFAULT_WIDTHS)).not.toThrow();
    });

    it("keeps each session's layout in this browser tab, apart from other sessions", () => {

        const kept = new Map<string, string>();

        vi.stubGlobal("sessionStorage", {
            getItem: (key: string) => kept.get(key) ?? null,
            setItem: (key: string, value: string) => { kept.set(key, value); }
        });

        expect(loadPanels("a")).toBeUndefined();

        savePanels("a", { open: true, view: "git", drawer: "jobs" });
        savePanels("b", { open: false, view: "files" });

        expect(loadPanels("a")).toEqual({ open: true, view: "git", drawer: "jobs" });
        expect(loadPanels("b")).toEqual({ open: false, view: "files" });

        // No session (the start page): nothing kept, nothing read.
        savePanels(undefined, PANEL_ON_LOAD);
        expect(kept.size).toBe(2);
        expect(loadPanels(undefined)).toBeUndefined();

        // What cannot be read is dropped; a name not known any more falls back to the first load's.
        kept.set("eesha.panels.c", "not json");
        kept.set("eesha.panels.d", JSON.stringify({ module: "ai", panel: "git" }));
        kept.set("eesha.panels.e", JSON.stringify({ open: true, view: "nope", drawer: "nope" }));

        expect(loadPanels("c")).toBeUndefined();
        expect(loadPanels("d")).toBeUndefined();
        expect(loadPanels("e")).toEqual({ open: true, view: "sessions" });

        // The drawer's old Changes tab is the AI changes view now, shown.
        kept.set("eesha.panels.f", JSON.stringify({ open: false, view: "git", drawer: "changes" }));
        expect(loadPanels("f")).toEqual({ open: true, view: "changes" });

        vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });

        expect(loadPanels("a")).toBeUndefined();
        expect(() => savePanels("a", PANEL_ON_LOAD)).not.toThrow();
    });

    it("reads what the old layout kept: its top open section becomes a view, and Changes the AI changes view", () => {

        const kept = new Map<string, string>();

        vi.stubGlobal("sessionStorage", {
            getItem: (key: string) => kept.get(key) ?? null,
            setItem: (key: string, value: string) => { kept.set(key, value); }
        });

        kept.set("eesha.panels.git", JSON.stringify({ open: true, folds: ["git"] }));
        kept.set("eesha.panels.changes", JSON.stringify({ open: true, folds: ["changes"] }));
        kept.set("eesha.panels.session", JSON.stringify({ open: false, folds: ["session"] }));
        kept.set("eesha.panels.none", JSON.stringify({ open: true, folds: [] }));
        kept.set("eesha.panels.many", JSON.stringify({ open: true, folds: ["specs", "git", "sessions"] }));

        expect(loadPanels("git")).toEqual({ open: true, view: "git" });
        expect(loadPanels("changes")).toEqual({ open: true, view: "changes" });
        expect(loadPanels("session")).toEqual({ open: false, view: "sessions" });
        expect(loadPanels("none")).toEqual({ open: true, view: "sessions" });
        expect(loadPanels("many")).toEqual({ open: true, view: "sessions" });
    });

    it("keeps the workspace the Sessions section showed last; nothing when the browser keeps nothing", () => {

        storage();

        expect(loadPanelPlace()).toBeUndefined();

        savePanelPlace("c:/work/api");
        expect(loadPanelPlace()).toBe("c:/work/api");

        // "No workspace" is a place too.
        savePanelPlace("");
        expect(loadPanelPlace()).toBe("");

        vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });

        expect(loadPanelPlace()).toBeUndefined();
        expect(() => savePanelPlace("x")).not.toThrow();
    });

    it("keeps the Git section's tree or list choice; the list when nothing was saved or the browser keeps nothing", () => {

        storage();

        expect(loadGitTree()).toBe(false);

        saveGitTree(true);
        expect(loadGitTree()).toBe(true);

        saveGitTree(false);
        expect(loadGitTree()).toBe(false);

        vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });

        expect(loadGitTree()).toBe(false);
        expect(() => saveGitTree(true)).not.toThrow();
    });

    it("keeps which of the Needs you, Waiting and Chats groups are closed; every group open when nothing was saved or the browser keeps nothing", () => {

        const kept = storage();

        expect(loadClosedGroups()).toEqual([]);

        // Read back in the order the section lists them.
        saveClosedGroups(["chats", "needs-you", "waiting"]);
        expect(loadClosedGroups()).toEqual(["needs-you", "waiting", "chats"]);

        saveClosedGroups([]);
        expect(loadClosedGroups()).toEqual([]);

        // What cannot be read is dropped; a group that is not known any more is left out.
        kept.set("eesha.closedSessionGroups", "not json");
        expect(loadClosedGroups()).toEqual([]);

        // "specs": the Sessions view had a Specs group before.
        kept.set("eesha.closedSessionGroups", JSON.stringify(["pinned", "specs", "chats"]));
        expect(loadClosedGroups()).toEqual(["chats"]);

        vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });

        expect(loadClosedGroups()).toEqual([]);
        expect(() => saveClosedGroups(["chats"])).not.toThrow();
    });
});
