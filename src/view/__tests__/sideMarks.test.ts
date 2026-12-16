import { describe, expect, it } from "vitest";

import type { LogLine } from "../../core/models/run";
import { sideMark, sideSpots, type ThreadSides } from "../chatView/sideMarks";
import { turnsFrom } from "../chatView/turns";
import { entryFromLine } from "../templates/logEntry";

/*
 * Which messages of a thread show the side chat's fork icon, and how.
 */

describe("the fork icons of a thread", () => {

    const line = (kind: LogLine["kind"], text: string, more: Partial<LogLine> = {}): LogLine => ({ ownerId: "chat", stream: "stdout", at: 1, kind, text, ...more });

    const lines: LogLine[] = [
        line("prompt", "first"),
        line("message", "looking"),
        line("tool.start", "Read a.ts", { tool: "Read", callId: "c1" }),
        line("message", "found it"),
        line("message", "from a helper", { agent: "helper" }),
        line("prompt", "second"),
        line("message", "done"),
        line("prompt", "not sent", { pending: "failed" })
    ];

    const entries = lines.map((one, index) => entryFromLine(one, index, "chat"));
    const spots = [...sideSpots(entries, turnsFrom(entries, false)).values()];

    it("are on what the person sent and what the agent itself said, each with its own place", () => {

        expect(spots.map(({ index, part, text, prompt }) => [index, part, text, prompt])).toEqual([
            [0, undefined, "first", "first"],
            [0, 0, "looking", "first"],
            [0, 1, "found it", "first"],
            [1, undefined, "second", "second"],
            [1, 0, "done", "second"]
        ]);
    });

    it("show which message has a side chat, and leave out those that cannot have one", () => {

        const sides: ThreadSides = {
            on: true, from: 0, until: 1, shown: "b", onPick: () => undefined,
            chats: [{ chatId: "a", index: 0, working: true }, { chatId: "b", index: 0, part: 1 }]
        };

        expect(spots.map(spot => sideMark(sides, spot)?.mark)).toEqual(["has", "none", "shown", undefined, undefined]);
        expect(sideMark(sides, spots[0]!)?.working).toBe(true);

        // Before a handover, and on a runtime with no side chats: only those already there.
        expect(spots.map(spot => sideMark({ ...sides, from: 1, until: undefined }, spot)?.mark)).toEqual(["has", undefined, "shown", "none", "none"]);
        expect(spots.map(spot => sideMark({ ...sides, on: false }, spot)?.mark)).toEqual(["has", undefined, "shown", undefined, undefined]);
    });
});
