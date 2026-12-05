import { SavedAnswersModal } from "../../ui";
import { KIND_NAMES } from "../../../core/models/permissionCard";
import type { SavedAnswerRow } from "../../../shared/chatMessages";
import { runtimeLabel } from "../aiPickers";

/** The list opened from "Saved answers" - see {@link ComposeLevels}. */
export interface SavedAnswersList {

    answers: readonly SavedAnswerRow[];

    /** The chat's name, for the "This session" group. */
    chat: string;

    /** The working folder, for the "This folder" group. */
    folder: string;

    onRemove(id: string): void;

    onClose(): void;
}

/**
 * The saved answers that hold for this chat, grouped by how long they
 * hold. Answers are only ever added from cards; here they
 * can only be removed.
 */
export function SavedAnswers({ list }: { list: SavedAnswersList }) {

    const rows = (scope: SavedAnswerRow["scope"]) => list.answers
        .filter(one => one.scope === scope)
        .map(one => ({ id: one.id, pattern: one.shown, kind: KIND_NAMES[one.kind], savedAt: one.savedAt, by: runtimeLabel(one.agent) }));

    return (
        <SavedAnswersModal
            groups={[
                { title: `This session · "${list.chat}"`, answers: rows("session") },
                { title: `This folder · ${list.folder}`, answers: rows("folder") },
                { title: "Always · every session, every folder", answers: rows("always") }
            ]}
            onRemove={list.onRemove}
            onClose={list.onClose} />
    );
}
