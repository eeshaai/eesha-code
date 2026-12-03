import React, { useState } from "react";

import { Button, ConfirmModal, Input, Select, UiIcon } from "../view/ui";
import { API, type MachineTest, type MachineView, type SettingsView } from "../server/protocol";
import { bridge } from "./bridge";
import { forgetShells } from "./CommandBlock";
import { endText, shownOutput } from "./runOutput";

/*
 * Settings > Machines (docs/phase-2/6-machines.md): one row per machine
 * in settings.json - its name, its shell, the program that reaches it,
 * the folder on the machine the command runs in, and the folder on this
 * computer that program starts in - with Test and Remove. Test runs a
 * short command on the machine and shows what came back under the list.
 * Add a machine writes a new one into `machines`. Only with the phase2
 * flag on. Drawn with the UI library's own table, buttons and form -
 * nothing here adds a look of its own.
 */

/** The shells a machine may speak, as the form offers them. */
const SHELLS: { id: MachineView["shell"]; label: string }[] = [
    { id: "sh", label: "sh (Linux, macOS)" },
    { id: "powershell", label: "PowerShell (Windows)" }
];

/** The Add a machine form, as typed. */
interface Draft {

    name: string;

    shell: MachineView["shell"];

    command: string;

    args: string;

    folder: string;

    hostFolder: string;
}

/** An empty form. */
const NO_DRAFT: Draft = { name: "", shell: "sh", command: "", args: "", folder: "", hostFolder: "" };

/** A Test that ran, or is running. */
interface Tested {

    name: string;

    running: boolean;

    result?: MachineTest;

    problem?: string;
}

