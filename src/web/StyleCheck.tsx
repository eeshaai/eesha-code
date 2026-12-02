import React, { useCallback, useEffect, useRef, useState } from "react";

import { Button, UiIcon } from "../view/ui";
import { API, type StyleChat, type StyleCheck } from "../server/protocol";
import { bridge } from "./bridge";
import { styleFolderLabel } from "./widgets/styleChat";

/*
 * A chat that writes a style (Write a style with AI): the line over the
 * chat that names the style, and the card over the message box that says
 * whether the style loads. Eesha Code draws both; the AI writes neither.
 *
 * The style is checked after each turn that changed a file in its
 * folder, and on Check now. The check is the one New spec makes when it
 * reads the style.
 */

/** Where a check stands. */
type CheckState =
    | { state: "checking" }
    | { state: "done"; result: StyleCheck }
    | { state: "failed"; problem: string };

/**
 * Checks the style after each turn that changed a file in its folder:
 * `changes` (see `styleChanges`) is new, and no turn is running. `run`
 * checks now.
 */
export function useStyleCheck(style: StyleChat | undefined, running: boolean, changes: string) {

    const [check, setCheck] = useState<CheckState | undefined>();
    const [offerProblem, setOfferProblem] = useState<string | undefined>();
    const checkedFor = useRef("");

    const run = useCallback(async () => {

        if (!style)
            return;

        setCheck({ state: "checking" });
        setOfferProblem(undefined);

        try {

            // A 4xx answer is `{ problem }` only: no workspace, or no style named.
            const result = await bridge.request<StyleCheck | { problem?: string }>(API.sddCheckStyle, { workspace: style.workspace, style: style.id });

            setCheck("loads" in result ? { state: "done", result } : { state: "failed", problem: result.problem ?? "The server sent no answer." });

        } catch (error) {

            setCheck({ state: "failed", problem: `Could not reach the server: ${(error as Error).message}` });
        }
    }, [style]);

    // Another chat, or another style: nothing is checked yet.
    useEffect(() => {

        setCheck(undefined);
        setOfferProblem(undefined);
        checkedFor.current = "";

    }, [style?.id, style?.folder]);

    useEffect(() => {

        if (!style || running || !changes || changes === checkedFor.current)
            return;

        checkedFor.current = changes;

        void run();

    }, [style, running, changes, run]);

    const offer = useCallback(async () => {

        if (!style)
            return;

        setOfferProblem(undefined);

        const answer = await bridge.request<{ ok?: true; problem?: string }>(API.sddOfferStyle, { workspace: style.workspace, style: style.id })
            .catch((error: Error) => ({ problem: `Could not reach the server: ${error.message}` }));

        if (answer.problem)
            return setOfferProblem(answer.problem);

        await run();
    }, [style, run]);

    return { check, offerProblem, run, offer };
}

/** The line over the chat: which style it writes, with Open style.yml and Check now. */
export function StyleLine({ style, checking, onOpen, onCheck }: {
    style: StyleChat;
    checking: boolean;
    onOpen(): void;
    onCheck(): void;
}) {

    return (
        <div className="eesha-phase-line">
            <UiIcon name="edit" size="sm" />
            <span className="eesha-phase-line__text" title={style.folder}>
                Writing style <strong>{style.id}</strong> in {styleFolderLabel(style.folder)}
            </span>
            <Button type="button" size="sm" variant="secondary" fill="outline" onClick={onOpen}>Open style.yml</Button>
            <Button type="button" size="sm" variant="secondary" fill="outline" disabled={checking} onClick={onCheck}>Check now</Button>
        </div>
    );
}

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
