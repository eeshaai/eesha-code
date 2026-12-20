// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The SDD editor's messages go one at a time (web/sddLine.ts). When the
 * page moves to another chat while some still wait, they belong to the
 * page that is gone, not to the new one: the server does not know the new
 * page yet, or shows another spec in it.
 */

// A bare page for the page code to load in: run before the imports below.
vi.hoisted(() => {

    Object.assign(globalThis, { window: new EventTarget(), location: { pathname: "/", search: "", hash: "" } });
});

import { API } from "../../server/protocol";
import { bridge } from "../../web/bridge";
import { specLine } from "../../web/sddLine";

let sent: { view: unknown; message: unknown }[];
let letGo: () => void;
let notes: string[];
let off: () => void;

/** The spec is open, and its first message - the phase started - waits for the server's answer. */
beforeEach(async () => {

    sent = [];
    notes = [];
    off = bridge.onPage(message => { if (message.type === "eesha.note") notes.push(message.text); });

    vi.spyOn(bridge, "request").mockImplementation(async (route, body) => {

        if (route === API.sdd) {

            sent.push({ view: body.view, message: body.message });

            if (sent.length === 1)
                await new Promise<void>(resolve => { letGo = resolve; });
        }

        return {} as never;
    });

    specLine.restart();
    (bridge as unknown as { emit(message: unknown): void }).emit({ type: "eesha.hello" });
    specLine.show({ workspace: "w", spec: "greeting" });
    await Promise.resolve();
    await Promise.resolve();

    specLine.post({ type: "run", stageId: "design" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
});

afterEach(() => {

    off();
    vi.restoreAllMocks();
});

/** The page goes to another chat, as in web/index.tsx, and the first message is answered. */
async function move(): Promise<void> {

    bridge.show("another-chat");
    specLine.restart();
    letGo();
    await new Promise(resolve => setTimeout(resolve, 0));
}

describe("spec messages still waiting when the page moves to another chat", () => {

    it("does not ask for what only the old page would show", async () => {

        specLine.post({ type: "requestDocument", path: "design.md" });
        specLine.post({ type: "requestBaseline", path: "design.md" });
        await move();

        expect(sent.map(one => one.message)).toEqual([{ type: "run", stageId: "design" }]);
        expect(notes).toEqual([]);
    });

    it("still sends a change you made, from the page it was made on", async () => {

        const before = bridge.view;

        specLine.post({ type: "saveDocument", path: "design.md", content: "new text" });
        await move();

        expect(bridge.view).not.toBe(before);
        expect(sent[1]).toEqual({ view: before, message: { type: "saveDocument", path: "design.md", content: "new text" } });
    });

    it("sends everything, in order, when the page stays", async () => {

        specLine.post({ type: "requestDocument", path: "design.md" });
        specLine.post({ type: "saveDocument", path: "design.md", content: "new text" });
        letGo();
        await vi.waitFor(() => expect(sent).toHaveLength(3));

        expect(sent.map(one => (one.message as { type: string }).type)).toEqual(["run", "requestDocument", "saveDocument"]);
    });
});
