import { describe, expect, it } from "vitest";

import { AskDesk, NOT_INTERACTIVE, type AgentEvent } from "../../AgentSession";
import type { AcpExtensionSession } from "../acpExtensions";
import { answerKiroV3Question, isKiroV3Question, KIRO_V3_QUESTION, kiroV3Extension } from "../kiroV3AcpExtension";

/*
 * Kiro's questions to the person, in the shapes kiro-cli 3.11.1 sent live.
 */

/** A session with a person: `events` is what they see, `answer` settles the newest question. */
function watched() {

    const events: Extract<AgentEvent, { kind: "ask" }>[] = [];
    const desk = new AskDesk(event => { if (event.kind === "ask") events.push(event); });

    return {
        events,
        desk,
        session: { sessionId: "S", ask: request => desk.ask(request, KIRO_V3_QUESTION) } as AcpExtensionSession,
        answer: async (text: string) => {

            desk.respond(events.at(-1)!.askId, text);
            await new Promise(resolve => setTimeout(resolve, 0));
        }
    };
}

const CHOICES = {
    sessionId: "S",
    toolCallId: "tooluse_1",
    question: "**Which one?**",
    options: [
        { title: "First", description: "the first one", recommended: true },
        { title: "Second", recommended: false, subOptionsLabel: "Extras", subOptions: [{ title: "Sub A" }, { title: "Sub B" }] }
    ]
};

const WORDS = { sessionId: "S", toolCallId: "tooluse_2", question: "**What should it be called?**", options: [] };

describe("Kiro's questions to the person", () => {

    it("asks Kiro for them: without the switch one with no choices never comes, and one with choices comes as a permission request", () => {

        expect(kiroV3Extension.clientMeta).toMatchObject({ kiro: { userInput: true } });
        expect(kiroV3Extension.requests?.[KIRO_V3_QUESTION]).toBeDefined();
    });

    it("puts a question with no choices, and gives Kiro the words typed", async () => {

        const on = watched();
        const reply = answerKiroV3Question(WORDS, on.session);

        expect(on.events[0]).toMatchObject({ prompt: "What should it be called?", name: KIRO_V3_QUESTION });
        expect(on.events[0].options).toBeUndefined();

        await on.answer("order notes");

        expect(await reply).toEqual({ action: "answered", answer: "order notes" });
    });

    it("shows the choices with what each means, and gives Kiro the one picked or the person's own words", async () => {

        for (const text of ["First", "neither of these"]) {

            const on = watched();
            const reply = answerKiroV3Question(CHOICES, on.session);

            expect(on.events[0].options).toEqual([{ label: "First", description: "Recommended. the first one" }, { label: "Second" }]);

            await on.answer(text);

            expect(await reply).toEqual({ action: "answered", answer: text });
            expect(on.events).toHaveLength(1);
        }
    });

    it("asks next for the choices under the one picked, and gives them in brackets", async () => {

        const on = watched();
        const reply = answerKiroV3Question(CHOICES, on.session);

        await on.answer("Second");

        expect(on.events[1]).toMatchObject({ prompt: "Second - Extras", multi: true, options: [{ label: "Sub A" }, { label: "Sub B" }] });

        await on.answer("Sub A, Sub B");

        expect(await reply).toEqual({ action: "answered", answer: "Second [Sub A, Sub B]" });
    });

    it("never turns an empty answer, or a stopped turn, into a yes", async () => {

        const empty = watched();
        const first = answerKiroV3Question(WORDS, empty.session);

        await empty.answer("  ");

        expect(await first).toEqual({ action: "dismissed" });

        const stopped = watched();
        const second = answerKiroV3Question(CHOICES, stopped.session);

        stopped.desk.abandon("The turn was stopped before the question was answered.");

        expect(await second).toEqual({ action: "dismissed" });
    });

    it("tells Kiro nobody is there when nobody watches", async () => {

        expect(await answerKiroV3Question(WORDS, { sessionId: "S" } as AcpExtensionSession)).toEqual({ action: "answered", answer: NOT_INTERACTIVE });
    });

    it("knows the question's own tool call, and no other", () => {

        expect(isKiroV3Question({ sessionUpdate: "tool_call", toolCallId: "a", _meta: { kiro: { toolId: "user_input", userInputOptions: [] } } })).toBe(true);
        expect(isKiroV3Question({ sessionUpdate: "tool_call", toolCallId: "a", _meta: { kiro: { toolId: "user_input" } } })).toBe(false);
        expect(isKiroV3Question({ sessionUpdate: "tool_call", toolCallId: "a", _meta: { kiro: { toolId: "fs_write" } } })).toBe(false);
    });
});
