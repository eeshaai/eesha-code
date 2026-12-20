import { ChoiceButtons, Toggle } from "../../view/ui";
import { type ConnectorAccess, type MemoryChoices, type MemoryPick, type MemoryRuntime } from "../../server/protocol";

/** Off is the switch on the connector's card. */
const ACCESS: { value: ConnectorAccess; label: string }[] = [
    { value: "read", label: "Read" },
    { value: "write", label: "Read and write" }
];

/** The runtimes with a memory of their own. */
const OWN: { id: MemoryRuntime; name: string; note?: string }[] = [
    { id: "claude", name: "Claude" },
    { id: "kiro", name: "Kiro" },
    { id: "copilot", name: "Copilot", note: "Copilot keeps its own on GitHub, where others who use Copilot in the same repository get it too." }
];

function pickWords(name: string, pick: MemoryPick | undefined): string {

    switch (pick) {

        case "own":
            return `${name} uses its own memory, and is told to save the same in Eesha Code's.`;

        case "eesha":
            return `${name}'s own memory is off in Eesha Code's sessions.`;

        default:
            return `Not picked yet: the first message to ${name} asks.`;
    }
}

export const ACCESS_WORDS: Record<ConnectorAccess, string> = {
    off: "Memory is off: no session gets it.",
    read: "The agent may read the memory. It may not change it.",
    write: "The agent may read the memory, and save, change and delete memories."
};

/** The memory settings, in Memory's window on the Connectors page. Each one is saved at once. */
export function MemoryChoicesList({ choices, busy, onChange }: { choices: MemoryChoices; busy: boolean; onChange(choices: Partial<MemoryChoices>): void }) {

    return (
        <ul className="eesha-memory__choices">
            <li>
                <span>
                    <strong>What the agent may do</strong>
                    <span className="ee-settings__quiet"> - {ACCESS_WORDS[choices.access]}</span>
                </span>
                <ChoiceButtons label="What the agent may do with the memory" options={ACCESS} value={choices.access} disabled={busy} onChange={access => onChange({ access })} />
            </li>
            <li>
                <span id="eesha-memory-ask">
                    <strong>Ask me before the agent saves, changes or deletes a memory</strong>
                    <span className="ee-settings__quiet"> - Off: it does it and shows a short notice.</span>
                </span>
                <Toggle size="sm" checked={choices.askOnSave} disabled={busy || choices.access !== "write"} aria-labelledby="eesha-memory-ask" onChange={askOnSave => onChange({ askOnSave })} />
            </li>
            {OWN.map(({ id, name, note }) => (
                <li key={id}>
                    <span>
                        <strong>The memory {name} uses</strong>
                        <span className="ee-settings__quiet"> - {pickWords(name, choices.use[id])} {note}</span>
                    </span>
                    <ChoiceButtons
                        label={`The memory ${name} uses`}
                        options={[{ value: "eesha" as const, label: "Eesha Code's" }, { value: "own" as const, label: `${name}'s own` }]}
                        value={choices.use[id]}
                        disabled={busy}
                        onChange={pick => onChange({ use: { [id]: pick } })} />
                </li>
            ))}
        </ul>
    );
}
