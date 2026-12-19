import type React from "react";

import type { ConnectorCard } from "../../server/protocol";
import AccessForm from "./AccessForm";
import MemoryForm from "./MemoryForm";

/*
 * The form each connector's window shows. A connector that has something
 * to pick (projects, repos) and a list of what it can reach needs no
 * line here: AccessForm draws both from its description. One with
 * choices of its own has one line below. One with neither has no window.
 */

export interface ConnectorFormProps {

    card: ConnectorCard;

    /** The cards after a save. */
    onSaved(cards: ConnectorCard[]): void;

    onClose(): void;
}

const FORMS: Record<string, React.ComponentType<ConnectorFormProps>> = {
    memory: MemoryForm
};

export function formOf(card: ConnectorCard): React.ComponentType<ConnectorFormProps> | undefined {

    return FORMS[card.id] ?? (card.reach && card.sources ? AccessForm : undefined);
}
