import React, { useCallback, useEffect, useState } from "react";

import { Button } from "../../view/ui";
import { API, EVAL_NAME, EVAL_VARIANTS_MAX, type EvalRow, type EvalTask, type EvalView } from "../../server/protocol";
import { bridge } from "../bridge";
import EvalHelp from "../EvalHelp";
import EvalVariantFields, { askOf, newDraft, type VariantDraft } from "../EvalVariantFields";
import { evalAddress } from "../pageRoute";
import { useAiOptions, useEvalTasks, useServer } from "./shared";

export const NAME_RULE = "Letters, digits, - and _ only, up to 60.";

/** `/eval`: the form to make an evaluation and send it, and the ones already made. */
export function EvalList(): React.JSX.Element {

    const [rows, setRows] = useState<EvalRow[]>([]);
    const [problem, setProblem] = useState<string | undefined>();

    /** Folders used before and git repositories found - offered as the folder field is typed in. */
    const [folders, setFolders] = useState<string[]>([]);

    const [name, setName] = useState("");
    const [folder, setFolder] = useState("");
    const [variants, setVariants] = useState<VariantDraft[]>([]);
    const [making, setMaking] = useState(false);
    const [formProblem, setFormProblem] = useState<string | undefined>();

    /** The message to all, and the saved task it was filled from. Empty task: none - the message is sent as typed. */
    const [text, setText] = useState("");
    const [taskName, setTaskName] = useState("");

    /** Made, but its message did not go: which one, and why. */
    const [unsent, setUnsent] = useState<{ name: string; problem: string } | undefined>();

    /** A task picked while the box holds the person's own words: whether its text replaces them is asked. */
    const [replaceAsk, setReplaceAsk] = useState<EvalTask | undefined>();

    const options = useAiOptions();
    const tasks = useEvalTasks();

    const pickTask = (next: string) => {

        setTaskName(next);
        setReplaceAsk(undefined);

        const picked = tasks.tasks.find(one => one.name === next);

        if (!picked)
            return;

        // The task's text goes into the box, to be read and changed before it is sent - at once when the
        // box is empty or still holds a task's own text. Words the person typed are never replaced unasked.
        if (!text.trim() || tasks.tasks.some(one => one.text === text))
            return setText(picked.text);

        setReplaceAsk(picked);
    };

    const read = useCallback(() => {

        void bridge.request<{ evals?: EvalRow[] }>(API.evalList, {}).then(answer => {

            setProblem(answer.problem);
            setRows(answer.evals ?? []);
        });

    }, []);

    useServer(read);

    const first = options?.defaultRuntime ?? options?.runtimes[0] ?? "";

    // Two to start with: one variant alone compares nothing.
    useEffect(() => {

        if (options)
            setVariants(current => current.length ? current : [newDraft(first), newDraft(first)]);

    }, [options, first]);

    useEffect(() => {

        void bridge.request<{ recent?: string[]; repos?: string[] }>(API.folders, {}).then(answer =>
            setFolders([...(answer.recent ?? []), ...(answer.repos ?? [])]));

    }, []);

    const change = (index: number, part: Partial<VariantDraft>) =>
        setVariants(current => current.map((one, at) => at === index ? { ...one, ...part } : one));

    const nameBad = name !== "" && !EVAL_NAME.test(name);

    // Something for every variant: the common message, or a text of its own each. The server names a variant left with nothing.
    const somethingToSend = text.trim() !== "" || variants.every(one => one.extra.trim() !== "");

    const create = async () => {

        setFormProblem(undefined);
        setUnsent(undefined);
        setMaking(true);

        const answer = await bridge.request<{ eval?: EvalView; sendProblem?: string }>(API.evalCreate, {
            name, folder: folder.trim(), variants: variants.map(askOf), text, ...(taskName ? { task: taskName } : {})
        });

        if (answer.problem || !answer.eval) {

            setMaking(false);

            return setFormProblem(answer.problem ?? "The server did not make the evaluation.");
        }

        // Made, but the message did not go: said here, where it was typed. Its page has Send to all.
        if (answer.sendProblem) {

            setMaking(false);

            return setUnsent({ name: answer.eval.name, problem: answer.sendProblem });
        }

        location.assign(evalAddress(answer.eval.name));
    };

    if (problem)
        return <div className="evals evals--list"><div className="evals__form"><h1>Evaluator</h1><p className="evals__problem" role="alert">{problem}</p></div></div>;

    return (
        <div className="evals evals--list">
            <div className="evals__form">

                <div className="evals__row">
                    <h1>New evaluation</h1>
                    <EvalHelp page="list" taskFolder={tasks.folder} />
                </div>

                <div className="evals__pair">
                    <label className="evals__field">
                        Name
                        <input className="evals__input" value={name} onChange={event => setName(event.target.value)} aria-invalid={nameBad} placeholder="login-refactor" />
                        {nameBad ? <span className="evals__problem">{NAME_RULE}</span> : null}
                    </label>
                    <label className="evals__field">
                        Folder
                        <input className="evals__input" value={folder} onChange={event => setFolder(event.target.value)} list="evals-folders" placeholder="The full path of the folder to work on" />
                        <datalist id="evals-folders">{folders.map(one => <option key={one} value={one} />)}</datalist>
                    </label>
                </div>

                <div className="evals__row">
                    <label className="evals__task">
                        Saved task
                        {/* Read again when opened: a task file added a moment ago is in the list. */}
                        <select className="evals__select" value={taskName} onFocus={tasks.read} onChange={event => pickTask(event.target.value)}>
                            <option value="">None - type your own message</option>
                            {tasks.tasks.some(one => one.own)
                                ? <optgroup label="Yours">{tasks.tasks.filter(one => one.own).map(one => <option key={one.name} value={one.name}>{one.title}</option>)}</optgroup>
                                : null}
                            <optgroup label="Built in">{tasks.tasks.filter(one => !one.own).map(one => <option key={one.name} value={one.name}>{one.title}</option>)}</optgroup>
                        </select>
                    </label>
                </div>
                {tasks.problems.map(one => <p className="evals__problem" key={one}>{one}</p>)}

                {replaceAsk
                    ? (
                        <div className="evals__panel" role="alertdialog" aria-label="Replace your message">
                            <p>
                                Replace your common message with the text of <strong>{replaceAsk.title}</strong>? The task stays picked either way.
                            </p>
                            <div className="evals__row">
                                <Button variant="primary" onClick={() => { setText(replaceAsk.text); setReplaceAsk(undefined); }}>Replace</Button>
                                <Button variant="secondary" onClick={() => setReplaceAsk(undefined)}>Keep mine</Button>
                            </div>
                        </div>
                    )
                    : null}

                <label className="evals__field">
                    Common message, for every variant
                    <textarea className="evals__text" rows={4} value={text} onChange={event => setText(event.target.value)} />
                </label>

                <h2>Variants</h2>

                {/* The runtime list asks each runtime's program, which takes a few seconds the first time. */}
                {!options ? <p className="evals__note">Reading the runtimes on this machine…</p> : null}

                {variants.map((one, index) => (
                    <div className="evals__variant" key={index}>
                        <EvalVariantFields draft={one} options={options} namePlaceholder={`${name || "name"}-${index + 1}`} onChange={part => change(index, part)} />
                        <Button size="sm" variant="secondary" disabled={variants.length <= 1} onClick={() => setVariants(current => current.filter((_one, at) => at !== index))}>Remove</Button>
                    </div>
                ))}

                <div className="evals__row">
                    <Button variant="secondary" disabled={variants.length >= EVAL_VARIANTS_MAX || !options} onClick={() => setVariants(current => [...current, newDraft(first)])}>
                        Add variant
                    </Button>
                </div>

                {formProblem ? <p className="evals__problem" role="alert">{formProblem}</p> : null}

                {unsent
                    ? (
                        <p className="evals__problem" role="alert">
                            {unsent.name} was made, but its message was not sent: {unsent.problem} <a href={evalAddress(unsent.name)}>Open it</a> to send it again.
                        </p>
                    )
                    : null}

                <div className="evals__row">
                    <Button variant="primary" disabled={making || !name || nameBad || !folder.trim() || !variants.length || !somethingToSend} onClick={() => void create()}>
                        {making ? "Making the copies and sending…" : "Create and send"}
                    </Button>
                </div>

                {rows.length
                    ? (
                        <>
                            <h2>Evaluations</h2>
                            <ul className="evals__list">
                                {rows.map(row => (
                                    <li key={row.name}>
                                        <a href={evalAddress(row.name)}>
                                            <span>{row.name}</span>
                                            <span className="evals__list-facts">{row.variants} {row.variants === 1 ? "variant" : "variants"} · {new Date(row.createdAt).toLocaleDateString()} · {row.folder}</span>
                                        </a>
                                        <a className="evals__list-report" href={evalAddress(row.name, { report: true })}>Report</a>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )
                    : null}
            </div>
        </div>
    );
}
