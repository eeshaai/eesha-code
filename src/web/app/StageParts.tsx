import { mainFolderOf } from "../../server/protocol";
import { Button, type MenuEntry, UiIcon } from "../../view/ui";
import { folderName } from "../chatGroups";
import { goTo } from "../pageRoute";
import { useApp } from "./context";
import { isWork, shownFile } from "./specFile";
import { stageHref } from "./stageLinks";

/*
 * What a session of a spec and a stage with no session yet both show: the
 * path at the top, the button that brings the stage's file back, the
 * spec's part of the ⋯ menu, and the line that leads to the next stage.
 */

/** "checkout / orders-api / Design" - the spec, the repo it is in, and the stage. */
export function StagePath() {

    const { pageSpec, stageNow, sddWorkspace, aliases } = useApp();

    if (!pageSpec?.stage)
        return null;

    const folder = pageSpec.folder ?? (sddWorkspace ? mainFolderOf(sddWorkspace) : undefined);
    const path = [pageSpec.spec, ...(folder ? [folderName(folder, aliases)] : []), stageNow?.label ?? pageSpec.stage].join(" / ");

    return <span className="eesha-agent__path" title={path}>{path}</span>;
}

/** "Open design.md", while the stage's file is there and not the tab in front: closed, hidden or behind another tab. */
export function StageFileButton() {

    const { stageNow, stageFile, stageFileShown, openStageTab } = useApp();

    return stageNow && stageFile && !stageFileShown
        ? <Button type="button" size="sm" variant="secondary" fill="outline" title={`Open ${stageFile} in the editor area`} onClick={() => openStageTab(stageNow)}><UiIcon name="file" size="xs" /> Open {stageFile}</Button>
        : null;
}

/** The spec's items of the ⋯ menu: every file it has - another stage's opens without leaving the session - then the stage's prompt, the plan's wave graph and a plugin's pages. Each opens as a tab. */
export function useStageMenu(): MenuEntry[] {

    const { pageSpec, specFacts, stageNow, openStageTab } = useApp();

    if (!pageSpec?.stage || !specFacts || !stageNow)
        return [];

    const work = specFacts.waves ? specFacts.phases.find(isWork) : undefined;

    // The implementation shows the plan, once its turn has come.
    const files = specFacts.phases.filter(phase => !phase.hidden && shownFile(phase) && !(isWork(phase) && phase.status === "upcoming"));

    return [
        ...files.map(phase => ({ label: `Open ${phase.file}${isWork(phase) ? ` (${phase.label})` : ""}`, icon: "file" as const, onSelect: () => openStageTab(phase) })),
        ...(files.length ? ["divider" as const] : []),
        ...(stageNow.prompt ? [{ label: "Prompt", icon: "file" as const, onSelect: () => openStageTab(stageNow, { id: "prompt", label: "Prompt" }) }] : []),
        ...(work ? [{ label: "Wave graph", icon: "next-step" as const, onSelect: () => openStageTab(work, { id: "waves", label: "Wave graph" }) }] : []),
        ...(specFacts.pages ?? []).map(page => ({ label: page.label, icon: "file" as const, onSelect: () => openStageTab(stageNow, { id: `plugin:${page.ref}`, label: page.label }) }))
    ];
}

/**
 * Over the message box of a stage's session, once the stage is done and
 * nothing of the spec runs: what comes next, and the button that goes
 * there. For the implementation: where the open plan draws its Start and
 * Stop buttons.
 */
export function NextStage() {

    const { pageSpec, specFacts, stageNow, chat, chats, running, setControlsBody } = useApp();

    if (!pageSpec?.stage || !specFacts || !stageNow)
        return null;

    if (stageNow.plan)
        return <PlanControls bodyRef={setControlsBody} />;

    const next = specFacts.next;
    const waits = chats.some(row => row.chatId === chat?.chatId && row.waiting !== undefined);

    if (!next || next.id === stageNow.id || stageNow.status !== "done" || running || waits || specFacts.working || specFacts.waiting)
        return null;

    return (
        <div className="eesha-next-stage" role="status">
            <span className="eesha-next-stage__text">
                {stageNow.label} is done. {next.blocked ? `${next.label} cannot start yet: ${next.blocked}` : `${next.label} is next.`}
            </span>
            <Button type="button" size="sm" variant="primary" onClick={() => goTo(stageHref(chats, pageSpec, next.id, specFacts.phases))}>Go to {next.label}</Button>
        </div>
    );
}

/** Where the plan's Start and Stop buttons go. The plan's tab draws them, so with that tab not in front there is a button to show it - until every task is done. */
export function PlanControls({ bodyRef }: { bodyRef: (body: HTMLElement | null) => void }) {

    const { stageNow, stageFileShown, openStageTab } = useApp();

    return stageFileShown
        ? <div className="eesha-next-stage eesha-next-stage--plan" ref={bodyRef} />
        : stageNow?.status === "done" ? null : (
            <div className="eesha-next-stage">
                <span className="eesha-next-stage__text">The tasks are started from {stageNow?.file ?? "the plan"}.</span>
                {stageNow ? <Button type="button" size="sm" variant="secondary" fill="outline" onClick={() => openStageTab(stageNow)}>Open {stageNow.file}</Button> : null}
            </div>
        );
}

