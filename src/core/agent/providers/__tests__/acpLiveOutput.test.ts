import { describe, expect, it } from "vitest";

import { AcpEventTranslator, readTerminalOutput, withLiveOutput } from "../AcpProvider";
import type { AcpExtension } from "../acpExtensions";
import type { AgentEvent } from "../../AgentSession";

/*
 * A running command's output from any ACP agent that sends it as
 * terminal output in `_meta` - the shapes claude-agent-acp 0.109.0
 * sends once a client asks with `terminal_output_delta`.
 */

const START = { sessionUpdate: "tool_call", toolCallId: "t1", title: "npm test", kind: "execute", status: "pending", rawInput: { command: "npm test" } };

const delta = (data: string) =>
    ({ sessionUpdate: "tool_call_update", toolCallId: "t1", _meta: { terminal_output_delta: { terminal_id: "t1", data } } });

const whole = (data: string) =>
    ({ sessionUpdate: "tool_call_update", toolCallId: "t1", _meta: { terminal_output: { terminal_id: "t1", data } } });

function translator() {

    const clock = { at: 1000 };
    const t = new AcpEventTranslator(() => clock.at);

    t.translate(START);

    return { clock, t };
}

describe("ACP terminal output while a command runs", () => {

    it("shows the new text joined to what came before, on the call's row", () => {

        const { clock, t } = translator();

        expect(t.translate(delta("one\n"))).toMatchObject({ kind: "tool.output", callId: "t1", text: "one\n", linesCut: 0, tool: expect.any(String) });

        clock.at = 2000;

        expect(t.translate(delta("two\n"))).toMatchObject({ kind: "tool.output", text: "one\ntwo\n" });
    });

    it("takes terminal_output as everything so far", () => {

        const { clock, t } = translator();

        t.translate(delta("one\n"));

        clock.at = 2000;

        expect(t.translate(whole("all of it\n"))).toMatchObject({ kind: "tool.output", text: "all of it\n" });
    });

    it("holds back a piece that comes too soon", () => {

        const { clock, t } = translator();

        t.translate(delta("a"));

        clock.at = 1050;

        expect(t.translate(delta("b"))).toBeUndefined();
    });

    it("uses what the command printed as its result when the end carries no output", () => {

        const { clock, t } = translator();

        t.translate(delta("partial"));

        // claude-agent-acp: the whole output as terminal output, then
        // the status with no raw output.
        clock.at = 1010;
        t.translate(whole("Tests: 3 passed\n"));

        const end = t.translate({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" });

        expect(end).toMatchObject({ kind: "tool.end", success: true, detail: "Tests: 3 passed" });
    });

    it("keeps the end's own output when it has one", () => {

        const { t } = translator();

        t.translate(delta("printed"));

        const end = t.translate({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", rawOutput: "returned" });

        expect(end).toMatchObject({ detail: "returned" });
    });

    it("drops a piece that comes after the call ended", () => {

        const { clock, t } = translator();

        t.translate({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" });

        clock.at = 5000;

        expect(t.translate(delta("late"))).toBeUndefined();
    });

    it("still says nothing for a running update with no terminal output", () => {

        const { t } = translator();

        expect(t.translate({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress", rawOutput: "partial" })).toBeUndefined();
    });

    it("gives an extension's pieces the same treatment", () => {

        const { clock, t } = translator();

        expect(t.print("t1", "from ", "append")).toBe("from ");

        clock.at = 2000;

        expect(t.print("t1", "Kiro", "append")).toBe("from Kiro");
    });
});

describe("readTerminalOutput", () => {

    it("reads new text, everything so far, and nothing else", () => {

        expect(readTerminalOutput(delta("x"))).toEqual({ piece: "x", how: "append" });
        expect(readTerminalOutput(whole("x"))).toEqual({ piece: "x", how: "replace" });
        expect(readTerminalOutput({ _meta: { terminal_exit: { exit_code: 0 } } })).toBeUndefined();
        expect(readTerminalOutput({ _meta: { terminal_output: { data: 5 } } })).toBeUndefined();
        expect(readTerminalOutput({})).toBeUndefined();
        expect(readTerminalOutput(undefined)).toBeUndefined();
    });
});

describe("Whether an ACP call's output comes while it runs", () => {

    const started = { name: "tool_call", raw: undefined, kind: "tool.start", tool: "Run npm test" } as Extract<AgentEvent, { kind: "tool.start" }>;

    it("is yes when the call names a terminal", () => {

        expect(withLiveOutput(started, { ...START, _meta: { terminal_info: { terminal_id: "t1" } } }, []).liveOutput).toBe(true);
    });

    it("is yes when an extension reads the vendor's own output messages", () => {

        const extension = { vendor: "test", liveOutput: true } as AcpExtension;

        expect(withLiveOutput(started, START, [extension]).liveOutput).toBe(true);
    });

    it("is no otherwise, which puts the note on a running command", () => {

        expect(withLiveOutput(started, START, [{ vendor: "plain" }]).liveOutput).toBe(false);
    });
});
