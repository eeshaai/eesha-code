import { describe, expect, it } from "vitest";

import { LIVE_OUTPUT_LIMIT, LiveOutput } from "../liveOutput";

/* What every runtime's running calls print, joined, cut and slowed down in one place. */

function collector() {

    const clock = { at: 1000 };

    return { clock, live: new LiveOutput(() => clock.at) };
}

describe("LiveOutput", () => {

    it("joins pieces that carry only the new text", () => {

        const { clock, live } = collector();

        expect(live.print("c1", "one\n", "append")).toBe("one\n");

        clock.at = 2000;

        expect(live.print("c1", "two\n", "append")).toBe("one\ntwo\n");
    });

    it("takes a piece that carries everything so far as the whole text", () => {

        const { clock, live } = collector();

        live.print("c1", "one\n", "replace");

        clock.at = 2000;

        expect(live.print("c1", "one\ntwo\n", "replace")).toBe("one\ntwo\n");
    });

    it("shows a call at most once each 100 ms, and loses nothing it held back", () => {

        const { clock, live } = collector();

        live.print("c1", "a", "append");

        clock.at = 1050;

        expect(live.print("c1", "b", "append")).toBeUndefined();

        clock.at = 1100;

        expect(live.print("c1", "c", "append")).toBe("abc");
    });

    it("keeps only the newest part of a long output", () => {

        const { clock, live } = collector();

        live.print("c1", "x".repeat(LIVE_OUTPUT_LIMIT - 10), "append");

        clock.at = 2000;

        const text = live.print("c1", "0123456789abcdefghij", "append")!;

        expect(text).toHaveLength(LIVE_OUTPUT_LIMIT);
        expect(text.endsWith("0123456789abcdefghij")).toBe(true);
    });

    describe("how many lines were cut from the front", () => {

        /** Lines `from` to `to`, each 10 characters long with its line end. */
        const lines = (from: number, to: number) =>
            Array.from({ length: to - from + 1 }, (_, index) => `line ${String(from + index).padStart(4, "0")}\n`).join("");

        it("adds up the lines cut as new pieces push old ones out", () => {

            const { clock, live } = collector();

            live.print("c1", lines(1, 500), "append");

            expect(live.linesCut("c1")).toBe(0);

            clock.at = 2000;

            const text = live.print("c1", lines(501, 900), "append")!;

            // 8000 characters keep 800 of the 900 lines.
            expect(text.startsWith("line 0101\n")).toBe(true);
            expect(live.linesCut("c1")).toBe(100);

            clock.at = 3000;

            live.print("c1", lines(901, 950), "append");

            expect(live.linesCut("c1")).toBe(150);
        });

        it("counts again for a piece that carries everything so far", () => {

            const { clock, live } = collector();

            live.print("c1", lines(1, 900), "replace");

            expect(live.linesCut("c1")).toBe(100);

            clock.at = 2000;

            live.print("c1", lines(1, 850), "replace");

            expect(live.linesCut("c1")).toBe(50);
        });

        it("counts a line cut in the middle as a line of what is kept", () => {

            const { live } = collector();

            const text = live.print("c1", `ab\ncd${"e".repeat(LIVE_OUTPUT_LIMIT - 1)}`, "append")!;

            expect(text.startsWith("de")).toBe(true);
            expect(live.linesCut("c1")).toBe(1);
        });

        it("never cuts a \\r\\n in two, which would count one line twice", () => {

            const { live } = collector();

            const text = live.print("c1", `a\r\n${"x".repeat(LIVE_OUTPUT_LIMIT - 1)}`, "append")!;

            expect(text).toBe("x".repeat(LIVE_OUTPUT_LIMIT - 1));
            expect(live.linesCut("c1")).toBe(1);
        });

        it("does not know it when the runtime itself sent only the last part", () => {

            const { live } = collector();

            live.print("c1", lines(500, 600), "replace", false);

            expect(live.linesCut("c1")).toBeUndefined();
            expect(live.linesCut("other")).toBeUndefined();
        });
    });

    it("keeps each call's output apart", () => {

        const { clock, live } = collector();

        live.print("c1", "first", "append");

        clock.at = 1010;

        expect(live.print("c2", "second", "append")).toBe("second");
    });

    it("gives back what an ended call printed, then drops any piece that still comes for it", () => {

        const { clock, live } = collector();

        live.print("c1", "a", "append");

        clock.at = 1050;

        live.print("c1", "b", "append");

        expect(live.end("c1")).toBe("ab");

        clock.at = 3000;

        expect(live.print("c1", "late", "append")).toBeUndefined();
        expect(live.end("c1")).toBeUndefined();
    });

    it("starts a call that uses an old id again from nothing", () => {

        const { clock, live } = collector();

        live.print("c1", "first run\n", "append");
        live.end("c1");
        live.start("c1");

        clock.at = 2000;

        expect(live.print("c1", "second run\n", "append")).toBe("second run\n");
    });

    it("ignores an empty piece and a call with no id", () => {

        const { live } = collector();

        expect(live.print("c1", "", "append")).toBeUndefined();
        expect(live.print("", "text", "append")).toBeUndefined();
    });
});
