import { askText } from "../../core/agent/agentSession/eventLines";
import { type AskToolInput, readQuestions } from "../../core/agent/providers/askTool";
import type { ChatController, OpenAsk } from "../ChatController";
import { sendAndSettle } from "./sending";

/*
 * Our own question tool, asked from the `eesha mcp` bridge for a runtime
 * that has no question tool in some modes (Kiro). The chat draws the
 * cards itself, because the runtime's session never sees these
 * questions - only the tool call.
 *
 * The tool waits 60 seconds, then answers: with the answers given by
 * then, and for the rest a line telling the agent to end its turn. Those
 * cards stay open, and an answer given later goes to the agent as the
 * person's next message. Kiro itself waits much longer for a silent tool
 * on a local server: 30 minutes (kiro-cli 3.14.0).
 */

/** How long the tool waits for the person before it hands back. */
export const TOOL_ASK_WAIT_MS = 60_000;

/** What the agent is told about the questions nobody answered in time. */
export const LATE_TEXT =
    "The person has not answered yet. The question stays on their screen. Do not guess and do not ask "
    + "again: end your turn now. Their answer will come as their next message.";

/** One question of the tool on screen. `settle` is set while the tool still waits for it. */
export interface ToolAsk {

    open: OpenAsk;

    settle?: (answer: string) => void;
}

/**
 * Puts the questions on screen as cards and waits for them, at most
 * `waitMs`. Resolves with what the agent reads: each answer given, and
 * {@link LATE_TEXT} when any is still open.
 *
 * @param newId Injected so a test can pin the ids.
 */
export async function askFromTool(
    controller: ChatController,
    input: AskToolInput,
    waitMs = TOOL_ASK_WAIT_MS,
    newId: () => string = () => globalThis.crypto.randomUUID()
): Promise<string> {

    const questions = readQuestions(input);

    if (!questions.length)
        return "That call carried no question, so nobody was asked. Ask again with at least one question.";

    const asked = questions.map(question => {

        const askId = newId();
        let settle!: (answer: string) => void;
        const answer = new Promise<string>(resolve => { settle = resolve; });

        controller.toolAsks.set(askId, { open: { askId, text: question.prompt }, settle });

        controller.post({
            type: "log",
            text: `${askText(question.prompt, question.options)}\n`,
            stream: "stdout",
            meta: {
                kind: "ask",
                askId,
                prompt: question.prompt,
                ...(question.options.length ? { options: question.options } : {}),
                ...(question.multi ? { multi: true } : {}),
                lasting: true
            }
        });

        return { askId, prompt: question.prompt, answer };
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>(resolve => { timer = setTimeout(resolve, waitMs); });
    const answers = new Map<string, string>();

    await Promise.race([
        Promise.all(asked.map(async one => { answers.set(one.askId, await one.answer); })),
        late
    ]);

    clearTimeout(timer);

    // Not answered in time: the card stays, and the tool stops waiting for it.
    for (const one of asked)
        if (!answers.has(one.askId)) {

            const kept = controller.toolAsks.get(one.askId);

            if (kept)
                delete kept.settle;
        }

    const lines = asked.map(one => answers.has(one.askId)
        ? `Q: ${one.prompt}\nA: ${answers.get(one.askId)!.trim()}`
        : `Q: ${one.prompt}\nA: (not answered yet)`);

    return answers.size === asked.length ? lines.join("\n\n") : [...lines, LATE_TEXT].join("\n\n");
}

/**
 * The person's answer to one of these cards. Closes the card. The tool
 * still waiting gets it; after that it goes to the agent as the
 * person's next message, into the running turn or a new one.
 *
 * Returns false when the id is not one of these questions.
 */
export function answerToolAsk(controller: ChatController, askId: string, answer: string): boolean {

    const ask = controller.toolAsks.get(askId);

    if (!ask)
        return false;

    controller.toolAsks.delete(askId);

    controller.post({ type: "log", text: `${answer}\n`, stream: "stdout", meta: { kind: "answer", askId } });

    if (ask.settle)
        ask.settle(answer);
    else
        void sendAndSettle(controller, lateAnswerText(ask.open.text, answer), undefined)
            .catch(error => controller.fail((error as Error).message));

    return true;
}

/** A late answer, as the message the agent gets. */
export function lateAnswerText(question: string, answer: string): string {

    return `My answer to your question "${question}":\n\n${answer.trim()}`;
}
