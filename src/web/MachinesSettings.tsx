import React, { useState } from "react";

import { Button, ChoiceButtons, ConfirmModal, FormField, Input, Modal, UiIcon } from "../view/ui";
import { API, type MachineTest, type MachineView, type SettingsView } from "../server/protocol";
import { bridge } from "./bridge";
import { forgetShells } from "./CommandBlock";
import { endText, shownOutput } from "./runOutput";

/*
 * Settings > Machines (docs/phase-2/6-machines.md). One block per
 * machine in settings.json: its name and shell, Test, Edit and Remove,
 * the command that reaches it, the folders that are set, and under it
 * what its last Test found. Add and Edit open the same window, with a
 * short help line under each field; Add can fill the fields from a kind
 * of machine and runs Test once on the new machine. With no machine,
 * one box says what a machine is. Each block, and the Add a machine
 * line, carries a `data-setting` mark (`machine:<name>`, `machines:add`)
 * for the settings search. Only with the phase2 flag on. Drawn
 * with the UI library's own buttons, fields and window; the layout is
 * in page.scss (.eesha-machines).
 */

type Shell = MachineView["shell"];

/** The shells a machine may speak, as the window offers them. */
const SHELLS: { value: Shell; label: string }[] = [
    { value: "sh", label: "Linux or macOS (sh)" },
    { value: "powershell", label: "Windows (PowerShell)" }
];

/** A kind of machine the Add window can fill the fields from. */
type Start = "windows" | "linux" | "vagrant" | "docker";

/**
 * What each Start from button fills in. `placeholder` is the word in
 * the arguments the person must replace; `note` says so, under the
 * field it is about, until they do.
 */
const STARTS: { value: Start; label: string; shell: Shell; command: string; args: string; placeholder?: string; note: string }[] = [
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

/** The Add or Edit window, as typed. */
interface Draft {

    /** Edit: the machine's name in settings.json now. Add: absent. */
    was?: string;

    /**
     * Edit: the arguments as they are in settings.json and as the line
     * shows them. While the line is not changed, the list itself is sent
     * back, so an argument the line cannot spell stays as it is.
     */
    wasArgs?: { line: string; list: string[] };

    /** The Start from button last pressed. */
    start?: Start;

    name: string;

    /** Empty until one is picked: Add makes you pick. */
    shell: Shell | "";

    command: string;

    args: string;

    folder: string;

    hostFolder: string;
}

/** An empty Add window. */
const NO_DRAFT: Draft = { name: "", shell: "", command: "", args: "", folder: "", hostFolder: "" };

/** A machine's last Test: running, what came back, or why it did not run. */
interface Tested {

    running: boolean;

    result?: MachineTest;

    problem?: string;
}

/**
 * Arguments as one line, the way the Arguments field reads them: one
 * with a space, or an empty one, in double quotes.
 */
export function argsLine(args: readonly string[]): string {

    return args.map(arg => !arg || /\s/.test(arg) ? `"${arg}"` : arg).join(" ");
}

/** The last line with something on it: what the Test command printed after any login banner. */
function lastLine(text: string): string {

    return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).pop() ?? "";
}

