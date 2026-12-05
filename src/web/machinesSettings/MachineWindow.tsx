import { Button, ChoiceButtons, FormField, Input, Modal } from "../../view/ui";
import type { Draft, Shell, Start } from "./shared";

/** The shells a machine may speak, as the window offers them. */
export const SHELLS: { value: Shell; label: string }[] = [
    { value: "sh", label: "Linux or macOS (sh)" },
    { value: "powershell", label: "Windows (PowerShell)" }
];

/**
 * What each Start from button fills in. `placeholder` is the word in
 * the arguments the person must replace; `note` says so, under the
 * field it is about, until they do.
 */
export const STARTS: { value: Start; label: string; shell: Shell; command: string; args: string; placeholder?: string; note: string }[] = [
    {
        value: "windows", label: "SSH to Windows", shell: "powershell", command: "ssh",
        args: "-o BatchMode=yes HOST powershell -NoProfile -NonInteractive -Command -",
        placeholder: "HOST", note: "Put your SSH host in place of HOST."
    },
    {
        value: "linux", label: "SSH to Linux", shell: "sh", command: "ssh",
        args: "-o BatchMode=yes HOST bash -s",
        placeholder: "HOST", note: "Put your SSH host in place of HOST."
    },
    {
        value: "vagrant", label: "Vagrant box", shell: "sh", command: "vagrant",
        args: "ssh --no-tty -c \"bash -s\"",
        note: "Put the folder with the Vagrantfile here."
    },
    {
        value: "docker", label: "Docker container", shell: "sh", command: "docker",
        args: "exec -i CONTAINER sh -s",
        placeholder: "CONTAINER", note: "Put the container's name in place of CONTAINER."
    }
];

/** The Add or Edit window. */
export function MachineWindow({ draft, saving, locked, problem, onChange, onCancel, onSave }: {
    draft: Draft;
    saving: boolean;
    locked: boolean;
    problem: string | undefined;
    onChange: (draft: Draft) => void;
    onCancel: () => void;
    onSave: () => void;
}) {

    const adding = draft.was === undefined;
    const start = STARTS.find(one => one.value === draft.start);
    const argsNote = start?.placeholder && draft.args.split(/\s+/).includes(start.placeholder) ? start.note : undefined;
    const hostNote = start?.value === "vagrant" && !draft.hostFolder.trim() ? start.note : undefined;
    const windows = draft.shell === "powershell";
    const ready = !saving && !locked && draft.name.trim() !== "" && draft.command.trim() !== "" && draft.shell !== "";

    const fill = (value: Start): void => {

        const picked = STARTS.find(one => one.value === value)!;

        onChange({ ...draft, start: value, shell: picked.shell, command: picked.command, args: picked.args });
    };

    return (
        <Modal show onHide={onCancel}>
            <Modal.Header closeButton onClose={onCancel}>
                <Modal.Title>{adding ? "Add a machine" : `Edit ${draft.was}`}</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <div className="eesha-machines__form">
                    {adding
                        ? (
                            <div className="eesha-machines__field">
                                <span className="ee-form-label">Start from</span>
                                <ChoiceButtons label="Start from" options={STARTS} value={draft.start} disabled={saving} onChange={fill} />
                                <span className="eesha-machines__hint">Fills the fields below. You can change any of them.</span>
                            </div>
                        )
                        : null}

                    <div className="eesha-machines__field">
                        <FormField label="Name">
                            <Input size="sm" value={draft.name} disabled={saving} autoFocus={!adding} placeholder={windows ? "qmdev" : "devbox"} onChange={event => onChange({ ...draft, name: event.target.value })} />
                        </FormField>
                        <span className="eesha-machines__hint">
                            {adding
                                ? "Shown in the Run list. Up to 40 characters."
                                : "Shown in the Run list. A workspace that hides this machine keeps hiding it after a rename."}
                        </span>
                    </div>

                    <div className="eesha-machines__field">
                        <span className="ee-form-label">The machine runs</span>
                        <ChoiceButtons label="The machine runs" options={SHELLS} value={draft.shell || undefined} disabled={saving} onChange={shell => onChange({ ...draft, shell })} />
                    </div>

                    <div className="eesha-machines__field">
                        <FormField label="Command">
                            <Input size="sm" className="eesha-machines__mono" value={draft.command} disabled={saving} placeholder="ssh" onChange={event => onChange({ ...draft, command: event.target.value })} />
                        </FormField>
                        <span className="eesha-machines__hint">A program on this computer that opens a shell on the machine. It must not ask for a password: use an SSH key.</span>
                    </div>

                    <div className="eesha-machines__field">
                        <FormField label="Arguments">
                            <Input size="sm" className="eesha-machines__mono" value={draft.args} disabled={saving} onChange={event => onChange({ ...draft, args: event.target.value })} />
                        </FormField>
                        {argsNote
                            ? <span className="eesha-machines__hint eesha-machines__hint--todo">{argsNote}</span>
                            : (
                                <span className="eesha-machines__hint">
                                    {windows
                                        ? <>For Windows they end with <code>powershell -NoProfile -NonInteractive -Command -</code></>
                                        : <>For Linux or macOS they end with <code>bash -s</code> or <code>sh -s</code>. No terminal there: Vagrant needs <code>--no-tty</code>, docker <code>-i</code> without <code>-t</code>.</>}
                                </span>
                            )}
                    </div>

                    <div className="eesha-machines__pair">
                        <div className="eesha-machines__field">
                            <FormField label="Folder on the machine">
                                <Input size="sm" className="eesha-machines__mono" value={draft.folder} disabled={saving} placeholder={windows ? "Like D:\\deploy" : "Like /srv/app"} onChange={event => onChange({ ...draft, folder: event.target.value })} />
                            </FormField>
                            <span className="eesha-machines__hint">Where the block runs there. Empty: the folder the login starts in.</span>
                        </div>
                        <div className="eesha-machines__field">
                            <FormField label="Host folder (this computer)">
                                <Input size="sm" className="eesha-machines__mono" value={draft.hostFolder} disabled={saving} placeholder="Empty: your home folder" onChange={event => onChange({ ...draft, hostFolder: event.target.value })} />
                            </FormField>
                            {hostNote
                                ? <span className="eesha-machines__hint eesha-machines__hint--todo">{hostNote}</span>
                                : <span className="eesha-machines__hint">Where the command starts. Only Vagrant needs it: the folder with the Vagrantfile.</span>}
                        </div>
                    </div>

                    {problem ? <p className="ee-settings__problem" role="alert">{adding ? "Not added" : "Not saved"}: {problem}</p> : null}
                </div>
            </Modal.Body>
            <Modal.Footer>
                {adding ? <span className="eesha-machines__foot-note">Add tests the machine once.</span> : null}
                <Button variant="secondary" fill="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
                <Button variant="primary" disabled={!ready} onClick={onSave}>{adding ? "Add" : "Save"}</Button>
            </Modal.Footer>
        </Modal>
    );
}
