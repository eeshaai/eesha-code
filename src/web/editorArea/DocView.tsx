import { useCallback, useEffect, useMemo, useState } from "react";

import SddRunView from "../../sdd/view/SddRunView";
import { SpecPageContext, type SpecPageExtras } from "../../sdd/view/specPage";
import type { SpecStage } from "../../shared/runMessages";
import { PluginBridge } from "../../view/pluginBridge";
import { PopoverDefaults } from "../../view/ui";
import { API, type SpecOfFileView } from "../../server/protocol";
import { bridge } from "../bridge";
import { useFileChanged } from "../fileWatch";
import SddEditor from "../SddEditor";
import { readFile, type TabHelp } from "./shared";

/*
 * The Doc view of a Markdown file tab: one view for every Markdown file.
 *
 * 1. A file that is a spec's stage document shows with the spec's own
 *    view (SddEditor.tsx), with all of the spec's parts: review notes,
 *    what changed, citations, the plan's tasks.
 * 2. Any other Markdown file shows with the same view, fed from the file
 *    itself (`plain`): the outline, editing the whole file or one block,
 *    and saving. Nothing that only a spec has.
 *
 * Either way the file is read again when it changes on disk.
 */

/** Nothing for a plain file to do: it has no stage to run. */
const NOTHING = (): void => undefined;

const NO_LINES = {};

/** Which spec's stage writes this file, asked of the server. `undefined` while it is asked. */
function useSpecOfFile(workspace: string | undefined, path: string, known: SpecOfFileView | undefined): SpecOfFileView | undefined {

    const [read, setRead] = useState<{ key: string; view: SpecOfFileView }>();
    const key = `${workspace ?? ""}\n${path}`;

    useEffect(() => {

        if (known)
            return;

        if (!workspace) {

            setRead({ key, view: {} });

            return;
        }

        let live = true;

        bridge.request<SpecOfFileView>(API.sddFileSpec, { workspace, path })
            .then(answer => { if (live) setRead({ key, view: answer.problem ? {} : answer }); })
            .catch(() => { if (live) setRead({ key, view: {} }); });

        return () => { live = false; };

    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

    return known ?? (read?.key === key ? read.view : undefined);
}

interface DocViewProps {

    path: string;

    help: TabHelp;

    /** Places in the tab's top bar for the document's buttons. */
    head: NonNullable<SpecPageExtras["head"]>;

    /** The tab shows the file or a diff now, not the document. */
    away: boolean;
}

/** `known`: the spec and stage the file is of, when the tab was opened as a spec's. */
export function DocView({ path, help, head, away, known }: DocViewProps & { known?: SpecOfFileView }) {

    const spec = useSpecOfFile(help.workspace, path, known);

    if (!spec)
        return <p className="eesha-md-preview-problem">Reading the file…</p>;

    if (spec.spec && spec.phase && help.workspace) {

        const what = { kind: "spec" as const, workspace: help.workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}), phase: spec.phase };

        return (
            <SddEditor
                spec={{ workspace: help.workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) }}
                phase={spec.phase}
                controls={help.specControls}
                head={head}
                away={away}
                onStage={phase => help.onSpecStage(what, phase)}
                onLog={help.onSpecLog} />
        );
    }

    return <PlainDoc path={path} help={help} head={head} away={away} />;
}

/** A Markdown file that is no spec's, in the spec's view. */
function PlainDoc({ path, help, head, away }: DocViewProps) {

    const [text, setText] = useState<string>();
    const [problem, setProblem] = useState<string>();

    const read = useCallback(() => {

        readFile(path).then(
            next => { setText(next); setProblem(undefined); },
            (error: Error) => setProblem(error.message));

    }, [path]);

    useEffect(read, [read]);

    // Changed on disk: read again. Unsaved edits are the view's own draft, so they stay.
    useFileChanged(path, read);

    const save = useCallback((file: string, content: string) => {

        void bridge.request(API.saveFile, bridge.viewBody({ path: file, text: content }))
            .then(answer => answer.problem ? help.say(answer.problem) : read())
            .catch(() => help.say(`Could not save ${name(path)}: the server did not answer.`));

    }, [help, path, read]);

    const stage = useMemo((): SpecStage => ({ name: "doc", label: name(path), artifact: path, exists: true }), [path]);
    const stages = useMemo(() => [stage], [stage]);
    const documents = useMemo(() => text === undefined ? {} : { [path]: text }, [path, text]);
    const baselines = useMemo(() => ({ [path]: null }), [path]);
    const pluginBridge = useMemo(() => new PluginBridge(NOTHING), []);
    const extras = useMemo((): SpecPageExtras => ({ phase: "doc", plain: true, head, away }), [head, away]);

    if (problem)
        return <p className="eesha-md-preview-problem" role="alert">{problem}</p>;

    if (text === undefined)
        return <p className="eesha-md-preview-problem">Reading the file…</p>;

    return (
        <div className="eesha-spec-tab">
            <PopoverDefaults compactBelow={false}>
                <SpecPageContext.Provider value={extras}>
                    <SddRunView
                        title={name(path)}
                        specStages={stages}
                        documents={documents}
                        isRunning={false}
                        taskStatuses={NO_LINES}
                        logsByTask={NO_LINES}
                        taskSessions={[]}
                        requestDocument={read}
                        saveDocument={save}
                        decide={NOTHING}
                        startPhase={NOTHING}
                        startTasks={NOTHING}
                        runCommand={NOTHING}
                        runWorkflow={NOTHING}
                        workflows={[]}
                        queuedTasks={[]}
                        openSession={NOTHING}
                        openFile={file => help.onOpen({ kind: "file", path: file }, true)}
                        notes={[]}
                        saveNotes={NOTHING}
                        baselines={baselines}
                        requestBaseline={NOTHING}
                        pluginApps={[]}
                        pluginSandboxed
                        pluginBridge={pluginBridge} />
                </SpecPageContext.Provider>
            </PopoverDefaults>
        </div>
    );
}

/** The file's name, from its full path. */
function name(path: string): string {

    return path.split(/[\\/]/).pop() || path;
}
