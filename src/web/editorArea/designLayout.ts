import { type DesignScreen } from "../../shared/design";

/*
 * Where the screens of a design lie on its canvas, and the arrows between
 * them (DesignTab.tsx). No React here, so it is tested on its own.
 */

/** A design's screens, in px. It scrolls inside them, as on a real one. */
export const SCREENS: Readonly<Record<DesignScreen, { text: string; width: number; height: number }>> = {
    desktop: { text: "Desktop", width: 1280, height: 800 },
    tablet: { text: "Tablet", width: 768, height: 1024 },
    phone: { text: "Phone", width: 390, height: 844 }
};

interface Size {
    width: number;
    height: number;
}

export interface Rect extends Size {
    left: number;
    top: number;
}

/** The empty room around everything on the canvas, on each side. */
export const ROOM = 32;

/** Between two screens: room for an arrow. */
const GAP = 72;

/** Over each screen, for its name. */
const LABEL = 28;

const ZOOM_LEAST = 0.05;

/** Drawn a whole number of px wide: else the design is told a width one px off, such as 389. */
export function wholeZoom(width: number, zoom: number): number {

    return Math.max(1, Math.floor(width * zoom)) / width;
}

/** How large one screen is drawn so that all of it shows. */
export function fitZoom(screen: Size, room: Size, most = 1): number {

    return Math.max(ZOOM_LEAST, Math.min((room.width - 2 * ROOM) / screen.width, (room.height - 2 * ROOM) / screen.height, most));
}

const sum = (all: readonly number[]) => all.reduce((one, other) => one + other, 0);

/** The widest screen of each column and the tallest of each row. */
function grid(boards: readonly Size[], columns: number): { widths: number[]; heights: number[] } {

    const widths: number[] = [];
    const heights: number[] = [];

    boards.forEach((board, at) => {

        const column = at % columns;
        const row = Math.floor(at / columns);

        widths[column] = Math.max(widths[column] ?? 0, board.width);
        heights[row] = Math.max(heights[row] ?? 0, board.height);
    });

    return { widths, heights };
}

/**
 * Puts the screens in rows on the canvas. `columns`: how many in a row;
 * nothing: as many as draws them largest. `zoom`: the size the person
 * picked; nothing: all of them show. `together`: so many are never put
 * in different rows. One screen has no name over it.
 */
export function layBoards(boards: readonly Size[], room: Size, columns?: number, zoom?: number, together = 1): Size & { zoom: number; places: Rect[] } {

    const label = boards.length > 1 ? LABEL : 0;

    const fits = (count: number) => {

        const { widths, heights } = grid(boards, count);

        return Math.min(
            (room.width - 2 * ROOM - (widths.length - 1) * GAP) / sum(widths),
            (room.height - 2 * ROOM - (heights.length - 1) * GAP - heights.length * label) / sum(heights),
            1);
    };

    const counts = columns ? [columns] : boards.map((_, at) => at + 1).filter(count => count % together === 0);
    const best = counts.reduce((one, other) => fits(other) >= fits(one) ? other : one, counts[0] ?? 1);
    const drawn = zoom ?? Math.max(ZOOM_LEAST, fits(best));
    const { widths, heights } = grid(boards, best);

    const places = boards.map((board, at) => {

        const column = at % best;
        const row = Math.floor(at / best);

        return {
            left: Math.round(sum(widths.slice(0, column)) * drawn) + column * GAP,
            top: Math.round(sum(heights.slice(0, row)) * drawn) + row * (GAP + label) + label,
            width: board.width * wholeZoom(board.width, drawn),
            height: board.height * wholeZoom(board.width, drawn)
        };
    });

    return {
        zoom: drawn,
        places,
        width: Math.max(0, ...places.map(one => one.left + one.width)),
        height: Math.max(0, ...places.map(one => one.top + one.height))
    };
}

/** The line of an arrow from a linked part to a screen, as an SVG path: out of the side that faces it. */
export function arrowPath(from: Rect, to: Rect): string {

    // A little to one side of the middle, by the way it goes: two screens that lead to each other have two lines, not one.
    const at = (one: Rect, part: number) => ({ x: one.left + one.width * part, y: one.top + one.height * part });

    // One over the other: from the bottom to the top, or the other way.
    if (to.left < from.left + from.width && from.left < to.left + to.width) {

        const down = to.top > from.top;
        const start = { x: at(from, down ? 0.6 : 0.4).x, y: down ? from.top + from.height : from.top };
        const end = { x: at(to, down ? 0.6 : 0.4).x, y: down ? to.top : to.top + to.height };
        const bend = (end.y - start.y) / 2;

        return `M ${start.x} ${start.y} C ${start.x} ${start.y + bend}, ${end.x} ${end.y - bend}, ${end.x} ${end.y}`;
    }

    const right = to.left > from.left;
    const start = { x: right ? from.left + from.width : from.left, y: at(from, 0.5).y };
    const end = { x: right ? to.left : to.left + to.width, y: at(to, right ? 0.4 : 0.6).y };
    const bend = (end.x - start.x) / 2;

    return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
}
