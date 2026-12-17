import { beforeEach, describe, expect, it, vi } from "vitest";

import { dropSavedOfGoneChats, KEEP_UNLISTED_MS, readDraft, readSeen, writeDraft, writeSeen } from "../chatSaved";

/** The browser's localStorage, as much of it as is used. */
function storage(): Storage {

    const kept = new Map<string, string>();

    return {
        get length() { return kept.size; },
        key: index => [...kept.keys()][index] ?? null,
        getItem: key => kept.get(key) ?? null,
        setItem: (key, value) => void kept.set(key, value),
        removeItem: key => void kept.delete(key),
        clear: () => kept.clear()
    };
}

describe("what the browser remembers of a chat", () => {

    beforeEach(() => vi.stubGlobal("localStorage", storage()));

    it("keeps each chat's unsent text and last visit apart", () => {

        writeDraft("a", "half a message");
        writeSeen("a", 500);
        writeDraft("b", "another");

        expect(readDraft("a")).toBe("half a message");
        expect(readSeen("a")).toBe(500);
        expect(readDraft("b")).toBe("another");
        expect(readSeen("b")).toBeUndefined();

        // Sent: the box is empty, the visit stays.
        writeDraft("a", "");

        expect(readDraft("a")).toBe("");
        expect(readSeen("a")).toBe(500);
    });

    it("forgets a deleted chat at once, and one the list never had after a month", () => {

        writeDraft("deleted", "x");
        writeDraft("new", "not in the list yet");

        dropSavedOfGoneChats(["deleted"]);
        dropSavedOfGoneChats([]);

        expect(readDraft("deleted")).toBe("");
        expect(readDraft("new")).toBe("not in the list yet");

        dropSavedOfGoneChats([], Date.now() + KEEP_UNLISTED_MS + 1000);

        expect(readDraft("new")).toBe("");
    });

    it("works in a browser that blocks storage", () => {

        vi.stubGlobal("localStorage", undefined);

        expect(() => writeDraft("a", "text")).not.toThrow();
        expect(readDraft("a")).toBe("");
        expect(() => dropSavedOfGoneChats([])).not.toThrow();
    });
});
