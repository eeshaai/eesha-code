// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { afterEach, describe, expect, it, vi } from "vitest";

import { addRecent, loadRecent, noteRecent, RECENT_KEEP, recentKey } from "../../web/recent";

/*
 * Recent: the sessions and specs opened last in this browser, for the
 * footer's clock (src/web/recent.ts).
 */

function storage(saved: Record<string, string> = {}) {

    const kept = new Map(Object.entries(saved));

    vi.stubGlobal("localStorage", {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => { kept.set(key, value); }
    });

    return kept;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("the footer's Recent list", () => {

    it("gives one key per place: a session by its id, a spec by its workspace, folder and name", () => {

        expect(recentKey({ kind: "session", chatId: "a1" })).toBe("session:a1");
        expect(recentKey({ kind: "spec", workspace: "w1", spec: "login" })).toBe("spec:w1||login");
        expect(recentKey({ kind: "spec", workspace: "w1", spec: "login", folder: "c:/api" })).toBe("spec:w1|c:/api|login");
    });

    it("puts the place opened on top, drops its older entry, and keeps no more than RECENT_KEEP", () => {

        let list = addRecent([], { kind: "session", chatId: "a" }, 1);

        list = addRecent(list, { kind: "spec", workspace: "w", spec: "s" }, 2);
        list = addRecent(list, { kind: "session", chatId: "a" }, 3);

        expect(list).toEqual([
            { kind: "session", chatId: "a", at: 3 },
            { kind: "spec", workspace: "w", spec: "s", at: 2 }
        ]);

        for (let at = 0; at < RECENT_KEEP + 5; at++)
            list = addRecent(list, { kind: "session", chatId: `c${at}` }, 10 + at);

        expect(list).toHaveLength(RECENT_KEEP);
        expect(list[0]).toEqual({ kind: "session", chatId: `c${RECENT_KEEP + 4}`, at: 10 + RECENT_KEEP + 4 });
    });

    it("keeps the list in this browser, and drops what it cannot read", () => {

        const kept = storage();

        expect(loadRecent()).toEqual([]);

        noteRecent({ kind: "session", chatId: "a" }, 5);
        noteRecent({ kind: "spec", workspace: "w", spec: "s", folder: "c:/api" }, 6);

        expect(loadRecent()).toEqual([
            { kind: "spec", workspace: "w", spec: "s", folder: "c:/api", at: 6 },
            { kind: "session", chatId: "a", at: 5 }
        ]);

        kept.set("eesha.recent", "not json");
        expect(loadRecent()).toEqual([]);

        kept.set("eesha.recent", JSON.stringify([{ kind: "session", chatId: "a", at: 1 }, { kind: "session", at: 2 }, { kind: "other", at: 3 }, "x"]));
        expect(loadRecent()).toEqual([{ kind: "session", chatId: "a", at: 1 }]);
    });

    it("works when the browser keeps nothing: the list lasts as long as the page", () => {

        vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });

        expect(loadRecent()).toEqual([]);
        expect(noteRecent({ kind: "session", chatId: "a" }, 1)).toEqual([{ kind: "session", chatId: "a", at: 1 }]);
    });
});
