import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A question card takes the compose box off the page during a reply. A
 * pasted image must be back in the box when the card is gone.
 *
 * There is no page here, so the box's hooks are run by hand: one `draw`
 * is one render and its effect, and `takeDown` forgets the hooks and the
 * box's own files, as React does.
 */
const box = vi.hoisted(() => ({
    files: [] as { file: File }[],
    ref: undefined as { current: unknown } | undefined,
    deps: undefined as readonly unknown[] | undefined
}));

vi.mock("react", async original => ({
    ...await original<object>(),
    useRef: (first: unknown) => box.ref ??= { current: first },
    useEffect: (run: () => void, deps: readonly unknown[]) => {

        const changed = !box.deps || deps.some((one, index) => one !== box.deps![index]);

        box.deps = deps;

        if (changed)
            run();
    }
}));

vi.mock("../../ui", async original => ({
    ...await original<object>(),
    usePromptInputContext: () => ({
        state: { attachments: box.files },
        actions: { addFiles: (files: File[]) => { box.files = [...box.files, ...files.map(file => ({ file }))]; } }
    })
}));

import { HeldFilesSync } from "../../chatView/ComposeBox";

const takeDown = (): void => {

    box.files = [];
    box.ref = undefined;
    box.deps = undefined;
};

describe("files attached in the compose box", () => {

    const image = new File(["x"], "image.png", { type: "image/png" });

    beforeEach(takeDown);

    it("are back after a question card took the box off the page, once", () => {

        const held = { current: [] as readonly File[] };
        const draw = (): unknown => HeldFilesSync({ held });

        draw();
        box.files = [{ file: image }];
        draw();

        takeDown();
        draw();
        draw();
        draw();

        expect(box.files.map(one => one.file)).toEqual([image]);
        expect(held.current).toEqual([image]);
    });

    it("are not put back once they were sent or removed", () => {

        const held = { current: [] as readonly File[] };
        const draw = (): unknown => HeldFilesSync({ held });

        box.files = [{ file: image }];
        draw();
        box.files = [];
        draw();

        takeDown();
        draw();

        expect(box.files).toEqual([]);
    });
});
