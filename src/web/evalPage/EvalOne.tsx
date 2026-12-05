import React, { useCallback, useEffect, useState } from "react";

import { Button } from "../../view/ui";
import { API, EVAL_VARIANTS_MAX, type EvalVariantView, type EvalView } from "../../server/protocol";
import { bridge } from "../bridge";
import EvalHelp from "../EvalHelp";
import EvalReport from "../EvalReport";
import EvalVariantFields, { askOf, draftOf, newDraft, setupLine, type VariantDraft } from "../EvalVariantFields";
import { columnAddress, evalAddress, type EvalShown, evalShownOfAddress } from "../pageRoute";
import { useAiOptions, useEvalTasks, useServer } from "./shared";

/**
 * The form under the bar: a new variant, or a copy of one - its setup and
 * its own text. A variant's setup and text are given only here or on the
 * create form, never in its column.
 */
export interface VariantForm {

    kind: "add" | "copy";

    draft: VariantDraft;

    /** `copy`: the variant copied. */
    of?: string;
}

/** `/eval/<name>`: the message it was sent and one column per variant, or the report. Nothing is typed here. */
export function EvalOne({ name }: { name: string }): React.JSX.Element {

    const [shown, setShown] = useState<EvalView | undefined>();
    const [loaded, setLoaded] = useState(false);
    const [problem, setProblem] = useState<string | undefined>();

    /** Why the last Send or Stop did not go. */
    const [actionProblem, setActionProblem] = useState<string | undefined>();

    /** A send is on its way: the button is off until the variants say they work. */
    const [sending, setSending] = useState(false);

    /** Variants whose Stop was pressed and that still work: their Stop is off. */
    const [stopping, setStopping] = useState<string[]>([]);

    /** What the address asks to show: the columns, one column, or the report. */
    const [view, setView] = useState<EvalShown>(() => evalShownOfAddress(location.search));

    const [form, setForm] = useState<VariantForm | undefined>();
    const [formProblem, setFormProblem] = useState<string | undefined>();
    const [formBusy, setFormBusy] = useState(false);

    const [deleting, setDeleting] = useState<"asked" | "running" | undefined>();
    const [deleteProblem, setDeleteProblem] = useState<string | undefined>();

    /** Remove one variant: asked, or on its way. */
    const [removing, setRemoving] = useState<{ variant: string; running: boolean; problem?: string } | undefined>();

    /** Retry one variant: asked, or on its way. */
    const [retrying, setRetrying] = useState<{ variant: string; running: boolean; problem?: string } | undefined>();

    const options = useAiOptions();
    const tasks = useEvalTasks();

    const read = useCallback((changed?: string) => {

        if (changed !== undefined && changed !== name)
            return;

        void bridge.request<{ eval?: EvalView }>(API.evalGet, { name }).then(answer => {

            setProblem(answer.problem);
            setShown(answer.eval);
            setLoaded(true);
        });

    }, [name]);

    useServer(read);

    useEffect(() => { document.title = `${name} - Evaluator`; }, [name]);

    // Back and Forward move between the columns, one column and the report.
    useEffect(() => {

        const onPop = () => setView(evalShownOfAddress(location.search));

        window.addEventListener("popstate", onPop);

        return () => window.removeEventListener("popstate", onPop);

    }, []);

    const show = (next: EvalShown) => {

        history.pushState(null, "", evalAddress(name, next));

        setView(next);
    };

    const working = shown?.variants.filter(one => one.working).length ?? 0;

    // A variant that stopped working is no longer stopping.
    useEffect(() => {

        setStopping(current => current.filter(name => shown?.variants.some(one => one.name === name && one.working)));

    }, [shown]);

    // A variant's "working" comes a moment after the send: until then the button stays off.
    useEffect(() => {

        if (working > 0)
            setSending(false);

    }, [working]);

    /** The kept message - nothing is typed here. `onlyNew`: only to the variants that never got a message. */
    const send = async (onlyNew = false) => {

        setActionProblem(undefined);
        setSending(true);

        const answer = await bridge.request(API.evalSend, { name, ...(onlyNew ? { onlyNew: true } : {}) });

        if (answer.problem) {

            setSending(false);

            return setActionProblem(answer.problem);
        }

        read();

        // The variants answer with "working" on their own; this is for one that never starts.
        setTimeout(() => { setSending(false); read(); }, 5000);
    };

    const openForm = (next: VariantForm) => {

        setFormProblem(undefined);
        setDeleting(undefined);
        setRemoving(undefined);
        setRetrying(undefined);
        setForm(next);
    };

    /** Opens one of the panels that ask first, and closes the others. */
    const ask = (panel: "delete" | { remove: string } | { retry: string }) => {

        setForm(undefined);
        setDeleteProblem(undefined);
        setDeleting(panel === "delete" ? "asked" : undefined);
        setRemoving(typeof panel === "object" && "remove" in panel ? { variant: panel.remove, running: false } : undefined);
        setRetrying(typeof panel === "object" && "retry" in panel ? { variant: panel.retry, running: false } : undefined);
    };

    /** Throws the variant's old run away and runs it again from the start, with the same message. */
    const retryVariant = async (variant: string) => {

        setActionProblem(undefined);
        setRetrying({ variant, running: true });

        const answer = await bridge.request<{ eval?: EvalView; sendProblem?: string }>(API.evalVariantRetry, { name, variant });

        if (answer.problem || !answer.eval)
            return setRetrying({ variant, running: false, problem: answer.problem ?? "The server did not retry the variant." });

        setRetrying(undefined);
        setShown(answer.eval);

        // The new copy is there, but its message did not go: Send to new variants sends it.
        if (answer.sendProblem)
            setActionProblem(answer.sendProblem);
    };

    const removeVariant = async (variant: string) => {

        setRemoving({ variant, running: true });

        const answer = await bridge.request<{ eval?: EvalView }>(API.evalVariantRemove, { name, variant });

        if (answer.problem || !answer.eval)
            return setRemoving({ variant, running: false, problem: answer.problem ?? "The server did not remove the variant." });

        setRemoving(undefined);
        setShown(answer.eval);

        if (view.variant === variant)
            show({});
    };

    const saveForm = async () => {

        if (!form)
            return;

        setFormProblem(undefined);
        setFormBusy(true);

        const answer = await bridge.request<{ eval?: EvalView }>(API.evalVariantAdd, { name, variant: askOf(form.draft) });

        setFormBusy(false);

        if (answer.problem || !answer.eval)
            return setFormProblem(answer.problem ?? "The server did not save the variant.");

        setShown(answer.eval);
        setForm(undefined);

        // The new column may be off screen, or hidden behind one shown alone.
        if (view.variant || view.report)
            show({});
    };

    /** Stop in a column's head: that variant's turn ends. */
    const stop = async (variant: EvalVariantView) => {

        setActionProblem(undefined);
        setStopping(current => [...current, variant.name]);

        const answer = await bridge.request(API.evalStop, { name, variant: variant.name });

        if (answer.problem) {

            setStopping(current => current.filter(one => one !== variant.name));
            setActionProblem(answer.problem);
        }
    };

    const remove = async () => {

        setDeleteProblem(undefined);
        setDeleting("running");

        const answer = await bridge.request(API.evalDelete, { name });

        if (answer.problem) {

            setDeleting("asked");

            return setDeleteProblem(answer.problem);
        }

        location.assign(evalAddress());
    };

    if (!loaded)
        return <div className="evals"><div className="evals__form"><p className="evals__note">Loading…</p></div></div>;

    if (problem || !shown)
        return (
            <div className="evals evals--list">
                <div className="evals__form">
                    <h1>{name}</h1>
                    <p className="evals__problem" role="alert">{problem ?? `There is no evaluation named '${name}'.`}</p>
                    <p><a href={evalAddress()}>All evaluations</a></p>
                </div>
            </div>
        );

    const count = shown.variants.length;

    // A variant gets one message, ever. It goes when the evaluation is made; Send to all only when that did not go,
    // and Send to new variants to the ones added later.
    const freshOnes = shown.variants.filter(one => !one.started && !one.working);
    const fresh = freshOnes.length;
    const anyStarted = fresh < count;

    // The message to all, kept with the evaluation: shown as it was typed. Older evaluations may have none.
    const kept = shown.sent;
    const keptText = kept?.text ?? "";
    const keptTask = kept?.task ? tasks.tasks.find(one => one.name === kept.task) : undefined;

    // Something to send: the kept common text, or a variant's own. The server names a variant left with nothing.
    const canSend = !sending && fresh > 0 && (keptText.trim() !== "" || freshOnes.some(one => one.extra));
    const full = shown.variants.length < EVAL_VARIANTS_MAX ? undefined : `An evaluation holds up to ${EVAL_VARIANTS_MAX} variants.`;

    // One column alone: only when the address names a variant that is there.
    const alone = !view.report && shown.variants.some(one => one.name === view.variant) ? view.variant : undefined;

    /** A name nobody has, for a copy of `variant`. */
    const copyName = (variant: EvalVariantView): string => {

        const taken = new Set(shown.variants.map(one => one.name.toLowerCase()));

        for (let number = 2; ; number++) {

            const candidate = `${variant.name}-${number}`.slice(0, 60);

            if (!taken.has(candidate.toLowerCase()))
                return candidate;
        }
    };

    return (
        <div className={view.report ? "evals evals--list" : "evals"}>

            <div className="evals__bar">
                <h1>{shown.name}</h1>
                <div className="evals__switch" role="group" aria-label="What this page shows">
                    <button type="button" className="evals__tab" aria-pressed={!view.report} onClick={() => show({})}>Live</button>
                    <button type="button" className="evals__tab" aria-pressed={view.report === true} onClick={() => show({ report: true })}>Report</button>
                </div>
                <span className="evals__note evals__bar-facts" title={shown.folder}>
                    {shown.folder}{shown.commit ? ` · started from commit ${shown.commit}` : " · a plain copy, not in git"} · {new Date(shown.createdAt).toLocaleDateString()}
                </span>
                <EvalHelp page={view.report ? "report" : "live"} taskFolder={tasks.folder} />
                <Button size="sm" variant="secondary" disabled={full !== undefined} title={full} onClick={() => openForm({ kind: "add", draft: newDraft(options?.defaultRuntime ?? options?.runtimes[0] ?? shown.variants[0]?.runtime ?? "") })}>
                    Add variant
                </Button>
                <Button size="sm" variant="danger" disabled={deleting === "running"} onClick={() => ask("delete")}>
                    Delete evaluation
                </Button>
                <a href={evalAddress()}>All evaluations</a>
            </div>

            {removing
                ? (
                    <div className="evals__panel" role="alertdialog" aria-label="Remove a variant">
                        <p>
                            Remove <strong>{removing.variant}</strong>? Its copy, its chat and its numbers are removed. It cannot be brought back.
                        </p>
                        {removing.problem ? <p className="evals__problem" role="alert">{removing.problem}</p> : null}
                        <div className="evals__row">
                            <Button variant="danger" disabled={removing.running} onClick={() => void removeVariant(removing.variant)}>{removing.running ? "Removing…" : "Remove for good"}</Button>
                            <Button variant="secondary" disabled={removing.running} onClick={() => setRemoving(undefined)}>Keep it</Button>
                        </div>
                    </div>
                )
                : null}

            {retrying
                ? (
                    <div className="evals__panel" role="alertdialog" aria-label="Retry a variant">
                        <p>
                            Retry <strong>{retrying.variant}</strong>? Its copy, its chat and its numbers are thrown away. It gets a new copy
                            {shown.commit ? ` from commit ${shown.commit}, where the evaluation started,` : " of your folder as it is today (it is not in git),"} and
                            the same message again. The old run cannot be brought back.
                        </p>
                        {retrying.problem ? <p className="evals__problem" role="alert">{retrying.problem}</p> : null}
                        <div className="evals__row">
                            <Button variant="danger" disabled={retrying.running} onClick={() => void retryVariant(retrying.variant)}>{retrying.running ? "Making the copy…" : "Retry from the start"}</Button>
                            <Button variant="secondary" disabled={retrying.running} onClick={() => setRetrying(undefined)}>Keep it</Button>
                        </div>
                    </div>
                )
                : null}

            {deleting
                ? (
                    <div className="evals__panel" role="alertdialog" aria-label="Delete this evaluation">
                        <p>
                            Delete <strong>{shown.name}</strong>? Its {count} {count === 1 ? "copy" : "copies"}, the chats and the report's numbers are removed.
                            It cannot be brought back. Your own folder, {shown.folder}, is not touched.
                        </p>
                        {deleteProblem ? <p className="evals__problem" role="alert">{deleteProblem}</p> : null}
                        <div className="evals__row">
                            <Button variant="danger" disabled={deleting === "running"} onClick={() => void remove()}>{deleting === "running" ? "Deleting…" : "Delete for good"}</Button>
                            <Button variant="secondary" disabled={deleting === "running"} onClick={() => setDeleting(undefined)}>Keep it</Button>
                        </div>
                    </div>
                )
                : null}

            {form
                ? (
                    <div className="evals__panel" role="group" aria-label="New variant">
                        <h2>{form.kind === "add" ? "New variant" : `Copy of ${form.of}`}</h2>
                        <EvalVariantFields
                            draft={form.draft}
                            options={options}
                            namePlaceholder={`${shown.name}-${count + 1}`}
                            onChange={part => setForm(current => current ? { ...current, draft: { ...current.draft, ...part } } : current)} />
                        {formProblem ? <p className="evals__problem" role="alert">{formProblem}</p> : null}
                        <div className="evals__row">
                            <Button variant="primary" disabled={formBusy || !form.draft.runtime} onClick={() => void saveForm()}>
                                {formBusy ? "Making the copy…" : "Add variant"}
                            </Button>
                            <Button variant="secondary" disabled={formBusy} onClick={() => setForm(undefined)}>Cancel</Button>
                        </div>
                    </div>
                )
                : null}

            {view.report ? <EvalReport shown={shown} /> : null}

            {/* Hidden on the report, not removed: the frames keep their place in the chats. */}
            <div className="evals__live" hidden={view.report === true}>

                <div className="evals__all">
                    {kept?.task ? <p className="evals__note">Saved task: {keptTask?.title ?? kept.task}</p> : null}
                    <div className="evals__all-row">
                        <label className="evals__field">
                            Common message, as it was sent to every variant
                            <textarea
                                className="evals__text"
                                rows={2}
                                value={keptText}
                                readOnly
                                placeholder={kept ? "Empty: each variant got only its own text." : "None: this evaluation was made before the message was typed with it. Each variant gets only its own text."} />
                        </label>
                        {fresh > 0
                            ? (
                                <Button
                                    variant="primary"
                                    disabled={!canSend}
                                    title={anyStarted ? "Only to the variants that have not had their message yet. The others are left alone." : "The message did not go when the evaluation was made. This sends it now."}
                                    onClick={() => void send(anyStarted)}>
                                    {anyStarted ? `Send to new variants ${fresh}` : `Send to all ${count}`}
                                </Button>
                            )
                            : null}
                    </div>
                    {actionProblem ? <p className="evals__problem" role="alert">{actionProblem}</p> : null}
                    {working > 0 ? <p className="evals__note">{working} of {count} still working.</p> : null}
                </div>

                <div className={alone ? "evals__columns evals__columns--alone" : "evals__columns"}>
                    {shown.variants.map(variant => (
                        <section className="evals__column" key={variant.chatId} aria-label={variant.name} hidden={alone !== undefined && alone !== variant.name}>
                            <div className="evals__column-head">
                                <div className="evals__column-line">
                                    <span className="evals__column-name" title={variant.name}>{variant.name}</span>
                                    <span className={variant.working ? "evals__state evals__state--working" : "evals__state"}>{variant.working ? "Working" : variant.started ? "Done" : "Not started"}</span>
                                </div>
                                <div className="evals__column-line">
                                    <span className="evals__column-ai" title={[setupLine(variant), ...(variant.extra ? [`Own text:\n${variant.extra}`] : [])].join("\n\n")}>
                                        {setupLine(variant)}{variant.extra ? " · own text" : ""}
                                    </span>
                                    <span style={{ flex: 1 }} />
                                    {variant.working
                                        ? (
                                            <Button size="xs" fill="ghost" variant="secondary" disabled={stopping.includes(variant.name)} title="End this variant's turn." onClick={() => void stop(variant)}>
                                                {stopping.includes(variant.name) ? "Stopping…" : "Stop"}
                                            </Button>
                                        )
                                        : null}
                                    {variant.started || variant.working
                                        ? (
                                            <Button size="xs" fill="ghost" variant="secondary" disabled={full !== undefined} title={full ?? "Make a new variant with this setup and own text, to change one thing and compare. This variant stays as it is."} onClick={() => openForm({ kind: "copy", of: variant.name, draft: draftOf(variant, copyName(variant)) })}>
                                                Copy as new variant
                                            </Button>
                                        )
                                        : null}
                                    {variant.started && !variant.working
                                        ? (
                                            <Button size="xs" fill="ghost" variant="secondary" title="Run this variant again from the start, with the same setup and message. Its old copy, chat and numbers are thrown away." onClick={() => ask({ retry: variant.name })}>
                                                Retry
                                            </Button>
                                        )
                                        : null}
                                    {count > 1 && !variant.working
                                        ? (
                                            <Button size="xs" fill="ghost" variant="secondary" title="Remove this variant: its copy, chat and numbers." onClick={() => ask({ remove: variant.name })}>
                                                Remove
                                            </Button>
                                        )
                                        : null}
                                    {alone
                                        ? <Button size="xs" fill="ghost" variant="secondary" onClick={() => show({})}>Show all columns</Button>
                                        : count > 1
                                            ? <Button size="xs" fill="ghost" variant="secondary" onClick={() => show({ variant: variant.name })}>Full width</Button>
                                            : null}
                                </div>
                            </div>

                            <iframe
                                className="evals__frame"
                                title={`${variant.name}: its chat`}
                                src={columnAddress(variant.chatId)} />
                        </section>
                    ))}
                </div>
            </div>
        </div>
    );
}
