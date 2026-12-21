import ChangesTab from "../ChangesTab";
import type { EditorTab } from "../editorTabs";
// Part of page.js, not loaded later: a part loaded later brings its styles
// in a file of its own, which the page does not load.
import SddEditor from "../SddEditor";
import type { TabHelp } from "./shared";
import { ToolTab } from "./ToolTab";
import { DesignTab } from "./DesignTab";
import { FileTab } from "./FileTab";
import { GitTab } from "./GitTab";
import { MergeTab } from "./MergeTab";
import { TurnTab } from "./TurnTab";

export function TabBody({ tab, help }: { tab: EditorTab; help: TabHelp }) {

    const what = tab.what;

    if (what.kind === "tool")
        return <ToolTab tab={tab} what={what} help={help} />;

    if (what.kind === "file")
        return <FileTab path={what.path} help={help} />;

    if (what.kind === "design")
        return <DesignTab key={tab.id} path={what.path} asked={what.asked} help={help} />;

    if (what.kind === "git")
        return <GitTab root={what.root} ask={what.ask} help={help} />;

    if (what.kind === "changes")
        return <ChangesTab what={what} help={help} />;

    if (what.kind === "merge")
        return <MergeTab what={what} help={help} />;

    // A file of a spec, or a view of one stage. Drawn again each time it comes to the front.
    if (what.kind === "spec")
        return <SddEditor spec={{ workspace: what.workspace, spec: what.spec, ...(what.folder ? { folder: what.folder } : {}) }} phase={what.phase} view={what.view} controls={help.specControls} onStage={phase => help.onSpecStage(what, phase)} onLog={help.onSpecLog} />;

    return <TurnTab tab={tab} diff={what.diff} help={help} />;
}
