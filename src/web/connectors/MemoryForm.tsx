import { useCallback, useEffect, useState } from "react";

import { API, type MemoryChoices, type MemoryView } from "../../server/protocol";
import { ConnectorWindow } from "../../view/ui";
import { bridge } from "../bridge";
import { MemoryChoicesList } from "../memoryPage/MemoryChoicesList";
import { settingsAddress } from "../pageRoute";
import type { ConnectorFormProps } from "./forms";

/*
 * Memory's window on the Connectors page: what the agent may do with it,
 * whether a save asks first, and which memory each runtime uses. Each one is
 * saved at once. The memories themselves are on the Memory page.
 */
export default function MemoryForm({ card, onClose }: ConnectorFormProps) {

    const [choices, setChoices] = useState<MemoryChoices | undefined>();
    const [problem, setProblem] = useState<string | undefined>();
    const [busy, setBusy] = useState(false);

    const send = useCallback(async (route: string, body: Record<string, unknown>): Promise<void> => {

        setBusy(true);

        try {

            const answer = await bridge.request<Partial<MemoryView>>(route, body);

            setProblem(answer.choices ? undefined : answer.problem ?? "The server did not answer.");

            if (answer.choices)
                setChoices(answer.choices);

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setBusy(false);
        }
    }, []);

    useEffect(() => { void send(API.memory, {}); }, [send]);

    return (
        <ConnectorWindow title={card.title} problem={problem} onClose={onClose}>
            {choices
                ? <MemoryChoicesList choices={choices} busy={busy} onChange={change => void send(API.memoryChoices, { choices: change })} />
                : problem ? null : <p className="ee-settings__quiet">Loading…</p>}
            <p><a href={settingsAddress("memory")}>See and change the memories</a></p>
        </ConnectorWindow>
    );
}