export default function MachinesSettings({ machines, locked, onView }: {

    /** The `machines` section, in the file's order. */
    machines: readonly MachineView[];

    /** The file cannot be read, or a save is running: nothing can be changed. */
    locked: boolean;

    /** settings.json was written: the page shows the new view. */
    onView: (view: SettingsView) => void;
}) {

    const [draft, setDraft] = useState<Draft | undefined>();
    const [saving, setSaving] = useState(false);
    const [problem, setProblem] = useState<string | undefined>();
    const [removing, setRemoving] = useState<string | undefined>();
    const [tests, setTests] = useState<Record<string, Tested>>({});

    const forgetTest = (...names: string[]): void => setTests(all => {

        const rest = { ...all };

        for (const name of names)
            delete rest[name];

        return rest;
    });

    /** Sends a change of settings.json; true when it was written. */
    const write = async (route: string, body: Record<string, unknown>): Promise<boolean> => {

        setSaving(true);
        setProblem(undefined);

        try {

            const answer = await bridge.request<SettingsView>(route, body);

            if (answer.problem || !answer.file) {

                setProblem(answer.problem ?? "The server did not answer.");

                return false;
            }

            onView(answer);

            // Command blocks on this page ask for the machines again.
            forgetShells();

            return true;

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

            return false;

        } finally {

            setSaving(false);
        }
    };

    const test = async (name: string): Promise<void> => {

        setTests(all => ({ ...all, [name]: { running: true } }));

        let tested: Tested;

        try {

            const answer = await bridge.request<MachineTest>(API.machineTest, { name });

            tested = answer.done ? { running: false, result: answer } : { running: false, problem: answer.problem ?? "The server did not answer." };

        } catch (error) {

            tested = { running: false, problem: `Could not reach the server: ${(error as Error).message}` };
        }

        setTests(all => ({ ...all, [name]: tested }));
    };

    const save = async (): Promise<void> => {

        if (!draft)
            return;

        const { was, wasArgs, start: _start, ...fields } = draft;
        const name = fields.name.trim();
        const body = { ...fields, args: wasArgs && fields.args === wasArgs.line ? wasArgs.list : fields.args };

        if (was === undefined) {

            if (await write(API.machineAdd, body)) {

                setDraft(undefined);
                void test(name);
            }

            return;
        }

        if (await write(API.machineEdit, { ...body, was })) {

            setDraft(undefined);

            // What Test found was for the machine as it was.
            forgetTest(was, name);
        }
    };

    const remove = async (name: string): Promise<void> => {

        setRemoving(undefined);

        if (await write(API.machineRemove, { name }))
            forgetTest(name);
    };

    const startAdding = (): void => {

        setProblem(undefined);
        setDraft({ ...NO_DRAFT });
    };

    const startEditing = (machine: MachineView): void => {

        const line = argsLine(machine.args);

        setProblem(undefined);
        setDraft({
            was: machine.name,
            wasArgs: { line, list: [...machine.args] },
            name: machine.name,
            shell: machine.shell,
            command: machine.command,
            args: line,
            folder: machine.folder ?? "",
            hostFolder: machine.hostFolder ?? ""
        });
    };

    const busy = locked || saving;

    return (
        <section aria-label="Machines">
            {problem && !draft ? <p className="ee-settings__problem" role="alert">{problem}</p> : null}

            {machines.length
                ? (
                    <>
                        <p className="ee-settings__quiet">
                            Other computers a command block can run on. Each one shows in the Run list of every command block.
                            A workspace can hide the ones it does not use: Edit workspace › Machines.
                        </p>
                        <p className="eesha-machines__top" data-setting="machines:add">
                            <Button size="sm" variant="primary" disabled={busy} onClick={startAdding}>
                                <UiIcon name="add" /> Add a machine
                            </Button>
                            <span className="ee-settings__quiet">{machines.length === 1 ? "1 machine" : `${machines.length} machines`}</span>
                        </p>
                        <ul className="eesha-machines__list" aria-label="Machines">
                            {machines.map(machine => (
                                <MachineRow
                                    key={machine.name}
                                    machine={machine}
                                    tested={tests[machine.name]}
                                    busy={busy}
                                    onTest={() => void test(machine.name)}
                                    onEdit={() => startEditing(machine)}
                                    onRemove={() => setRemoving(machine.name)} />
                            ))}
                        </ul>
                    </>
                )
                : (
                    <div className="eesha-machines__empty" data-setting="machines:add">
                        <UiIcon name="server" size="3xl" />
                        <h2>No machines yet</h2>
                        <p className="ee-settings__quiet">
                            A machine is another computer a command block can run on: a Windows or Linux server over SSH, a Vagrant box, a Docker container.
                        </p>
                        <Button size="sm" variant="primary" disabled={busy} onClick={startAdding}>
                            <UiIcon name="add" /> Add a machine
                        </Button>
                    </div>
                )}

            {draft
                ? (
                    <MachineWindow
                        draft={draft}
                        saving={saving}
                        locked={locked}
                        problem={problem}
                        onChange={setDraft}
                        onCancel={() => { setDraft(undefined); setProblem(undefined); }}
                        onSave={() => void save()} />
                )
                : null}

            {removing !== undefined
                ? (
                    <ConfirmModal
                        text={`Remove the machine "${removing}" from settings.json?`}
                        confirm="Remove"
                        onCancel={() => setRemoving(undefined)}
                        onConfirm={() => void remove(removing)} />
                )
                : null}
        </section>
    );
}

/** One machine: name, shell and buttons; the command; the folders set; its last Test. */
function MachineRow({ machine, tested, busy, onTest, onEdit, onRemove }: {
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

/** What a machine's last Test found, under its block. */
function TestLine({ name, tested }: { name: string; tested: Tested }) {

    if (tested.running)
        return <p className="ee-settings__quiet" role="status" aria-label={`Test of ${name}`}>Testing… this can take up to a minute.</p>;

    if (tested.problem || !tested.result)
        return <p className="ee-settings__problem" role="status" aria-label={`Test of ${name}`}>{tested.problem ?? "The server did not answer."}</p>;

    const { text, done } = tested.result;
    const output = shownOutput(text);

    if (done.code === 0 && !done.stopped && !done.problem)
        return (
            <div className="eesha-machines__passed" role="status" aria-label={`Test of ${name}`}>
                <UiIcon name="check" /> <span>{lastLine(output) || "Reached"}</span> <span className="ee-settings__quiet">· {endText(done)}</span>
            </div>
        );

    return (
        <div role="status" aria-label={`Test of ${name}`}>
            <div className="ee-settings__problem eesha-machines__failed"><UiIcon name="close" /> <span>Not reached · {endText(done)}</span></div>
            {output ? <pre className="eesha-machines__output">{output}</pre> : null}
        </div>
    );
}

/** The Add or Edit window. */
function MachineWindow({ draft, saving, locked, problem, onChange, onCancel, onSave }: {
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
