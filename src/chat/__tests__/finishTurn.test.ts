import { describe, expect, it } from "vitest";

import { afterCall, type CallEnd, carryOnLine, chatOfSession, endingLine, FINISH_TURN_TOOL, isFinishTool, MOST_CARRY_ONS, readFinish } from "../finishTurn";

/** A call that ended normally, in a session that has the tool, with somebody there, before any "carry on". */
const ended = (more: Partial<CallEnd> = {}): CallEnd => ({ succeeded: true, stopped: false, offered: true, attended: true, carried: 0, ...more });

describe("the finish_turn tool's input", () => {

    it("takes done, waiting, or blocked with a reason", () => {

        expect(readFinish({ status: "done" })).toEqual({ status: "done" });
        expect(readFinish({ status: " Waiting " })).toEqual({ status: "waiting" });
        expect(readFinish({ status: "blocked", reason: " No access to the repo. " })).toEqual({ status: "blocked", reason: "No access to the repo." });
    });

    it("answers what is wrong, as text the agent can act on", () => {

        expect(readFinish({ status: "blocked" })).toMatch(/Say why you are blocked/);
        expect(readFinish({ status: "finished" })).toMatch(/"done", "waiting" or "blocked"/);
        expect(readFinish(undefined)).toMatch(/"done", "waiting" or "blocked"/);
    });

    it("is listed with the three statuses and only status required", () => {

        expect(FINISH_TURN_TOOL.name).toBe("finish_turn");
        expect(FINISH_TURN_TOOL.inputSchema).toMatchObject({ required: ["status"], properties: { status: { enum: ["done", "waiting", "blocked"] } } });
    });
});

describe("after each call of a turn", () => {

    it("carries on when the agent ended normally without calling the tool", () => {

        expect(afterCall(ended())).toEqual({ carryOn: true });
        expect(afterCall(ended({ carried: MOST_CARRY_ONS - 1 }))).toEqual({ carryOn: true });
    });

    it("ends the turn the way the agent said", () => {

        expect(afterCall(ended({ finish: { status: "done" } }))).toEqual({ carryOn: false, ending: { outcome: "done" } });
        expect(afterCall(ended({ finish: { status: "waiting" } }))).toEqual({ carryOn: false, ending: { outcome: "waiting" } });
        expect(afterCall(ended({ finish: { status: "blocked", reason: "No key." } }))).toEqual({ carryOn: false, ending: { outcome: "blocked", reason: "No key." } });
    });

    it("never carries a failed or stopped call on", () => {

        expect(afterCall(ended({ succeeded: false }))).toEqual({ carryOn: false, ending: { outcome: "failed" } });
        expect(afterCall(ended({ stopped: true }))).toEqual({ carryOn: false, ending: { outcome: "done" } });
    });

    it("ends as before when the session could not call the tool, or nobody is there", () => {

        expect(afterCall(ended({ offered: false }))).toEqual({ carryOn: false, ending: { outcome: "done" } });
        expect(afterCall(ended({ attended: false }))).toEqual({ carryOn: false, ending: { outcome: "done" } });
    });

    it("gives up after the most carry ons", () => {

        expect(afterCall(ended({ carried: 3 }))).toEqual({ carryOn: false, ending: { outcome: "gaveUp", reason: "The agent stopped 3 times without finishing." } });
    });

    it("gives up in an implementation chat when a carry on ticked no new box, and goes on when it ticked one", () => {

        expect(afterCall(ended({ carried: 1, ticked: { before: 2, after: 2 } }))).toMatchObject({ carryOn: false, ending: { outcome: "gaveUp" } });
        expect(afterCall(ended({ carried: 1, ticked: { before: 2, after: 3 } }))).toEqual({ carryOn: true });
    });
});

describe("what the thread says", () => {

    it("names the carry on and how many are left", () => {

        expect(carryOnLine(2)).toBe("The agent ended its turn without calling finish_turn. Eesha Code asked it to carry on (2 of 3).");
    });

    it("writes a last line for waiting, blocked and given up, and none for done or failed", () => {

        expect(endingLine({ outcome: "waiting" })).toBe("The agent is waiting for your answer.");
        expect(endingLine({ outcome: "blocked", reason: "No key." })).toBe("The agent is blocked: No key.");
        expect(endingLine({ outcome: "gaveUp", reason: "The agent stopped 3 times without finishing." }))
            .toBe("The agent stopped 3 times without finishing. Eesha Code stopped asking it to carry on.");
        expect(endingLine({ outcome: "done" })).toBeUndefined();
        expect(endingLine({ outcome: "failed" })).toBeUndefined();
    });

    it("knows a finish_turn call by any runtime's name for it", () => {

        expect(isFinishTool("mcp__eesha-connectors__finish_turn")).toBe(true);
        expect(isFinishTool("eesha-connectors-finish_turn")).toBe(true);
        expect(isFinishTool("finish_turn")).toBe(true);
        expect(isFinishTool("Read")).toBe(false);
        expect(isFinishTool(undefined)).toBe(false);
    });
});

describe("the chat a session belongs to", () => {

    it("is read from the name ai@1 gives a chat's session, and nothing from any other", () => {

        expect(chatOfSession("chat:abc-123/sdd:chat")).toBe("abc-123");
        expect(chatOfSession("run-7/build")).toBeUndefined();
        expect(chatOfSession("chat:abc")).toBeUndefined();
        expect(chatOfSession(undefined)).toBeUndefined();
    });
});
