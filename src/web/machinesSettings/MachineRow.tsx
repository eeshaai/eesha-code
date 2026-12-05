import { Button, UiIcon } from "../../view/ui";
import { type MachineView } from "../../server/protocol";
import { argsLine, type Tested } from "./shared";
import { TestLine } from "./TestLine";

/** One machine: name, shell and buttons; the command; the folders set; its last Test. */
export function MachineRow({ machine, tested, busy, onTest, onEdit, onRemove }: {
    machine: MachineView;
    tested: Tested | undefined;
    busy: boolean;
    onTest: () => void;
    onEdit: () => void;
    onRemove: () => void;
}) {

    return (
        <li aria-label={machine.name} data-setting={`machine:${machine.name}`}>
            <div className="eesha-machines__head">
                <strong className="eesha-machines__name">{machine.name}</strong>
                <span className="ee-settings__tag">{machine.shell === "powershell" ? "Windows · PowerShell" : "Linux or macOS · sh"}</span>
                <span className="eesha-machines__actions">
                    <Button
                        size="sm"
                        variant="secondary"
                        fill="outline"
                        title="Run a short command on it and show what comes back"
                        aria-label={`Test ${machine.name}`}
                        disabled={tested?.running === true}
                        onClick={onTest}>
                        <UiIcon name="run" /> Test
                    </Button>
                    <Button size="sm" variant="secondary" fill="outline" aria-label={`Edit ${machine.name}`} disabled={busy} onClick={onEdit}>
                        <UiIcon name="edit" /> Edit
                    </Button>
                    <Button
                        size="icon"
                        variant="secondary"
                        fill="ghost"
                        aria-label={`Remove ${machine.name}`}
                        title="Remove this machine from settings.json"
                        disabled={busy}
                        onClick={onRemove}>
                        <UiIcon name="delete" />
                    </Button>
                </span>
            </div>
            <code className="eesha-machines__command">{argsLine([machine.command, ...machine.args])}</code>
            {machine.folder !== undefined || machine.hostFolder !== undefined
                ? (
                    <div className="eesha-machines__folders ee-settings__quiet">
                        {machine.folder !== undefined ? <span>Folder on the machine: <code>{machine.folder}</code></span> : null}
                        {machine.hostFolder !== undefined ? <span>Host folder: <code>{machine.hostFolder}</code></span> : null}
                    </div>
                )
                : null}
            {tested ? <TestLine name={machine.name} tested={tested} /> : null}
        </li>
    );
}
