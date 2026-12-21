import { describe, expect, it } from "vitest";

import { leaveJump, takeJump } from "../specPage";

/*
 * A citation clicked in one stage's file opens another stage's file as
 * its own tab. The place to land on is left for that tab, which takes it
 * when it shows.
 */

describe("the place left for another stage's tab", () => {

    const jump = { artifact: "/spec/requirements.md", target: "Requirements", refs: ["1.2"], nonce: 1 };

    it("is taken by that stage, once", () => {

        leaveJump(jump);

        expect(takeJump("Requirements")).toEqual(jump);
        expect(takeJump("Requirements")).toBeUndefined();
    });

    it("stays when another stage, or a view with no stage, looks first", () => {

        leaveJump(jump);

        expect(takeJump("Design")).toBeUndefined();
        expect(takeJump(undefined)).toBeUndefined();
        expect(takeJump("Requirements")).toEqual(jump);
    });
});
