import { beforeEach, describe, expect, it, vi } from "vitest";

import { ASK_FLAG, connectorsServer } from "../../../server/connectors/mcpBridge";
import { kiroV3Extension } from "../../../core/agent/providers/kiroV3AcpExtension";
import type { ChatController } from "../../ChatController";
import { answerToolAsk, askFromTool, LATE_TEXT, lateAnswerText } from "../toolAsks";

const sent = vi.hoisted(() => [] as string[]);

vi.mock("../sending", () => ({
    sendAndSettle: async (_controller: unknown, text: string) => { sent.push(text); }
}));

/*
 * Our own question tool for Kiro, which has a question tool only in its
 * Spec, Quick Spec and Bug Fix modes.
 */

/** Just what the tool's questions use of a chat: its cards and what it posts. */
function chat() {

    const posted: { text: string; meta?: Record<string, unknown> }[] = [];
    const controller = {
        toolAsks: new Map(),
        post: (message: { text: string; meta?: Record<string, unknown> }) => { posted.push(message); },
        fail: (text: string) => { throw new Error(text); }
    } as unknown as ChatController;

    return { controller, posted };
}

/** The ids the cards get, in order. */
function ids() {

    let next = 0;

    return () => `ask-${++next}`;
}

beforeEach(() => { sent.length = 0; });

describe("our question tool in a chat", () => {

    it("puts each question on screen and gives the agent the answers given in time", async () => {

        const { controller, posted } = chat();
        const reply = askFromTool(controller, {
            questions: [
                { question: "Which database?", options: [{ label: "Postgres" }, { label: "MySQL" }] },
                { question: "What should it be called?" }
            ]
        }, 10_000, ids());

        expect(posted.map(line => line.meta)).toEqual([
            { kind: "ask", askId: "ask-1", prompt: "Which database?", options: [{ label: "Postgres" }, { label: "MySQL" }], lasting: true },
            { kind: "ask", askId: "ask-2", prompt: "What should it be called?", lasting: true }
        ]);

        expect(answerToolAsk(controller, "ask-1", "Postgres")).toBe(true);
        expect(answerToolAsk(controller, "ask-2", " order notes ")).toBe(true);

        expect(await reply).toBe("Q: Which database?\nA: Postgres\n\nQ: What should it be called?\nA: order notes");
        expect(posted.slice(2).map(line => line.meta)).toEqual([{ kind: "answer", askId: "ask-1" }, { kind: "answer", askId: "ask-2" }]);
        expect(controller.toolAsks.size).toBe(0);
        expect(sent).toEqual([]);
    });

    it("hands back after the wait, tells the agent to end its turn, and keeps the card open", async () => {

        const { controller, posted } = chat();
        const reply = await askFromTool(controller, { questions: [{ question: "Which one?" }] }, 5, ids());

        expect(reply).toBe(`Q: Which one?\nA: (not answered yet)\n\n${LATE_TEXT}`);
        expect(posted).toHaveLength(1);
        expect(controller.toolAsks.get("ask-1")?.settle).toBeUndefined();
    });

    it("sends a late answer as the person's next message, once", async () => {

        const { controller, posted } = chat();

        await askFromTool(controller, { questions: [{ question: "Which one?" }] }, 5, ids());

        expect(answerToolAsk(controller, "ask-1", "the first")).toBe(true);
        expect(sent).toEqual([lateAnswerText("Which one?", "the first")]);
        expect(posted.at(-1)?.meta).toEqual({ kind: "answer", askId: "ask-1" });

        // The card is closed: a second answer is not one of these questions.
        expect(answerToolAsk(controller, "ask-1", "again")).toBe(false);
        expect(sent).toHaveLength(1);
    });

    it("asks nobody for a call with no question", async () => {

        const { controller, posted } = chat();

        expect(await askFromTool(controller, { questions: [{ question: "  " }] }, 5, ids())).toMatch(/no question/);
        expect(posted).toEqual([]);
    });

    it("leaves an id that is not one of these questions to the session", () => {

        expect(answerToolAsk(chat().controller, "elsewhere", "yes")).toBe(false);
    });
});

describe("who gets the question tool", () => {

    it("is asked for by Kiro, which has no question tool in its other modes", () => {

        expect(kiroV3Extension.hostAskTool).toBe(true);
    });

    it("is served by the bridge only when started with the flag", () => {

        expect(connectorsServer("cli.js", "chat-1", "proof", { ask: true }).args).toEqual(["cli.js", "mcp", "--chat", "chat-1", ASK_FLAG]);
        expect(connectorsServer("cli.js", "chat-1", "proof").args).toEqual(["cli.js", "mcp", "--chat", "chat-1"]);
    });
});
