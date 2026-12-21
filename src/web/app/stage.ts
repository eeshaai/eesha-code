import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ChatInfo, SpecPhaseView, SpecWidgetView } from "../../server/protocol";
import { bridge } from "../bridge";
import type { EditorTab, TabWhat } from "../editorTabs";
import type { SpecInAddress } from "../pageRoute";
import { specKeyOf } from "./carried";
import { readSpecFacts, shownFile, shownStage, specFileTab, stageOfPhase } from "./specFile";

/*
 * The spec the page is about - a phase chat's, or a stage's with no
 * session yet - and the facts of it that the
 * session's head, its menu and the line over the message box show. Read
 * once here, so they all say the same.
 */

/** What the spec's own page says that can move the facts. */
const MOVES = new Set(["spec", "notes", "document"]);

export interface PageSpec {

    /** Its workspace, by key. */
    workspace: string;

    spec: string;

    folder?: string;

    /** The stage on screen. Absent on a page whose address names the spec only: it goes on to a stage. */
    stage?: string;
}

/** The spec's facts, read again when a spec changes. */
function useSpecFacts(spec: PageSpec | undefined, running: boolean): { facts?: SpecWidgetView; problem?: string } {

    const key = spec ? specKeyOf(spec) : undefined;
    const [read, setRead] = useState<{ key: string; facts?: SpecWidgetView; problem?: string } | undefined>();

    useEffect(() => {

        if (!spec || !key)
            return;

        let live = true;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const ask = () => void readSpecFacts(spec.workspace, spec)
            .then(facts => { if (live) setRead({ key, facts }); })
            .catch((error: Error) => { if (live) setRead(now => now?.key === key && now.facts ? now : { key, problem: error.message }); });

        // Several changes in a row are one read.
        const again = () => {

            clearTimeout(timer);
            timer = setTimeout(ask, 300);
        };

        ask();

        const off = bridge.onPage(message => {

            if (message.type === "eesha.specsChanged" || message.type === "eesha.hello")
                return again();

            if (message.type === "eesha.sdd" && message.workspace === spec.workspace && message.spec === spec.spec && (message.folder ?? "") === (spec.folder ?? "")) {

                const said = message.message as { type?: unknown } | null;

                if (typeof said?.type === "string" && MOVES.has(said.type))
                    again();
            }
        });

        return () => { live = false; clearTimeout(timer); off(); };

        // `running`: the session's turn ended, so its file may be there now.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, running]);

    return read && read.key === key ? read : {};
}

export function useStage(p: {
    chat: ChatInfo | undefined;
    chatOn: boolean;
    running: boolean;

    /** The key of the page's workspace. */
    workspace: string | undefined;

    /** The spec the session on screen was made for. */
    lineTab: SpecInAddress | undefined;

    /** A stage's own page: the spec and the stage in the address. */
    stageAt: SpecInAddress | undefined;

    /** The tabs came back with a reload of this page: none opens by itself. */
    tabsRestored: boolean;

    editorShown: boolean;
    activeTab: EditorTab | undefined;
    open: (what: TabWhat, title: string, tip: string, keep: boolean) => void;
}) {

    const { chat, chatOn, running, workspace, lineTab, stageAt, tabsRestored, editorShown, activeTab, open } = p;

    const stage = stageAt ? stageAt.stage : chatOn && chat?.spec ? stageOfPhase(chat.spec.phase) : undefined;
    const from = stageAt ?? lineTab;

    const pageSpec = useMemo((): PageSpec | undefined => workspace && from
        ? { workspace, spec: from.spec, ...(from.folder ? { folder: from.folder } : {}), ...(stage ? { stage } : {}) }
        : undefined, [workspace, from?.spec, from?.folder, stage]);

    const { facts, problem } = useSpecFacts(pageSpec, running);

    const stageNow: SpecPhaseView | undefined = stage && facts ? shownStage(facts.phases, stage) : undefined;
    const stageFile = stageNow ? shownFile(stageNow) : undefined;

    /** Opens the stage's file, or one of its views, as a tab. */
    const openStageTab = useCallback((phase: SpecPhaseView, view?: { id: string; label: string }): void => {

        if (!pageSpec)
            return;

        const tab = specFileTab(pageSpec.workspace, pageSpec, phase, view);

        open(tab.what, tab.title, tab.tip, true);

    }, [pageSpec, open]);

    /** The stage as last seen here, and whether its file was there. */
    const seen = useRef<{ stage: string; file?: string } | undefined>(undefined);

    // The stage's file opens with the stage, and by itself when the agent
    // writes it. Closed by hand, it stays closed.
    useEffect(() => {

        if (!stage || !stageNow)
            return;

        const before = seen.current;

        seen.current = { stage, ...(stageFile ? { file: stageFile } : {}) };

        const first = before?.stage !== stage;

        if (stageFile && (first ? !tabsRestored : !before?.file))
            openStageTab(stageNow);

    }, [stage, stageNow, stageFile, tabsRestored, openStageTab]);

    const front = editorShown ? activeTab?.what : undefined;

    /** The stage's own file is the tab in front. */
    const stageFileShown = front?.kind === "spec" && pageSpec !== undefined && specKeyOf(front) === specKeyOf(pageSpec) && front.phase === stageNow?.id && !front.view;

    /** Where the open plan draws its Start and Stop buttons: in the session, not over the plan. */
    const [controlsBody, setControlsBody] = useState<HTMLElement | null>(null);

    return { pageSpec, specFacts: facts, specProblem: problem, stageNow, stageFile, stageFileShown, openStageTab, controlsBody, setControlsBody };
}
