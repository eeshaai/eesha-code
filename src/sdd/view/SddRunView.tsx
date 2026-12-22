/*
 * The SDD run view - one file of a spec in an editor tab. Its work is
 * split into parts, one per file, called one after another in this order:
 *
 *   runState.tsx        the stage shown, Doc tab modes, notes, links
 *   implementState.tsx  tasks, chats, lanes, waves, questions
 *   docEditing.tsx      editing blocks and the prompt, adding notes, links in a doc
 *   docParts.tsx        renderers, rails, buttons, task rows
 *   phaseTabs.tsx       each view drawn, Run till here
 *
 * Small shared pieces are in runViewHelpers.tsx. This file only puts
 * the view and its tools on the page.
 */

import { useContext, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";

import PhasePanel from "../../view/PhasePanel";
import { SddViewProps } from "../../view/templates/TemplateRunView";
import { useRunState } from "./runState";
import { useImplementState } from "./implementState";
import { useDocEditing } from "./docEditing";
import { useDocParts } from "./docParts";
import { usePhaseTabs } from "./phaseTabs";
import { lensDocOf } from "./runViewHelpers";
import { SpecPageContext } from "./specPage";
import { specLogEntries } from "./specLog";

/**
 * One stage of a spec: the document it writes, or for the implementation
 * the plan it works from. `view` of the page (specPage.ts) puts the
 * stage's prompt, the wave graph or a plugin's page in its place. The
 * stage's conversation is its session, beside the tab, which also says
 * what comes next and starts the next stage.
 *
 * The plan is the one file with a button of its own: Start for its
 * tasks, and while they run, what runs and Stop. The session gives it a
 * place (`controls`); with none, it is over the plan.
 *
 * Everything shown comes from the style and the disk. Stages and their
 * artifacts arrive in the SpecState message, so a stage added to
 * style.yml appears here with no code change.
 */
export default function SddRunView(props: SddViewProps) {

    const runState = useRunState(props);
    const implementState = useImplementState(runState);
    const docEditing = useDocEditing({ ...runState, ...implementState });
    const docParts = useDocParts({ ...runState, ...implementState, ...docEditing });
    const phaseTabs = usePhaseTabs({ ...runState, ...implementState, ...docEditing, ...docParts });

    const {
        widths, saveWidths, current, setTab, shownTab, full, card, primary, metaChip, tabs, tillDialog, position, isRunning, specStages, planStage,
        implementing, yourTurn, docHead, docStage
    } = { ...runState, ...implementState, ...docEditing, ...docParts, ...phaseTabs };

    const { onLog, controls, head } = useContext(SpecPageContext);

    // The spec's own lines show in the drawer's Logs tab, with the chat's.
    const specLog = useMemo(() => specLogEntries(props.title, props.specStages, props.logsByTask), [props.title, props.specStages, props.logsByTask]);

    useEffect(() => onLog?.(specLog), [onLog, specLog]);

    // The plan's tab: the implementation's, or the stage that is both when the style has no separate one.
    const onPlan = planStage !== undefined && current !== undefined
        && (current.name === planStage.name || (planStage.hidden === true && lensDocOf(specStages, planStage.name)?.name === current.name));

    // A stage before it is started from that stage's own session.
    const planButton = onPlan && primary && (isRunning ? implementing || yourTurn !== undefined : !position)
        ? <div className="sdd-view__plan-button">{primary}</div>
        : undefined;

    return (
        <>
            <PhasePanel
                className={"sdd-view" + (full ? " phase-panel--full" : "")}
                card={card || (planButton && !controls) ? <>{card}{controls ? null : planButton}</> : undefined}
                tabs={tabs}
                activeTab={shownTab}
                onTab={setTab}
                widths={widths}
                onWidths={saveWidths}
                footer={!head}
                footerEnd={metaChip ?? undefined} />

            {shownTab === "doc" && docStage?.exists ? docHead : null}

            {controls && planButton ? createPortal(planButton, controls) : null}

            {tillDialog}
        </>
    );
}
