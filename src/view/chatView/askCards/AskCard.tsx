import type { AskTurn } from "../turns";
import { GateCard } from "./GateCard";
import { PermissionCard } from "./PermissionCard";
import { QuestionsCard } from "./QuestionsCard";

/**
 * The card for a batch of open questions, pinned at the foot of the thread.
 *
 * A permission request is drawn as one - the UI library's PermissionPanel:
 * the tool, what it would be given, and a button per answer the agent
 * offers - one request at a time. Anything else is the library's
 * QuestionsPanel: one question at a time, Back and Next between them, and
 * Submit on the last, which sends every answer at once.
 *
 * Answered members of the batch are drawn as ordinary turns, above this
 * (see the caller).
 */
export function AskCard({ batch, onAnswer }: {
    batch: readonly AskTurn[];
    onAnswer: (askId: string, answer: string) => void;
}) {

    const open = batch.filter(turn => turn.answer === undefined);

    const request = open.find(turn => turn.permission);

    // Our own check's card - drawn by us, not the runtime's choices.
    if (request?.permission?.card)
        return <GateCard key={request.askId} turn={request} card={request.permission.card} onAnswer={onAnswer} />;

    if (request)
        return <PermissionCard key={request.askId} turn={request} onAnswer={onAnswer} />;

    if (!open.length)
        return null;

    return <QuestionsCard key={open.map(turn => turn.askId).join(",")} open={open} onAnswer={onAnswer} />;
}
