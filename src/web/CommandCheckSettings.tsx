import React, { useEffect, useState } from "react";

import { Select } from "../view/ui";
import { API, type SettingsChange, type SettingsView } from "../server/protocol";
import { runtimeName } from "../shared/runtimeNames";
import { bridge } from "./bridge";

/*
 * Settings › Runtimes: "Check failed commands with" - the runtime and
 * model `eesha.commandCheck` names. While one is set, a command block
 * whose run failed shows "Check with <model>" (CommandBlock.tsx).
 *
 * Picking a runtime only loads its models: the pair is saved once a model
 * is picked. "None" removes the setting, and the button goes away.
 */

/** The runtime list's "no check" choice. */
const NONE = "";

interface Model {

    id: string;

    name?: string;
}

export default function CommandCheckSettings({ view, locked, onChange }: {

    view: SettingsView;

    locked: boolean;

    onChange(change: SettingsChange): void;
}) {

    const saved = view.commandCheck;

    /** The runtime picked here. Starts on the saved one. */
    const [runtime, setRuntime] = useState(saved?.runtime ?? NONE);
    const [models, setModels] = useState<Model[]>();
    const [problem, setProblem] = useState<string>();

    // The file changed under the page (the text box, another tab): show what it holds now.
    useEffect(() => setRuntime(saved?.runtime ?? NONE), [saved?.runtime]);

    // The picked runtime's models.
    useEffect(() => {

        setModels(undefined);
        setProblem(undefined);

        if (runtime === NONE)
            return;

        let on = true;

        void bridge.request<{ models?: Model[] }>(API.settingsModels, { runtime })
            .then(answer => {

                if (!on)
                    return;

                if (answer.problem)
                    setProblem(answer.problem);

                setModels(answer.models ?? []);
            })
            .catch(error => { if (on) setProblem(`Could not reach the server: ${(error as Error).message}`); });

        return () => { on = false; };
    }, [runtime]);

    // Only runtimes the picker shows and this machine has: the server checks with no other.
    const runtimes = [
        { value: NONE, label: "None" },
        ...view.runtimes.filter(one => one.shown && one.found).map(one => ({ value: one.id, label: runtimeName(one.id) }))
    ];

    const pickRuntime = (id: string): void => {

        setRuntime(id);

        if (id === NONE && saved)
            onChange({ commandCheck: null });
    };

    // The saved model on its runtime, even when the list no longer has it.
    const model = saved && saved.runtime === runtime ? saved.model : undefined;
    const shownModels = [...(models ?? []), ...(model && models && !models.some(one => one.id === model) ? [{ id: model }] : [])];

    const modelNote = runtime === NONE
        ? undefined
        : problem ?? (!models ? "Loading the models…" : !models.length ? "This runtime gave no model list. Open a session on it once, then come back." : undefined);

    return (
        <section className="ee-settings__group">
            <h2 className="ee-settings__heading">Failed commands</h2>
            <div className="ee-settings__row" data-setting="commandCheck">
                <div className="ee-settings__row-text">
                    <span className="ee-settings__row-name">Check failed commands with</span>
                    <span className="ee-settings__row-note">
                        A command block whose run failed gets a "Check with" button. The model reads the output and the session's files, runs nothing, and answers with the cause and a corrected command. Nothing goes to the chat.
                    </span>
                </div>
                <div className="ee-settings__row-control">
                    <Select
                        aria-label="Runtime that checks failed commands"
                        size="sm"
                        sort={false}
                        hideSearch
                        disabled={locked}
                        items={runtimes}
                        labelKey="label"
                        valueKey="value"
                        value={runtime}
                        onChange={id => pickRuntime(String(id))} />
                    {runtime !== NONE && shownModels.length
                        ? (
                            <Select
                                aria-label="Model that checks failed commands"
                                size="sm"
                                sort={false}
                                disabled={locked}
                                placeholder="Pick a model"
                                items={shownModels.map(one => ({ value: one.id, label: one.name ?? one.id }))}
                                labelKey="label"
                                valueKey="value"
                                value={model}
                                onChange={id => onChange({ commandCheck: { runtime, model: String(id) } })} />
                        )
                        : null}
                </div>
            </div>
            {modelNote ? <p className="ee-settings__quiet">{modelNote}</p> : null}
        </section>
    );
}
