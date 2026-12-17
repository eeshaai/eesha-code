import { describe, expect, it } from "vitest";

import { tabState, withDot } from "../app/tabIcon";

describe("the dot on the browser tab's icon", () => {

    it("shows a question before a running turn, and that before how the last one ended", () => {

        expect(tabState(true, true, "Done")).toBe("waiting");
        expect(tabState(false, true, "Done")).toBe("working");
        expect(tabState(false, false, "Done")).toBe("done");
        expect(tabState(false, false, "Failed")).toBe("failed");
        expect(tabState(false, false, "Question")).toBeUndefined();
        expect(tabState(false, false, undefined)).toBeUndefined();
    });

    it("draws the dot last, inside the icon", () => {

        const icon = "data:image/svg+xml,%3Csvg%3E%3Cpath/%3E%3C/svg%3E";
        const dotted = decodeURIComponent(withDot(icon, "working"));

        expect(dotted).toMatch(/<path\/><circle [^>]*fill='#3794ff'[^>]*\/><\/svg>$/);
        expect(withDot(icon, undefined)).toBe(icon);
    });
});
