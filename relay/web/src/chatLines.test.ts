import { describe, expect, it } from "vitest";

import { applyEvent, EMPTY_CHAT, openAsk, type ChatState } from "./chatLines";

const log = (text: string, meta: Record<string, unknown> = {}, stream = "stdout") => ({ type: "log", text, stream, meta });

function run(...events: unknown[]): ChatState {

    return events.reduce<ChatState>(applyEvent, EMPTY_CHAT);
}

describe("the phone's chat thread", () => {

    it("draws a prompt and the AI's answer", () => {

        const chat = run(log("Fix the build\n", { kind: "prompt" }), log("Done. The build passes.\n", { kind: "message" }));

        expect(chat.rows.map(row => [row.kind, "text" in row ? row.text : ""])).toEqual([["you", "Fix the build"], ["ai", "Done. The build passes."]]);
    });

    it("shows the answer as it is written, then the whole answer", () => {

        let chat = run(log("Hel", { kind: "delta", channel: "message", ephemeral: true }));

        expect(chat.live).toBe("Hel");

        chat = applyEvent(chat, log("Hello there", { kind: "delta", channel: "message", ephemeral: true }));
        expect(chat.live).toBe("Hello there");

        chat = applyEvent(chat, log("Hello there.", { kind: "message" }));
        expect(chat.live).toBeUndefined();
        expect(chat.rows.at(-1)).toMatchObject({ kind: "ai", text: "Hello there." });
    });

    it("pairs a tool's end with its start by the call id", () => {

        const chat = run(
            log("Read", { kind: "tool.start", tool: "Read", callId: "1", detail: "a.ts" }),
            log("Read", { kind: "tool.start", tool: "Read", callId: "2", detail: "b.ts" }),
            log("", { kind: "tool.end", tool: "Read", callId: "1", ok: false, ms: 5 }),
            log("", { kind: "tool.end", tool: "Read", callId: "2", ok: true })
        );

        expect(chat.rows).toMatchObject([
            { kind: "tool", detail: "a.ts", state: "failed", ms: 5 },
            { kind: "tool", detail: "b.ts", state: "ok" }
        ]);
    });

    it("offers Allow once and Deny on Eesha Code's own permission card", () => {

        const chat = run(log("copilot wants to run a command", { kind: "ask", askId: "a1", permission: { tool: "shell", input: "npm test", card: { type: "command" } } }));

        expect(openAsk(chat)).toMatchObject({ askId: "a1", choices: [{ label: "Allow once", allows: true }, { label: "Deny" }], permission: { tool: "shell", input: "npm test", gate: true } });
    });

    it("offers a runtime's own choices, and closes the question when it is answered", () => {

        let chat = run(log("Which one?\n1. A\n2. B", { kind: "ask", askId: "q", prompt: "Which one?", options: [{ label: "A" }, { label: "B", description: "the other" }] }));

        expect(openAsk(chat)).toMatchObject({ text: "Which one?", choices: [{ label: "A" }, { label: "B", description: "the other" }] });

        chat = applyEvent(chat, log("B\n", { kind: "answer", askId: "q" }));

        expect(openAsk(chat)).toBeUndefined();
        expect(chat.rows[0]).toMatchObject({ answer: "B" });
    });

    it("leaves out notices that only carry figures", () => {

        const chat = run(log("$0.01", { kind: "notice", cost: [{ usd: 0.01 }] }), log("Model changed to opus", { kind: "notice" }));

        expect(chat.rows).toEqual([expect.objectContaining({ kind: "note", text: "Model changed to opus" })]);
    });

    it("follows the working state", () => {

        let chat = run({ type: "busy", running: true, doing: "Reading files" });

        expect(chat).toMatchObject({ working: true, doing: "Reading files" });

        chat = applyEvent(chat, { type: "busy", running: false });

        expect(chat).toMatchObject({ working: false, doing: undefined });
    });

    it("marks a message that never went", () => {

        const chat = run(log("hello", { kind: "prompt" }), { type: "unsent", text: "hello", at: 1 });

        expect(chat.rows[0]).toMatchObject({ kind: "you", failed: true });
    });

    it("starts again on clearLog, keeping the working state", () => {

        const chat = run({ type: "busy", running: true }, log("hello", { kind: "prompt" }), { type: "clearLog" });

        expect(chat.rows).toEqual([]);
        expect(chat.working).toBe(true);
    });

    it("ignores what it does not know", () => {

        expect(run({ type: "aiChoice" }, null, "text", log("x", { kind: "files.changed" }))).toEqual(EMPTY_CHAT);
    });
});
