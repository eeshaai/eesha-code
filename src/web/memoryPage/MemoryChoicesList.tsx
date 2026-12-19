import { ChoiceButtons, Toggle } from "../../view/ui";
import { type ConnectorAccess, type MemoryChoices } from "../../server/protocol";

/** Off is the switch on the connector's card. */
const ACCESS: { value: ConnectorAccess; label: string }[] = [
    { value: "read", label: "Read" },
    { value: "write", label: "Read and write" }
];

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
            <li>
                <span id="eesha-memory-claude">
                    <strong>Turn off Claude Code's own memory in Eesha Code's sessions</strong>
                    <span className="ee-settings__quiet"> - Needed while memory is on: a Claude session will not start without it. Claude Code in your terminal keeps its own memory.</span>
                </span>
                <Toggle size="sm" checked={choices.claudeMemoryOff} disabled={busy} aria-labelledby="eesha-memory-claude" onChange={claudeMemoryOff => onChange({ claudeMemoryOff })} />
            </li>
        </ul>
    );
}
