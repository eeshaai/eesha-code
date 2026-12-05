import { useMemo, useState } from "react";
import { AskOption } from "../../../core/models/run";
import { ChatAnswered, QuestionsPanel, QuestionType } from "../../ui";
import { joinMultiAnswer } from "../../text/multiAnswer";
import type { Question, QuestionAnswer } from "../../ui";
import type { AskTurn } from "../turns";

/**
 * The open questions: the library's QuestionsPanel. A question with
 * choices takes one (or, when several may be picked, any number) plus
 * words of the person's own; one without takes words. A typed number
 * still picks the choice it points at - see {@link resolveAnswer}. Every
 * answer goes when Submit is pressed, blank ones included: a blank reply
 * is a deliberate answer, and the agent is told there is nothing more.
 */
export function QuestionsCard({ open, onAnswer }: {
    open: readonly AskTurn[];
    onAnswer: (askId: string, answer: string) => void;
}) {

    // Made once for this set of questions: the panel starts again at the
    // first question whenever it is handed a new list.
    const questions = useMemo<Question[]>(() => open.map(turn => ({
        id: turn.askId,
        text: turn.text,
        type: !turn.options?.length
            ? QuestionType.FreeText
            : turn.multi
                ? QuestionType.MultiChoice
                : QuestionType.SingleChoice,
        options: turn.options?.map(option => option.label),
        optionDescriptions: turn.options?.map(option => option.description ?? ""),
        allowOtherOption: true
    })), []); // The key on the caller's element remounts this for a new set.

    const [answers, setAnswers] = useState<Record<number, QuestionAnswer>>({});

    /** What went, per question - shown at once, until the echoed lines arrive. */
    const [sent, setSent] = useState<string[]>();

    // The card closes on Submit rather than waiting for the echo, so the
    // same questions cannot be answered twice. What was sent stays showing.
    if (sent)
        return (
            <div className="chat-ask-card">
                {open.map((turn, index) => (
                    <div key={turn.askId}>
                        <div className="chat-ask-card__question">{turn.text}</div>
                        <ChatAnswered answer={sent[index]} />
                    </div>
                ))}
            </div>
        );

    return (
        <QuestionsPanel
            className="chat-ask-card"
            questions={questions}
            retryCount={0}
            answers={answers}
            errors={{}}
            isSubmitting={false}
            onAnswerChange={(index, value) => setAnswers(current => ({ ...current, [index]: value }))}
            onSubmit={() => {

                const finals = open.map((turn, index) => resolveAnswer(questionAnswerText(answers[index], turn.options), turn.options, turn.multi));

                setSent(finals);

                open.forEach((turn, index) => onAnswer(turn.askId, finals[index]));
            }} />
    );
}

/** A question's answer as one line of text: words as typed, or the ticked options and the typed text joined. */
export function questionAnswerText(answer: QuestionAnswer | undefined, options: readonly AskOption[] | undefined): string {

    if (answer === undefined)
        return "";

    if (typeof answer === "string")
        return answer;

    return joinMultiAnswer((options ?? []).map(option => option.label), answer.picked, answer.other);
}

/**
 * The answer as the agent should hear it. A number picks a choice: "2"
 * becomes the second option's label, and "1, 3" becomes both when more
 * than one may be picked. Anything else is sent as typed.
 */
export function resolveAnswer(typed: string, options?: readonly AskOption[], multi?: boolean): string {

    const text = typed.trim();

    if (!options?.length || !text)
        return text;

    const pick = (part: string): string | undefined => {

        if (!/^\d+$/.test(part))
            return undefined;

        const index = Number(part) - 1;

        return index >= 0 && index < options.length ? options[index].label : undefined;
    };

    if (multi && /^\d+(\s*,\s*\d+)+$/.test(text)) {

        const labels = text.split(",").map(part => pick(part.trim()));

        return labels.every(label => label !== undefined) ? labels.join(", ") : text;
    }

    return pick(text) ?? text;
}
