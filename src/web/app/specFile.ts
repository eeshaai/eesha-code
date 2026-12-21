import { API, type SpecPhaseView, type SpecWidgetView } from "../../server/protocol";
import { bridge } from "../bridge";
import type { TabWhat } from "../editorTabs";
import type { SpecInAddress } from "../pageRoute";

/*
 * A spec's files as tabs: which file a stage has, and what its tab is
 * called.
 */

/** The spec's stages and files now, as the server reads them. */
export function readSpecFacts(workspace: string, spec: SpecInAddress): Promise<SpecWidgetView> {

    return bridge.request<SpecWidgetView>(API.sddWidget, { workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) })
        .then(answer => {

            if (answer.problem || !Array.isArray(answer.phases))
                throw new Error(answer.problem ?? "The server sent no stages.");

            return answer;
        });
}

/** The stage a session's phase is: `implement@wave:2` is `implement`. */
export function stageOfPhase(phase: string): string {

    const at = phase.indexOf("@");

    return at < 0 ? phase : phase.slice(0, at);
}

/** The implementation: it works from the plan, and writes no file of its own. */
export function isWork(phase: SpecPhaseView): boolean {

    return phase.plan === true && !phase.written;
}

/**
 * The stage a phase belongs to on screen: its own, or the stage before it
 * for an implementation the style does not list - its plan's stage does
 * that work.
 */
export function shownStage(phases: readonly SpecPhaseView[], id: string): SpecPhaseView | undefined {

    const at = phases.findIndex(one => one.id === id);

    return phases[at]?.hidden ? phases[at - 1] : phases[at];
}

/** The file a stage's tab shows, when it is there: the one it writes, or the plan it works from. */
export function shownFile(phase: SpecPhaseView): string | undefined {

    return phase.written || isWork(phase) ? phase.file : undefined;
}

/** The last document written - what a spec opens with when no stage is asked for. */
export function lastWritten(phases: readonly SpecPhaseView[]): SpecPhaseView | undefined {

    return [...phases].reverse().find(one => one.written);
}

/** A stage's file, or one of its views, as a tab: what it is, its name and its hover text. `label`: a view's own name. */
export function specFileTab(workspace: string, spec: SpecInAddress, phase: SpecPhaseView, view?: { id: string; label: string }): { what: TabWhat; title: string; tip: string } {

    const at = `spec ${spec.spec}${spec.folder ? ` in ${spec.folder}` : ""}`;
    const what: TabWhat = { kind: "spec", workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}), phase: phase.id, ...(view ? { view: view.id } : {}) };

    if (view)
        return { what, title: view.id === "prompt" ? `Prompt · ${phase.label} · ${spec.spec}` : `${view.label} · ${spec.spec}`, tip: `${view.label} of ${at}` };

    // Tasks and Implementation both show the plan's file: the second one says what it is.
    return { what, title: `${phase.file} · ${spec.spec}${isWork(phase) ? ` (${phase.label})` : ""}`, tip: `${phase.file} of ${at}` };
}
