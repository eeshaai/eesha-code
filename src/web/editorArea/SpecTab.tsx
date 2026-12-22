import { useEffect, useState } from "react";

// Part of page.js, not loaded later: a part loaded later brings its styles
// in a file of its own, which the page does not load.
import SddEditor from "../SddEditor";
import { readSpecFacts } from "../app/specFile";
import type { TabWhat } from "../editorTabs";
import { FileTab } from "./FileTab";
import type { TabHelp } from "./shared";

/**
 * A file of a spec, or a view of one stage (its prompt, the wave graph, a
 * plugin's page). The file is the ordinary file tab, so a spec's document
 * and any other Markdown file have one top bar. A view has no top bar, and
 * neither has a stage whose file is not known. Drawn again each time it
 * comes to the front.
 */
export function SpecTab({ what, help }: { what: Extract<TabWhat, { kind: "spec" }>; help: TabHelp }) {

    const folder = what.folder ? { folder: what.folder } : {};

    /** The file's full path. `undefined`: being asked. `null`: there is none to show. */
    const [path, setPath] = useState<string | null | undefined>(what.view ? null : undefined);

    useEffect(() => {

        if (what.view)
            return;

        let live = true;

        readSpecFacts(what.workspace, { spec: what.spec, ...folder })
            .then(facts => { if (live) setPath(facts.phases.find(one => one.id === what.phase)?.path ?? null); })
            .catch(() => { if (live) setPath(null); });

        return () => { live = false; };

    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const { onSpecPath } = help;

    useEffect(() => {

        onSpecPath(path ?? undefined);

        return () => onSpecPath(undefined);

    }, [path, onSpecPath]);

    if (path === undefined)
        return null;

    if (path !== null)
        return <FileTab path={path} help={{ ...help, workspace: what.workspace }} spec={{ spec: what.spec, ...folder, phase: what.phase }} />;

    return (
        <SddEditor
            spec={{ workspace: what.workspace, spec: what.spec, ...folder }}
            phase={what.phase}
            view={what.view}
            controls={help.specControls}
            onStage={phase => help.onSpecStage(what, phase)}
            onLog={help.onSpecLog} />
    );
}
