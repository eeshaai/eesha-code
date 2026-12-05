import { useState } from "react";
import { ChatAnswered, PermissionCard as UiPermissionCard } from "../../ui";
import { ANSWER_WORDS, answerText, type AnswerScope, type CardAnswer, type PermissionCard as GateCardData } from "../../../core/models/permissionCard";
import type { AskTurn } from "../turns";

/**
 * The folders never offered on the outside-folder card.
 * The card is our own, so Eesha Code's profile folder is the one named.
 */
export const NEVER_OFFERED = "Never offered, in any mode: ~/.eesha, the agents' own settings folders"
    + " (~/.claude, ~/.copilot, ~/.kiro), ~/.ssh, ~/.aws, a drive root and your home folder."
    + " Calls there are refused without a card.";

/**
 * A card from our own permission check.
 * Drawn by the UI library's PermissionCard; what is said here is what
 * only Eesha Code knows: the chat's folders on an outside-folder card,
 * why edits have no Always, and the folders never offered. The answer
 * goes back as one line - see answerText.
 */
export function GateCard({ turn, card, onAnswer }: {
    turn: AskTurn;
    card: GateCardData;
    onAnswer: (askId: string, answer: string) => void;
}) {

    const [sent, setSent] = useState<string>();

    const send = (answer: CardAnswer): void => {

        if (sent !== undefined)
            return;

        const text = answerText(answer);

        setSent(text);
        onAnswer(turn.askId, text);
    };

    // What was just sent, until the echoed line arrives with the same words.
    if (sent !== undefined)
        return <ChatAnswered answer={sent} />;

    const input = turn.permission?.input;

    // What the call was handed, for a tool whose input is not the line shown.
    const showInput = input && input !== card.shown && card.type !== "command" && card.type !== "chained" && card.type !== "outside";

    const lines = [
        ...(card.outside ? [`This session's folders: ${card.outside.chatFolders.join(", ") || "none"}`] : []),
        ...(card.lines ?? [])
    ];

    return (
        <UiPermissionCard
            title={card.title}
            level={card.level}
            shown={card.shown}
            sentAs={card.sentAs}
            where={card.where}
            input={showInput ? input : undefined}
            lines={lines}
            patterns={card.remember}
            defaultPattern={card.pick}
            scopes={card.scopes}
            scopeLabels={SCOPE_BUTTONS}
            folders={card.outside?.folders}
            folderNote={OUTSIDE_FOLDER_NOTE}
            addFolderLabel="Add folder to this session"
            notes={card.type === "edit" && card.scopes.length > 0 ? [EDIT_NOTE] : undefined}
            explainButtons={card.type !== "chained"}
            noReason={card.noReason}
            footnote={card.type === "outside" ? NEVER_OFFERED : undefined}
            onAnswer={send} />
    );
}

/** Under the folders an outside-folder card offers to add. */
export const OUTSIDE_FOLDER_NOTE = "An added folder works like one you add with the folder button. The agent can read and edit"
    + " there, under the session's Permissions level, and this session does not ask about it again.";

/** Why an edit card has no Always button. */
export const EDIT_NOTE = "Always is not offered for edits. A file path only means something inside one folder.";

/** The button for each way to save a yes. */
export const SCOPE_BUTTONS: Readonly<Record<AnswerScope, string>> = {
    session: ANSWER_WORDS.session,
    folder: ANSWER_WORDS.folder,
    always: ANSWER_WORDS.always
};
