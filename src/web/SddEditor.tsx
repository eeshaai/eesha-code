import React, { useEffect, useMemo, useState } from "react";

import SddSpecView from "../sdd/view/SddSpecView";
import { setSddHost } from "../sdd/view/host";
import { SpecPageContext, type SpecPageExtras } from "../sdd/view/specPage";
import { Button, PopoverDefaults } from "../view/ui";
import type { LogEntry } from "../view/templates/logEntry";
import { sddLine, specLine, type SpecShown } from "./sddLine";

/*
 * One file of a spec as an editor tab: the document a stage writes, or
 * for the implementation the plan it works from. `view`: the stage's
 * prompt, the wave graph or a plugin's page in its place. The stage's
 * conversation is not here: it is the stage's session, beside the tab,
 * which also has the ⋯ menu that opens those views (app/StageParts.tsx).
 * Its line to the server is sddLine.ts, set here once when this file
 * loads.
 *
 * Only the tab in front is drawn. Brought to the front again, it opens
 * its spec on the server again and draws from what the server sends.
 */
setSddHost(sddLine);

export default function SddEditor({ spec, phase, view, controls, head, away, onStage, onLog }: {
    spec: SpecShown;

    /** The stage whose file this is. */
    phase: string;

    view?: string;

    /** Where the session shows the plan's Start and Stop buttons. Nothing: they show over the plan. */
    controls: HTMLElement | null;

    /** Places in the tab's top bar for the document's buttons. Absent for a view: it has no top bar. */
    head?: SpecPageExtras["head"];

    /** The tab shows the file or a diff now, not the document. */
    away?: boolean;

    /** Opens another stage's file: a reference to it was clicked in this one. */
    onStage(phase: string): void;

    /** The spec's own log lines, for the drawer's Logs tab. */
    onLog(entries: LogEntry[]): void;
}) {

    const id = JSON.stringify([spec.workspace, spec.spec, spec.folder ?? ""]);

    /** Bumped by "Show it here instead", which opens the spec here again. */
    const [round, setRound] = useState(0);

    /** What the line said of this spec: nothing yet, why it did not open, or that another browser tab took it. */
    const [state, setState] = useState<{ at: string; problem?: string; moved?: boolean } | undefined>();

    const at = `${id}#${round}`;

    const extras = useMemo((): SpecPageExtras => ({ phase, ...(view ? { view } : {}), controls, ...(head ? { head } : {}), ...(away ? { away } : {}), onStage, onLog }), [phase, view, controls, head, away, onStage, onLog]);

    useEffect(() => {

        specLine.show(spec, {
            problem: text => setState({ at, problem: text }),
            moved: () => setState({ at, moved: true })
        });

        setState({ at });

        return () => specLine.show(undefined);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [at]);

    // Drawn only once the line shows this spec, so the view reads its own page state.
    if (state?.at !== at)
        return null;

    if (state.moved)
        return (
            <div className="eesha-spec-tab">
                <div className="eesha-gone">
                    <h2>This spec is open in another tab</h2>
                    <p>A spec is shown in one browser tab at a time, and it was opened in another one.</p>
                    <Button variant="primary" onClick={() => setRound(now => now + 1)}>Show it here instead</Button>
                </div>
            </div>
        );

    if (state.problem !== undefined)
        return (
            <div className="eesha-spec-tab">
                <div className="eesha-gone">
                    <h2>That spec is not here</h2>
                    <p>{state.problem}</p>
                </div>
            </div>
        );

    return (
        <div className="eesha-spec-tab">
            <PopoverDefaults compactBelow={false}>
                <SpecPageContext.Provider value={extras}>
                    <SddSpecView key={at} />
                </SpecPageContext.Provider>
            </PopoverDefaults>
        </div>
    );
}