/** The command line a machine runs, as it would be typed. */
function commandLine(machine: MachineView): string {

    return [machine.command, ...machine.args.map(arg => /\s|"/.test(arg) || !arg ? `"${arg.replace(/"/g, "\\\"")}"` : arg)].join(" ");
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
    const [tested, setTested] = useState<Tested | undefined>();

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

    const add = async (): Promise<void> => {

        if (draft && await write(API.machineAdd, { ...draft }))
            setDraft(undefined);
    };

    const remove = async (name: string): Promise<void> => {

        setRemoving(undefined);

        if (tested?.name === name)
            setTested(undefined);

        await write(API.machineRemove, { name });
    };

    const test = async (name: string): Promise<void> => {

        setTested({ name, running: true });

        try {

            const answer = await bridge.request<MachineTest>(API.machineTest, { name });

            setTested(answer.done ? { name, running: false, result: answer } : { name, running: false, problem: answer.problem ?? "The server did not answer." });

        } catch (error) {

            setTested({ name, running: false, problem: `Could not reach the server: ${(error as Error).message}` });
        }
    };

    return (
        <section aria-label="Machines">
            <p className="ee-settings__quiet">
                A machine is another computer a command block can run on: a Vagrant box, a server over SSH, a Docker container.
                It shows in the Run list of every command block, after this computer&apos;s shells. Each workspace can hide the ones it does not use.
            </p>
            <p className="ee-settings__quiet">
                The command starts a shell on the machine that reads what to run from its input.
                For Linux or macOS (shell sh): <code>ssh devbox bash -s</code>, <code>vagrant ssh --no-tty -c &quot;bash -s&quot;</code> or <code>docker exec -i box sh -s</code>.
                For Windows (shell PowerShell): <code>ssh winbox powershell -NoProfile -NonInteractive -Command -</code>.
                It must not ask for a password: use an SSH key. It must not open a terminal on the machine either: Vagrant needs <code>--no-tty</code>, and docker needs <code>-i</code> without <code>-t</code>.
            </p>
            <p className="ee-settings__quiet">
                The folder on the machine is where the command block runs there. Empty: the folder the login starts in.
                The host folder is on this computer: where the command starts. Leave it empty unless the command needs one, like <code>vagrant ssh</code> needs the folder with the Vagrantfile.
            </p>

            {machines.length
                ? (
                    <table className="ee-settings-sections__table">
                        <thead>
                            <tr>
                                <th>Name</th>
                                <th>Shell</th>
                                <th>Command</th>
                                <th>Folder on the machine</th>
                                <th>Host folder (this computer)</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {machines.map(machine => (
                                <tr key={machine.name} aria-label={machine.name}>
                                    <td>{machine.name}</td>
                                    <td>{machine.shell === "powershell" ? "PowerShell" : "sh"}</td>
                                    <td className="ee-settings__path ee-settings__path--wrap">{commandLine(machine)}</td>
                                    <td className="ee-settings__path ee-settings__path--wrap">{machine.folder ?? "Login folder"}</td>
                                    <td className="ee-settings__path ee-settings__path--wrap">{machine.hostFolder ?? "Home folder"}</td>
                                    <td>
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            fill="outline"
                                            title="Run a short command on it and show what comes back"
                                            disabled={tested?.running === true}
                                            onClick={() => void test(machine.name)}>
                                            Test
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="secondary"
                                            fill="ghost"
                                            aria-label={`Remove the machine ${machine.name}`}
                                            title="Remove this machine from settings.json"
                                            disabled={locked || saving}
                                            onClick={() => setRemoving(machine.name)}>
                                            <UiIcon name="delete" />
                                        </Button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )
                : <p className="ee-settings__quiet">No machines yet.</p>}

            {tested
                ? (
                    <div aria-label={`Test of ${tested.name}`}>
                        <p className={tested.problem || (tested.result && tested.result.done.code !== 0) ? "ee-settings__problem" : "ee-settings__quiet"} role="status">
                            {tested.running
                                ? `Testing ${tested.name}… this can take up to a minute.`
                                : tested.problem
                                    ? `${tested.name}: ${tested.problem}`
                                    : `${tested.name}: ${tested.result!.done.code === 0 ? "reached" : "not reached"} - ${endText(tested.result!.done)}`}
                        </p>
                        {tested.result?.text ? <pre className="ee-settings__path ee-settings__path--wrap">{shownOutput(tested.result.text)}</pre> : null}
                    </div>
                )
                : null}

            {draft
                ? (
                    <form
                        className="ee-settings-sections__add"
                        onSubmit={event => {
                            event.preventDefault();
                            void add();
                        }}>
                        <h3>Add a machine</h3>
                        <label>
                            <span>Name</span>
                            <Input size="sm" aria-label="Name" placeholder="Vagrant box" value={draft.name} disabled={saving} autoFocus onChange={event => setDraft({ ...draft, name: event.target.value })} />
                        </label>
                        <label>
                            <span>Shell</span>
                            <Select
                                aria-label="Shell"
                                size="sm"
                                sort={false}
                                hideSearch
                                disabled={saving}
                                items={SHELLS}
                                labelKey="label"
                                valueKey="id"
                                value={draft.shell}
                                onChange={id => setDraft({ ...draft, shell: id === "powershell" ? "powershell" : "sh" })} />
                        </label>
                        <label>
                            <span>Command</span>
                            <Input size="sm" aria-label="Command" placeholder={draft.shell === "powershell" ? "ssh" : "vagrant"} value={draft.command} disabled={saving} onChange={event => setDraft({ ...draft, command: event.target.value })} />
                        </label>
                        <label>
                            <span>Arguments</span>
                            <Input size="sm" aria-label="Arguments" placeholder={draft.shell === "powershell" ? "winbox powershell -NoProfile -NonInteractive -Command -" : "ssh --no-tty -c \"bash -s\""} value={draft.args} disabled={saving} onChange={event => setDraft({ ...draft, args: event.target.value })} />
                        </label>
                        <label>
                            <span>Folder on the machine</span>
                            <Input size="sm" aria-label="Folder on the machine" placeholder={draft.shell === "powershell" ? "Empty: the login folder. Like D:\\deploy" : "Empty: the login folder. Like /srv/app"} value={draft.folder} disabled={saving} onChange={event => setDraft({ ...draft, folder: event.target.value })} />
                        </label>
                        <label>
                            <span>Host folder (this computer)</span>
                            <Input size="sm" aria-label="Host folder" placeholder="Empty: your home folder" value={draft.hostFolder} disabled={saving} onChange={event => setDraft({ ...draft, hostFolder: event.target.value })} />
                        </label>
                        {problem
                            ? <p className="ee-settings__problem" role="alert">Not added: {problem}</p>
                            : null}
                        <div className="ee-settings-sections__add-actions">
                            <Button size="sm" variant="secondary" fill="outline" type="button" disabled={saving} onClick={() => { setDraft(undefined); setProblem(undefined); }}>
                                Cancel
                            </Button>
                            <Button size="sm" variant="primary" type="submit" disabled={saving || locked || !draft.name.trim() || !draft.command.trim()}>
                                Add
                            </Button>
                        </div>
                    </form>
                )
                : (
                    <>
                        {problem ? <p className="ee-settings__problem" role="alert">{problem}</p> : null}
                        <Button size="sm" variant="secondary" fill="outline" disabled={locked} onClick={() => setDraft({ ...NO_DRAFT })}>
                            <UiIcon name="add" /> Add a machine
                        </Button>
                    </>
                )}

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
