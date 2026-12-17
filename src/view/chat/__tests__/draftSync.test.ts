import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The reply box hands what is typed to its caller a quarter of a second
 * after the last key, and an emptied box at once. A message sent inside
 * that quarter second must not be handed over after the send: the caller
 * would hold a text the box no longer shows, and then the same text put
 * back in the box - a message that did not go through - changes nothing.
 *
 * There is no page here, so the box's hooks are run by hand: one `draw`
 * is one render and its effects.
 */
const hooks = vi.hoisted(() => {

    const slots: { current?: unknown; deps?: readonly unknown[] }[] = [];
    let at = 0;
    let effects: (() => void)[] = [];

    return {
        box: { text: "" },
        reset: () => { slots.length = 0; },
        useRef: (first: unknown) => slots[at++] ??= { current: first },
        useEffect: (run: () => void, deps?: readonly unknown[]) => {

            const slot = slots[at] ?? {};
            const changed = !slot.deps || !deps || deps.some((one, index) => one !== slot.deps![index]);

            slots[at++] = { deps: deps ?? [] };

            if (changed)
                effects.push(run);
        },
        draw: (render: () => void) => {

            at = 0;
            effects = [];
            render();

            for (const run of effects)
                run();
        }
    };
});

vi.mock("react", async original => ({ ...await original<object>(), useRef: hooks.useRef, useEffect: hooks.useEffect }));

vi.mock("../../ui", async original => ({
    ...await original<object>(),
    usePromptInputContext: () => ({ state: hooks.box, actions: { setText: (text: string) => { hooks.box.text = text; } } })
}));

import { DraftSync } from "../../chatView/ComposeBox";

describe("the reply box's text and the caller's copy of it", () => {

    /** The caller's copy, and every text it was handed. */
    let draft = "";
    let handed: string[] = [];

    // Twice: a text the box was given is drawn again, as React does.
    const draw = () => {

        for (let times = 0; times < 2; times++)
            hooks.draw(() => DraftSync({ draft, onDraftChange: text => { draft = text; handed.push(text); } }));
    };

    const type = (text: string) => { hooks.box.text = text; draw(); };

    beforeEach(() => {

        vi.useFakeTimers();
        vi.stubGlobal("window", { addEventListener: () => undefined, removeEventListener: () => undefined });

        draft = "";
        handed = [];
        hooks.box.text = "";
        hooks.reset();
        draw();
    });

    afterEach(() => {

        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("hands over what is typed a moment after the last key", () => {

        type("hel");
        type("hello");

        expect(handed).toEqual([]);

        vi.advanceTimersByTime(250);

        expect(handed).toEqual(["hello"]);
    });

    it("does not hand over a message that was sent right after the last key", () => {

        type("hello");
        type("");
        vi.advanceTimersByTime(1000);
        draw();

        expect(handed).toEqual([]);
        expect(draft).toBe("");
    });

    it("shows a message put back in the box, however fast it was sent", () => {

        type("hello");
        type("");
        vi.advanceTimersByTime(1000);
        draw();

        // It did not go through: the caller puts it back.
        draft = "hello";
        draw();

        expect(hooks.box.text).toBe("hello");
    });
});
