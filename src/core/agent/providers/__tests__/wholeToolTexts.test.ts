import { describe, expect, it } from "vitest";

import { describeEvent } from "../../AgentSession";
import { acpOutputText } from "../AcpProvider";
import { toolResultText } from "../ClaudeProvider";
import { outcomeText } from "../CopilotProvider";

/**
 * Each runtime hands over a tool call's whole output, not the 200 or 800
 * characters its log line keeps. The chat keeps the whole text in a file
 * of its own (see `toolTexts.ts`).
 */

const long = "x".repeat(5000);

describe("Claude: what a tool returned", () => {

    it("is the result's text, however long", () => {

        expect(toolResultText({ type: "tool_result", tool_use_id: "t1", content: long } as never)).toBe(long);
    });

    it("joins a result's text parts, and skips the parts that are not text", () => {

        const block = { type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "one" }, { type: "image" }, { type: "text", text: "two" }] };

        expect(toolResultText(block as never)).toBe("one\ntwo");
    });

    it("is nothing for an empty result", () => {

        expect(toolResultText({ type: "tool_result", tool_use_id: "t1", content: "" } as never)).toBeUndefined();
    });
});

describe("Copilot: what a tool returned", () => {

    it("is the result's content, else its detailed content", () => {

        expect(outcomeText({ result: { content: long } })).toBe(long);
        expect(outcomeText({ result: { detailedContent: "detail" } })).toBe("detail");
    });

    it("is the error, with its code, when the call failed", () => {

        expect(outcomeText({ error: { code: "denied", message: "not allowed" } })).toBe("denied: not allowed");
    });
});

describe("ACP: what a tool returned", () => {

    it("is the text of its content blocks", () => {

        const content = [{ type: "content", content: { type: "text", text: long } }, { type: "diff" }];

        expect(acpOutputText(content, undefined)).toBe(long);
    });

    it("is the raw output when there is no content: as it is when text, else as indented JSON", () => {

        expect(acpOutputText(undefined, "plain")).toBe("plain");
        expect(acpOutputText([], { exit: 0 })).toBe(JSON.stringify({ exit: 0 }, undefined, 2));
        expect(acpOutputText(undefined, undefined)).toBeUndefined();
    });
});

describe("a tool event's log line", () => {

    it("carries the whole input and output only when the runtime gave them", () => {

        const start = { name: "tool_use", raw: undefined, kind: "tool.start" as const, tool: "Executing 'npm test'" };
        const end = { name: "tool_result", raw: undefined, kind: "tool.end" as const, tool: "Executing 'npm test'", ok: true };

        expect(describeEvent({ ...start, wholeInput: { command: "npm test" } })).toMatchObject({ wholeInput: { command: "npm test" } });
        expect(describeEvent(start)).not.toHaveProperty("wholeInput");
        expect(describeEvent({ ...end, wholeOutput: long })).toMatchObject({ wholeOutput: long });
        expect(describeEvent(end)).not.toHaveProperty("wholeOutput");
    });

    it("carries how many lines were cut from a running call's output only when it is known", () => {

        const output = { name: "tool_call_update", raw: undefined, kind: "tool.output" as const, callId: "c1", text: "line 101" };

        expect(describeEvent({ ...output, linesCut: 100 })).toMatchObject({ linesCut: 100, ephemeral: true });
        expect(describeEvent(output)).not.toHaveProperty("linesCut");
    });
});
