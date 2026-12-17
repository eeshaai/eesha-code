import { describe, expect, it } from "vitest";

import type { LogLine } from "../../core/models/run";
import { findRows, turnsToReach } from "../chatView/find";
import { hasNew, newRowAt } from "../chatView/newSince";
import { firstDrawn, type Turn } from "../chatView/turns";

const row = (shape: "user" | "ai" | "thought", at: number, text: string, agent?: string): Turn =>
    ({ id: `${at}-0`, shape, text, at, ...(agent ? { agent } : {}) });

const line = (kind: string, at: number): LogLine => ({ ownerId: "chat", text: "x", stream: "stdout", at, kind });

describe("Find in this chat", () => {

    const rows = [
        row("user", 1, "Where is the Token read?"),
        row("thought", 2, "the token"),
        row("ai", 3, "In **the token** file, see [auth](src/auth.ts)."),
        row("ai", 4, "token", "helper"),
        row("user", 5, "thanks")
    ];

    it("finds your messages and the agent's answers, newest first, in any letter case", () => {

        expect(findRows(rows, "TOKEN")).toEqual([2, 0]);
        expect(findRows(rows, "  ")).toEqual([]);
        expect(findRows(rows, "nothing like it")).toEqual([]);
    });

    it("reads a message as the page shows it, without the Markdown marks", () => {

        expect(findRows(rows, "in the token file")).toEqual([2]);
        expect(findRows(rows, "src/auth.ts")).toEqual([]);
    });

    it("draws enough turns to reach any row", () => {

        const long = Array.from({ length: 40 }, (_, index) => [row("user", index * 2 + 1, "q"), row("ai", index * 2 + 2, "a")]).flat();

        for (const at of [0, 1, 24, 25, 79])
            expect(firstDrawn(long, turnsToReach(long, at))).toBeLessThanOrEqual(at);
    });
});

describe("New since you left", () => {

    it("counts what the agent did, not your message or a notice", () => {

        expect(hasNew([line("message", 10)], 5)).toBe(true);
        expect(hasNew([line("message", 5)], 5)).toBe(false);
        expect(hasNew([line("prompt", 10), line("notice", 11)], 5)).toBe(false);
    });

    it("goes above the agent's first row after that time", () => {

        const rows = [row("user", 1, "a"), row("ai", 2, "b"), row("user", 6, "c"), row("ai", 7, "d"), row("ai", 8, "e")];

        expect(newRowAt(rows, 5)).toBe(3);
        expect(newRowAt(rows, 9)).toBeUndefined();
        expect(newRowAt(rows, undefined)).toBeUndefined();
    });
});
