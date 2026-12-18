import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Stop from the page: it must not wait behind another message, and when it
 * does not arrive the page must say so.
 */

type Bridge = typeof import("../bridge").bridge;

let bridge: Bridge;
let stopAnswerMs: number;
let notes: string[];

const fetchMock = vi.fn();

/** The message types sent to the server, in order. */
const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse((init as { body: string }).body).message.type as string);

const answer = (body: unknown) => Promise.resolve({ status: 200, text: async () => JSON.stringify(body) });

/** The page's stream is open, or not. */
const stream = (open: boolean) => { (bridge as unknown as { open: boolean }).open = open; };

beforeEach(async () => {

    const location = { pathname: "/", search: "", href: "http://localhost/", host: "localhost", protocol: "http:" };

    vi.resetModules();
    vi.stubGlobal("window", { location, addEventListener: () => undefined });
    vi.stubGlobal("location", location);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();

    ({ bridge, STOP_ANSWER_MS: stopAnswerMs } = await import("../bridge"));

    notes = [];
    bridge.onPage(message => { if (message.type === "eesha.note") notes.push(message.text); });
    stream(true);
});

afterEach(() => {

    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("Stop from the page", () => {

    it("goes at once, though an earlier message never got its answer", async () => {

        fetchMock.mockReturnValueOnce(new Promise(() => undefined)).mockReturnValue(answer({ ok: true }));

        bridge.toChat({ type: "send", text: "one" });
        await vi.waitFor(() => expect(sent()).toEqual(["send"]));

        bridge.toChat({ type: "cancel" });
        await vi.waitFor(() => expect(sent()).toEqual(["send", "cancel"]));

        expect(notes).toEqual([]);
    });

    it("says so when the server refuses it or cannot be reached", async () => {

        fetchMock.mockReturnValueOnce(answer({ problem: "This tab shows no session." })).mockRejectedValueOnce(new Error("Failed to fetch"));

        bridge.toChat({ type: "cancel" });
        await vi.waitFor(() => expect(notes).toEqual(["Stop did not reach the session. This tab shows no session."]));

        bridge.toChat({ type: "cancel" });
        await vi.waitFor(() => expect(notes[1]).toBe("Stop did not reach the server. Failed to fetch"));
    });

    it("ignores and logs a Stop while an earlier one is on its way, and sends the next once that one is given up", async () => {

        vi.useFakeTimers();

        const logged = vi.spyOn(console, "info").mockImplementation(() => undefined);

        fetchMock.mockReturnValue(new Promise(() => undefined));

        for (let press = 0; press < 30; press++)
            bridge.toChat({ type: "cancel" });

        expect(sent()).toEqual(["cancel"]);
        expect(logged).toHaveBeenCalledTimes(29);

        await vi.advanceTimersByTimeAsync(stopAnswerMs);
        bridge.toChat({ type: "cancel" });

        expect(sent()).toEqual(["cancel", "cancel"]);
        logged.mockRestore();
    });

    it("says so when no answer comes", async () => {

        vi.useFakeTimers();
        fetchMock.mockReturnValue(new Promise(() => undefined));

        bridge.toChat({ type: "cancel" });
        await vi.advanceTimersByTimeAsync(stopAnswerMs);

        expect(notes).toHaveLength(1);
        expect(notes[0]).toContain("has not answered Stop");
    });

    it("says so when the page is not connected, and sends nothing yet", () => {

        stream(false);

        bridge.toChat({ type: "cancel" });
        bridge.toChat({ type: "cancel" });

        expect(notes).toHaveLength(1);
        expect(notes[0]).toContain("not connected");
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
