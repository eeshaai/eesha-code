import { describe, expect, it } from "vitest";

import { arrowPath, fitZoom, layBoards, SCREENS, wholeZoom } from "../editorArea/designLayout";

const ROOM = { width: 1000, height: 700 };
const { desktop, tablet, phone } = SCREENS;

describe("the screens on a design's canvas", () => {

    it("all show, whatever their number and the size of the tab", () => {

        for (const room of [ROOM, { width: 420, height: 900 }, { width: 1800, height: 500 }])
            for (const boards of [[desktop], [phone, phone], [desktop, desktop, desktop, desktop, desktop], [desktop, tablet, phone]]) {

                const laid = layBoards(boards, room);

                expect(laid.width).toBeLessThanOrEqual(room.width - 63);
                expect(laid.height).toBeLessThanOrEqual(room.height - 63);
                expect(laid.zoom).toBeLessThanOrEqual(1);

                laid.places.forEach((one, at) => laid.places.slice(at + 1).forEach(other =>
                    expect(one.left + one.width <= other.left || other.left + other.width <= one.left || one.top + one.height <= other.top).toBe(true)));
            }
    });

    it("lie in rows of the asked length, at the asked zoom", () => {

        const { places, zoom } = layBoards([desktop, tablet, phone, desktop, tablet, phone], ROOM, 3, 0.5);

        expect(zoom).toBe(0.5);
        expect(places.map(one => one.width)).toEqual([640, 384, 195, 640, 384, 195]);
        expect(places.slice(0, 3).map(one => one.left)).toEqual(places.slice(3).map(one => one.left));
        expect(new Set(places.slice(0, 3).map(one => one.top)).size).toBe(1);
        expect(places[3]!.top).toBeGreaterThan(places[0]!.top + 512);
    });

    it("stay in pairs, so a version is beside the other one of its page", () => {

        for (const room of [ROOM, { width: 420, height: 900 }, { width: 1800, height: 500 }]) {

            const { places } = layBoards([phone, phone, phone, phone, phone, phone], room, undefined, undefined, 2);

            for (const at of [0, 2, 4])
                expect(places[at]!.top).toBe(places[at + 1]!.top);
        }
    });

    it("are drawn a whole number of px wide", () => {

        for (const zoom of [0.05, 0.31, 0.8013, 1, 1.5])
            for (const { width } of [desktop, tablet, phone])
                expect(wholeZoom(width, zoom) * width).toBeCloseTo(Math.floor(width * zoom), 6);

        expect(fitZoom(phone, { width: 4000, height: 4000 }, 1.5)).toBe(1.5);
        expect(fitZoom(phone, { width: 0, height: 0 })).toBeGreaterThan(0);
    });
});

describe("an arrow between two screens", () => {

    const at = (left: number, top: number) => ({ left, top, width: 100, height: 100 });

    it("leaves on the side that faces the other, and ends at its edge", () => {

        expect(arrowPath(at(0, 0), at(200, 0))).toMatch(/^M 100 50 .* 200 40$/);
        expect(arrowPath(at(200, 0), at(0, 0))).toMatch(/^M 200 50 .* 100 60$/);
        expect(arrowPath(at(0, 0), at(20, 200))).toMatch(/^M 60 100 .* 80 200$/);
        expect(arrowPath(at(20, 200), at(0, 0))).toMatch(/^M 60 200 .* 40 100$/);
    });
});
