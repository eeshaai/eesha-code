import { type AskHook, NOT_INTERACTIVE } from "../../AgentSession";
import type { AcpExtensionSession } from "../acpExtensions";
import { kiroMetaOf } from "./notices";

/*
 * Kiro v3's own questions to the person - its `user_input` tool, which its
 * Spec, Quick Spec and Bug Fix modes have.
 *
 * Seen live on kiro-cli 3.11.1. To a client that says `userInput` on
 * `initialize`, Kiro sends each question as `_kiro/userInput`:
 * `{ toolCallId, question, options }`, with `options` empty for one the
 * person answers in words. The answer is
 * `{ action: "answered", answer }` or `{ action: "dismissed" }`.
 *
 * To any other client:
 *   - A question with choices comes as a permission request, every choice
 *     an "allow once". A permission level that runs tools without asking
 *     then answers it with the first choice, and nobody sees a question.
 *   - A question with no choices never comes. The agent is told "User is
 *     ready to move on to the next phase".
 */

/** One choice of a question, every field checked before use. */
interface QuestionOption {

    title?: unknown;

    description?: unknown;

    recommended?: unknown;

    subOptionsLabel?: unknown;

    subOptions?: unknown;
}

type QuestionAnswer = { action: "answered"; answer: string } | { action: "dismissed" };

/** What Kiro is told when the question was not answered: no choice was made, and nothing was approved. */
const DISMISSED: QuestionAnswer = { action: "dismissed" };

/**
 * Puts Kiro's question to the person and gives Kiro the answer. A choice
 * that has choices of its own is followed by a second question for those,
 * and goes back the way Kiro reads it: `Choice [A, B]`.
 */
export async function answerKiroV3Question(params: unknown, session: AcpExtensionSession): Promise<QuestionAnswer> {

    const asked = params as { question?: unknown; options?: unknown } | undefined;
    const question = words(asked?.question);

    if (!question)
        return DISMISSED;

    if (!session.ask)
        return { action: "answered", answer: NOT_INTERACTIVE };

    const options = optionsOf(asked?.options);

    try {

        const answer = await put(session.ask, question, options, false, params);

        // Sent empty: not a yes to anything.
        if (!answer)
            return DISMISSED;

        const picked = options.find(option => words(option.title) === answer);
        const under = optionsOf(picked?.subOptions);

        if (!under.length)
            return { action: "answered", answer };

        const more = await put(session.ask, `${answer} - ${words(picked?.subOptionsLabel) || "pick any of these"}`, under, true, params);

        return { action: "answered", answer: more ? `${answer} [${more}]` : answer };

    } catch {

        // The turn was stopped, or the session ended, with the question open.
        return DISMISSED;
    }
}

/**
 * Whether a tool call is one of these questions. It is drawn as the
 * question itself, so it gets no tool row. Kiro puts `userInputOptions`
 * on it only when it sends the question as `_kiro/userInput`.
 */
export function isKiroV3Question(update: unknown): boolean {

    return Array.isArray(kiroMetaOf(update)?.userInputOptions);
}

async function put(ask: AskHook, prompt: string, options: readonly QuestionOption[], multi: boolean, raw: unknown): Promise<string> {

    const choices = options.map(option => {

        const about = [option.recommended === true ? "Recommended." : "", words(option.description)].filter(Boolean).join(" ");

        return { label: words(option.title), ...(about ? { description: about } : {}) };
    });

    return (await ask({ prompt, raw, ...(choices.length ? { options: choices } : {}), ...(multi ? { multi: true } : {}) }).answer).trim();
}

/** The choices that have a name to show. */
function optionsOf(value: unknown): QuestionOption[] {

    return Array.isArray(value)
        ? (value as (QuestionOption | null)[]).filter((option): option is QuestionOption => !!words(option?.title))
        : [];
}

/** A text as the question card shows it: Kiro's model writes its questions in bold (`**...**`), and the card shows plain text. */
function words(value: unknown): string {

    return typeof value === "string" ? value.replace(/\*\*(.+?)\*\*/gs, "$1").trim() : "";
}
