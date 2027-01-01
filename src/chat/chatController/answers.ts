import { lastSession } from "../../core/events/runEvents";
import { OWNER, type AnswerOutcome, type ChatController } from "../ChatController";
import { answerToolAsk } from "./toolAsks";

/*
 * Answering what the agent asks, from the chat's own page.
 */

/** The person's answer from the chat's own page. What went wrong is said in a notice. */
export async function answer(controller: ChatController, askId: string, answer: string): Promise<void> {

    const outcome = await respond(controller, askId, answer);

    // The card is closed too: a lasting card (see `LogMeta.lasting`)
    // stays on screen after its turn, also when Eesha Code restarted
    // and nothing holds it any more.
    if (outcome === "gone") {

        controller.post({ type: "log", text: "Nothing was waiting for this answer any more.\n", stream: "stdout", meta: { kind: "answer", askId } });

        return controller.note("The agent is not waiting for an answer any more.");
    }

    if (outcome !== "done")
        return controller.note(outcome.problem);
}

/**
 * An answer to a question the agent asked, handed to the session that
 * asked it, then written in the thread as an answer line. The one path
 * every answer takes - from the chat's page or from the session list.
 * For a permission card the session reads the words as the card's
 * answer (see `PermissionGate.answer`), so saved answers work the same
 * either way.
 */
export async function respond(controller: ChatController, askId: string, answer: string): Promise<AnswerOutcome> {

    // A question of our own question tool: the session never saw it.
    if (answerToolAsk(controller, askId, answer))
        return "done";

    const last = lastSession(controller.events.read(), OWNER);
    const session = last ? controller.host.sessions().get(last.sessionId) : undefined;

    if (!session?.respond)
        return "gone";

    // Only the first answer on its way marks it, and only that one clears the mark.
    const first = !controller.answering.has(askId);

    if (first)
        controller.answering.add(askId);

    try {

        await session.respond(askId, answer);

    } catch (error) {

        return { problem: `Could not answer the agent: ${(error as Error).message}` };

    } finally {

        if (first)
            controller.answering.delete(askId);
    }

    controller.post({ type: "log", text: `${answer}\n`, stream: "stdout", meta: { kind: "answer", askId } });

    return "done";
}
