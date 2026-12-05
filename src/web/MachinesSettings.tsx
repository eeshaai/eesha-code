import { useState } from "react";
import { Button, ConfirmModal, UiIcon } from "../view/ui";
import { API, type MachineTest, type MachineView, type SettingsView } from "../server/protocol";
import { bridge } from "./bridge";
import { forgetShells } from "./CommandBlock";
import { argsLine, type Draft, type Tested } from "./machinesSettings/shared";
import { MachineRow } from "./machinesSettings/MachineRow";
import { MachineWindow } from "./machinesSettings/MachineWindow";

export { argsLine } from "./machinesSettings/shared";

/*
 * Settings > Machines (docs/phase-2/6-machines.md). One block per
 * machine in settings.json: its name and shell, Test, Edit and Remove,
 * the command that reaches it, the folders that are set, and under it
 * what its last Test found. Add and Edit open the same window, with a
 * short help line under each field; Add can fill the fields from a kind
 * of machine and runs Test once on the new machine. With no machine,
 * one box says what a machine is. Each block, and the Add a machine
 * line, carries a `data-setting` mark (`machine:<name>`, `machines:add`)
 * for the settings search. Drawn with the UI library's own buttons, fields and window; the layout is
 * in page.scss (.eesha-machines).
 */

/** An empty Add window. */
const NO_DRAFT: Draft = { name: "", shell: "", command: "", args: "", folder: "", hostFolder: "" };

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
