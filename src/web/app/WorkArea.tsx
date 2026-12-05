import { SidePanel } from "../../view/ui";
import { workspaceKey } from "../../server/protocol";
import SettingsPage from "../SettingsPage";
import StartPage from "../StartPage";
import { CHAT_MAX, CHAT_MIN } from "../sideState";
import { StyleLine } from "../StyleCheck";
import WorkspacePage from "../WorkspacePage";
import { AgentDrawer } from "./AgentDrawer";
import { AgentHead } from "./AgentHead";
import { AgentMain } from "./AgentMain";
import { RestoreEditorRow } from "./RestoreEditorRow";
import { useApp } from "./context";
import { EditorColumn } from "./EditorColumn";

/*
 * The page right of the panel: Settings, a workspace page, the start
 * page, or a session - each with the editor beside it when a tab shows.
 */

export function WorkArea() {

    const {
        settings, page, workspacePage, workspaceEditorShown, specBesidePage, widths, besideHidden, setWidths, workspaceAt, workspaces, chats, chatsLoaded,
        newChat, specAction, setFolderWindow, setNewSpecIn, chatId, startEditorShown, aliases, headerPlace, setSearching, editorShown, styleShown,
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
                : workspacePage
                    ? (
                        <>
                            {/*
                              * The workspace page takes the editor's place: it shows while no tab is open (or
                              * the editor is hidden). A spec tab in front keeps the spec's pane on the right,
                              * at the chat's width: its box sends to the spec.
                              */}
                            <div className="eesha-stage">

                                {workspaceEditorShown ? <EditorColumn {...(specBesidePage ? { beside: "workspace page" } : {})} /> : null}

                                {/* One element whether it shows or not, so it keeps what was typed in it. */}
                                <SidePanel
                                    width={widths.chat}
                                    min={CHAT_MIN}
                                    max={CHAT_MAX}
                                    edge="left"
                                    label="Width of the workspace page"
                                    className={`eesha-chat${workspaceEditorShown ? "" : " eesha-chat--fill"}`}
                                    hidden={workspaceEditorShown && (besideHidden || !specBesidePage)}
                                    onWidth={chat => setWidths(current => ({ ...current, chat }))}>
                                    <main className="eesha-main eesha-main--start eesha-workspace-main eesha-scroll">
                                        <WorkspacePage
                                            workspaceKey={workspaceAt ?? ""}
                                            workspaces={workspaces}
                                            chats={chats}
                                            loaded={chatsLoaded}
                                            besideSpec={specBesidePage}
                                            onStart={(workspace, text, pick) => void newChat(workspace.folders[0], text, pick, workspaceKey(workspace), true)}
                                            onSpecSend={(spec, text) => specAction(spec.spec, "next", false, text)}
                                            onNextItem={workspace => setFolderWindow({ next: workspace })}
                                            onNewSpec={() => setNewSpecIn({})} />
                                    </main>
                                </SidePanel>
                            </div>
                        </>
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

                            {/* The editor in the middle, the agent pane on the right at its own width. */}
                            <div className="eesha-stage">

                                {editorShown ? <EditorColumn beside="chat" /> : null}

                                {/* One element whether the editor shows or not, so the chat is never drawn anew. */}
                                <SidePanel
                                    width={widths.chat}
                                    min={CHAT_MIN}
                                    max={CHAT_MAX}
                                    edge="left"
                                    label="Width of the chat"
                                    className={`eesha-chat eesha-agent${editorShown ? "" : " eesha-chat--fill"}`}
                                    hidden={editorShown && besideHidden}
                                    onWidth={chat => setWidths(current => ({ ...current, chat }))}>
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
                                </SidePanel>
                            </div>

                            {editorShown ? null : <AgentDrawer />}
                        </>
                    )}
        </div>
    );
}
