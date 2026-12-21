import { type AskHook, NOT_INTERACTIVE } from "../../AgentSession";
import type { AcpExtensionSession } from "../acpExtensions";
import { type AcpElicitationRequest, type AcpElicitationResponse, askElicitation } from "../acpElicitation";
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

    /** One sentence on why it is recommended (kiro-cli 3.13.0). */
    recommendationReason?: unknown;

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

/**
 * Puts an MCP server's question to the person and gives the server the
 * answer. The server asks while one of its tools runs, and Kiro passes it
 * on as `_kiro/mcp/elicitation`, not as ACP's `elicitation/create`:
 * `{ sessionId, toolCallId, elicitation }`, where `elicitation` is the
 * same form (read from kiro-cli 3.13.0's own code). So the form is read,
 * shown and answered like one from any other agent - see
 * {@link askElicitation}, which also says which forms are declined.
 *
 * Unanswered, Kiro tells the server the person cancelled the question.
 */
export function answerKiroV3McpQuestion(params: unknown, session: AcpExtensionSession): Promise<AcpElicitationResponse> {

    const { elicitation } = (params ?? {}) as { elicitation?: AcpElicitationRequest | null };

    return askElicitation(elicitation ?? {}, session.ask);
}

async function put(ask: AskHook, prompt: string, options: readonly QuestionOption[], multi: boolean, raw: unknown): Promise<string> {

    const choices = options.map(option => {

        const about = [recommendation(option), words(option.description)].filter(Boolean).join(" ");

        return { label: words(option.title), ...(about ? { description: about } : {}) };
    });

    return (await ask({ prompt, raw, ...(choices.length ? { options: choices } : {}), ...(multi ? { multi: true } : {}) }).answer).trim();
}

/** That a choice is the recommended one, and why when Kiro says why. */
function recommendation(option: QuestionOption): string {

    if (option.recommended !== true)
        return "";

    const why = words(option.recommendationReason);

    if (!why)
        return "Recommended.";

    return `Recommended: ${why}${/[.!?]$/.test(why) ? "" : "."}`;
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
