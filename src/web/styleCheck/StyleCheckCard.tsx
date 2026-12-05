import React from "react";

import { Button, UiIcon } from "../../view/ui";
import { type StyleChat, type StyleCheck } from "../../server/protocol";
import { bridge } from "../bridge";

/** Where a check stands. */
export type CheckState =
    | { state: "checking" }
    | { state: "done"; result: StyleCheck }
    | { state: "failed"; problem: string };

/** The card over the message box: the last check of the style. Nothing before the first one. */
export function StyleCheckCard({ style, check, offerProblem, onOffer, onOpen }: {
    style: StyleChat;
    check: CheckState | undefined;
    offerProblem: string | undefined;
    onOffer(): void;
    onOpen(): void;
}) {

    if (!check)
        return null;

    if (check.state === "checking")
        return <section className="eesha-style-check" aria-label="Style check"><p className="eesha-workspace-quiet">Checking style {style.id}…</p></section>;

    const by = <span className="eesha-style-check__by">Checked by Eesha Code. Not written by the AI.</span>;

    if (check.state === "failed")
        return (
            <section className="eesha-style-check eesha-style-check--bad" aria-label="Style check">
                <div className="eesha-style-check__head"><UiIcon name="failed" size="sm" /><strong>Could not check style {style.id}</strong>{by}</div>
                <p className="eesha-style-check__error">{check.problem}</p>
            </section>
        );

    const result = check.result;

    if (!result.loads)
        return (
            <section className="eesha-style-check eesha-style-check--bad" aria-label="Style check">
                <div className="eesha-style-check__head"><UiIcon name="failed" size="sm" /><strong>Style {style.id} does not load</strong>{by}</div>
                <p className="eesha-style-check__error">{result.problem}</p>
                <div className="eesha-style-check__actions">
                    <Button type="button" size="sm" variant="primary" onClick={() => bridge.toView({ type: "addText", text: `The style does not load. The check said: ${result.problem} Fix it.` })}>
                        Put the error in the box
                    </Button>
                    <Button type="button" size="sm" variant="secondary" fill="outline" onClick={onOpen}>Open style.yml</Button>
                </div>
            </section>
        );

    return (
        <section className="eesha-style-check" aria-label="Style check">
            <div className="eesha-style-check__head"><UiIcon name="passed" size="sm" /><strong>Style {style.id} loads</strong>{by}</div>
            <dl className="eesha-style-check__types">
                {result.types.map(type => (
                    <React.Fragment key={type.label}>
                        <dt>{type.label}</dt>
                        <dd>{type.phases.join(" → ")}</dd>
                    </React.Fragment>
                ))}
            </dl>
            {result.offered
                ? <p className="eesha-workspace-quiet">New spec offers it.</p>
                : (
                    <>
                        <p className="eesha-workspace-quiet">Not offered in New spec yet. Offer it in New spec adds {style.id} to sdd.styles in your settings.json.</p>
                        <div className="eesha-style-check__actions">
                            <Button type="button" size="sm" variant="primary" onClick={onOffer}>Offer it in New spec</Button>
                            <Button type="button" size="sm" variant="secondary" fill="outline" onClick={onOpen}>Open style.yml</Button>
                        </div>
                    </>
                )}
            {offerProblem ? <p className="eesha-new-spec-problem" role="alert">{offerProblem}</p> : null}
        </section>
    );
}
