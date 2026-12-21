import { workspaceKey } from "../../server/protocol";
import SettingsPage from "../SettingsPage";
import StartPage from "../StartPage";
import { StyleLine } from "../StyleCheck";
import WorkspacePage from "../WorkspacePage";
import { AgentHead } from "./AgentHead";
import { AgentMain } from "./AgentMain";
import { RestoreEditorRow } from "./RestoreEditorRow";
import { StagePage } from "./StagePage";
import { TwoSides } from "./TwoSides";
import { useApp } from "./context";
import { EditorColumn } from "./EditorColumn";

/*
 * The page right of the panel: Settings, a workspace page, the start
 * page, or a session - each with the editor beside it when a tab shows.
 */

export function WorkArea() {

    const {
        settings, page, workspacePage, workspaceEditorShown, stageAt, sddWorkspace, workspaceAt, workspaces, chats, chatsLoaded,
        newChat, setFolderWindow, setNewSpecIn, chatId, startEditorShown, aliases, headerPlace, setSearching, editorShown, styleShown,
        styleCheck, openStyleFile
    } = useApp();

    return (
        <div className="eesha-work">

            {settings
                ? (
                    <div className="eesha-page eesha-page--settings">
                        <main className="eesha-main eesha-scroll">
                            {/* `settings` is `page !== undefined` (pageAddress.ts). */}
                            <SettingsPage section={page!} />
                        </main>
                    </div>
                )
                : stageAt && sddWorkspace
                    ? (
                        <>
                            <RestoreEditorRow />

                            {/* A stage of a spec with no session yet, laid out as a session is. */}
                            <TwoSides editor={workspaceEditorShown} beside="session" className="eesha-agent">
                                <StagePage />
                            </TwoSides>
                        </>
                    )
                : workspacePage
                    ? (
                        // The workspace page takes the editor's place: it shows while no tab is open (or the editor is hidden).
                        <div className="eesha-stage">

                            {workspaceEditorShown ? <EditorColumn /> : null}

                            {/* Kept, hidden, while a tab shows, so it keeps what was typed in it. */}
                            <main className="eesha-main eesha-main--start eesha-workspace-main eesha-scroll" hidden={workspaceEditorShown}>
                                <WorkspacePage
                                    workspaceKey={workspaceAt ?? ""}
                                    workspaces={workspaces}
                                    chats={chats}
                                    loaded={chatsLoaded}
                                    onStart={(workspace, text, pick) => void newChat(workspace.folders[0], text, pick, workspaceKey(workspace), true)}
                                    onNextItem={workspace => setFolderWindow({ next: workspace })}
                                    onNewSpec={() => setNewSpecIn({})} />
                            </main>
                        </div>
                    )
                : !chatId
                    ? (
                        // The start page takes the editor's place: it shows while no tab is open (or the editor is hidden).
                        <div className="eesha-stage">

                            {startEditorShown ? <EditorColumn /> : null}

                            {/* Kept, hidden, while a tab shows, so it keeps what was typed in it. */}
                            <main className="eesha-main eesha-main--start eesha-scroll" hidden={startEditorShown}>
                                <StartPage
                                    chats={chats}
                                    loaded={chatsLoaded}
                                    aliases={aliases}
                                    workspaces={workspaces}
                                    {...(headerPlace.shown.workspace ? { headerWorkspace: headerPlace.shown.workspace } : {})}
                                    onStart={(folder, text, pick, workspace) => void newChat(folder, text, pick, workspace, true)}
                                    onSearch={() => setSearching(true)}
                                    onAddFolder={() => setFolderWindow({})} />
                            </main>
                        </div>
                    )
                    : (
                        <>
                            <RestoreEditorRow />

                            <TwoSides editor={editorShown} beside="chat" className="eesha-agent">
                                <AgentHead />
                                {styleShown
                                    ? (
                                        <StyleLine
                                            style={styleShown}
                                            checking={styleCheck.check?.state === "checking"}
                                            onOpen={openStyleFile}
                                            onCheck={() => void styleCheck.run()} />
                                    )
                                    : null}
                                <main className="eesha-main"><AgentMain /></main>
                            </TwoSides>
                        </>
                    )}
        </div>
    );
}
