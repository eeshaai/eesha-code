import type { AgentFile } from "../../view/chat/pendingChanges";
import { SidePanel } from "../../view/ui";
import { API, GitDiffAsk } from "../../server/protocol";
import { bridge } from "../bridge";
import ChatList from "../ChatList";
import { tabNames } from "../diffTabs";
import { closeTab, keepTab, showTab, TabWhat } from "../editorTabs";
import FilesPane from "../FilesPane";
import GitPane from "../GitPane";
import { NAV_MAX, NAV_MIN } from "../sideState";
import SideView from "../SideView";
import SpecsPane from "../SpecsPane";
import type { SpecHere } from "../specsPane/tree";
import { sddPlace } from "../workspacePick";
import { useApp } from "./context";
import { fileName, gitWhere, NO_AGENT_FILES } from "./helpers";
import { stageOfPhase } from "./specFile";

/*
 * The icon bar and the panel on the left with the one view it picked.
 */

/** The panel: the one view the icon bar picked, at its whole height. On every page but Settings. */
export function NavPanel() {

    const {
        settings, navWidth, listOpen, maximized, setNavWidth, view, chats, chatsLoaded, chatId, herePlace, kiroRows, openKiro, changeKiro, newChat,
        workspaces, deleteRow, markChat, aliases, views, visited, setNewSpecIn, viewPlace, chatOn, currentFile, revealFile, running, workspaceWorking,
        agentFiles, tabs, setRepos, attach, open, setTabs, setEditorHidden, setEditing, setFindingFile, setBesideHidden, setPanelState, setRevealFile,
        gitAsk, addToast, hasFolder, setChangesBody, pageSpec, stageNow
    } = useApp();

    // Right after a move to a session the server has not said its stage yet: its row in the list knows it.
    const early = chatId ? chats.find(row => row.chatId === chatId)?.spec : undefined;
    const here: SpecHere | undefined = pageSpec
        ? { ...pageSpec, ...(stageNow ? { stage: stageNow.id } : {}), ...(chatId ? { chatId } : {}) }
        : early
            ? { spec: early.spec, ...(early.folder ? { folder: early.folder } : {}), stage: stageOfPhase(early.phase), chatId }
            : undefined;

    return !settings
        ? (
            <SidePanel
                width={navWidth}
                min={NAV_MIN}
                max={NAV_MAX}
                edge="right"
                label="Width of the workspace panel"
                className="eesha-nav-panel"
                hidden={!listOpen || maximized}
                onWidth={setNavWidth}>
                <div className="eesha-views">
                    <div className="eesha-views__one" hidden={view !== "sessions"}>
                        <ChatList
                            chats={chats}
                            loaded={chatsLoaded}
                            current={chatId}
                            place={herePlace}
                            kiro={kiroRows}
                            onOpenKiro={row => void openKiro(row)}
                            onRenameKiro={row => void changeKiro(API.renameKiro, row)}
                            onDeleteKiro={row => void changeKiro(API.deleteKiro, row)}
                            onNew={(folder, key) => void newChat(folder, "", undefined, key)}
                            workspaces={workspaces}
                            onRename={id => bridge.toChat({ type: "renameChat", chatId: id })}
                            onDelete={id => void deleteRow(id)}
                            onMark={(id, mark) => void markChat(id, mark)}
                            aliases={aliases} />
                    </div>

                    {views.includes("specs") && visited.has("specs")
                        ? (
                            <div className="eesha-views__one" hidden={view !== "specs"}>
                                <SpecsPane
                                    chats={chats}
                                    place={herePlace}
                                    workspaces={workspaces}
                                    aliases={aliases}
                                    here={here}
                                    onNewSpec={workspace => setNewSpecIn({ place: sddPlace(workspace) })} />
                            </div>
                        )
                        : null}

                    {visited.has("files")
                        ? (
                            <FilesPane
                                {...(viewPlace ? { place: viewPlace } : {})}
                                session={chatOn}
                                hidden={view !== "files"}
                                current={currentFile}
                                {...(revealFile ? { reveal: revealFile } : {})}
                                running={chatOn ? running : workspaceWorking}
                                agentFiles={chatOn ? agentFiles : NO_AGENT_FILES}
                                tabs={tabs}
                                onRepos={setRepos}
                                {...(chatOn ? { onAttach: attach } : {})}
                                onOpen={(entry, keep) => open({ kind: "file", path: entry.relativePath }, entry.name, entry.relativePath, keep)}
                                onShowTab={id => { setTabs(current => showTab(current, id)); setEditorHidden(false); }}
                                onKeepTab={id => setTabs(current => keepTab(current, id))}
                                onCloseTab={id => setTabs(current => closeTab(current, id))}
                                onShowInGit={mark => {
                                    const ask: GitDiffAsk = { side: mark.side, path: mark.path };
                                    open({ kind: "git", root: mark.root, ask }, fileName(mark.path), `${mark.path} - ${gitWhere(ask)}`, false);
                                }}
                                {...(chatOn
                                    ? {
                                        onShowAgentChange: (file: AgentFile) => bridge.toChat({ type: "diffFile", changed: { root: file.root, before: file.before, after: file.after }, path: file.file }),
                                        onAddFolder: () => setEditing(true)
                                    }
                                    : {})}
                                onFindFile={() => setFindingFile(true)} />
                        )
                        : null}

                    {visited.has("git")
                        ? (
                            <GitPane
                                {...(viewPlace ? { place: viewPlace } : {})}
                                session={chatOn}
                                hidden={view !== "git"}
                                running={chatOn ? running : workspaceWorking}
                                agentFiles={chatOn ? agentFiles : NO_AGENT_FILES}
                                onRepos={setRepos}
                                onOpenDiff={(diff, keep) => open({ kind: "git", root: diff.root, ask: diff.ask }, diff.title, diff.tip, keep)}
                                onOpenFile={(path, keep) => open({ kind: "file", path }, fileName(path), path, keep)}
                                onOpenChanges={(root, list, commit) => {
                                    const what: TabWhat = { kind: "changes", root, list, ...(commit ? { commit } : {}) };
                                    open(what, tabNames(what).title, tabNames(what).tip, true);
                                }}
                                onOpenMerge={(root, path) => {
                                    const what: TabWhat = { kind: "merge", root, path };
                                    open(what, tabNames(what).title, tabNames(what).tip, true);
                                }}
                                onReveal={path => {

                                    // The Files view comes up (out of a maximized editor too) and shows the file.
                                    if (maximized)
                                        setBesideHidden(false);

                                    setPanelState(now => ({ ...now, open: true, view: "files" }));
                                    setRevealFile({ path, at: Date.now() });
                                }}
                                {...(gitAsk ? { ask: gitAsk } : {})}
                                onNote={text => addToast(text)} />
                        )
                        : null}

                    {chatOn && hasFolder
                        ? (
                            <div className="eesha-views__one" hidden={view !== "changes"}>
                                {/* No fact on its head: the chat's first line in it says how many files changed. */}
                                <SideView name="changes" title="AI changes">
                                    <div className="eesha-changes" ref={setChangesBody} />
                                </SideView>
                            </div>
                        )
                        : null}
                </div>
            </SidePanel>
        )
        : null;
}
