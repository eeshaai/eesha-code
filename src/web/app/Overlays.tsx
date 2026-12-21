import React from "react";

import { Modal } from "../../view/ui";
import { folderKey, workspaceKey } from "../../server/protocol";
import { bridge } from "../bridge";
import { baseName } from "../chatGroups";
import CopyStyleDialog from "../CopyStyleDialog";
import { PromptDialog, ReviewDialog, ShortcutsDialog, Toasts } from "../Dialogs";
import FindFileDialog from "../FindFileDialog";
import FolderPicker from "../FolderPicker";
import NewSpecDialog from "../NewSpecDialog";
import { chatAddress, goTo, workspaceAddress } from "../pageRoute";
import SearchDialog from "../SearchDialog";
import { isMac, shortcutList } from "../shortcuts";
import UpdateDialog from "../UpdateDialog";
import WorkspaceDialog from "../WorkspaceDialog";
import WriteStyleDialog from "../WriteStyleDialog";
import { FinishWorkItem } from "../WorktreeLine";
import { useApp } from "./context";
import { fileName, folderIntro } from "./helpers";

/*
 * The windows and toasts that sit over the page, outside its frame.
 */

export function Overlays() {

    const {
        searching, chats, aliases, searchText, openChat, setSearching, viewPlace, findingFile, setFindingFile, open, editing, chat, setEditing,
        running, saveFolders, detailsOpen, chatOn, setDetailsOpen, setDetailsBody, shown, setShown, prompts, answer, aliasFor, saveAlias,
        folderWindow, setFolderWindow, workspaces, loadChats, finishing, finishingSession, setFinishing, setFinishingSession, addToast,
        newSpecIn, sddShown, setNewSpecIn, newChat, setCopyStyleOpen, setWriteStyleOpen, copyStyleOpen, writeStyleOpen, shortcuts, setShortcuts,
        updateOpen, setUpdateOpen, reloadOnHello, toasts, closeToast, chatId
    } = useApp();

    /** Where New spec makes its spec: the workspace picked in the Sessions view, else the page's own. */
    const specPlace = newSpecIn?.place ?? sddShown;

    return (
        <>
            <SearchDialog
                show={searching}
                chats={chats}
                aliases={aliases}
                searchText={searchText}
                onOpen={openChat}
                onClose={() => setSearching(false)} />

            {viewPlace
                ? (
                    <FindFileDialog
                        show={findingFile}
                        folders={viewPlace.folders}
                        onOpen={path => { setFindingFile(false); open({ kind: "file", path }, fileName(path), path, false); }}
                        onClose={() => setFindingFile(false)} />
                )
                : null}

            {editing && chat
                ? (
                    <Modal show onHide={() => setEditing(false)} className="eesha-wide-modal">
                        <Modal.Header closeButton onClose={() => setEditing(false)}>
                            <Modal.Title>Workspace of this session</Modal.Title>
                        </Modal.Header>
                        <Modal.Body>
                            <FolderPicker
                                initial={chat.folders}
                                lockFirst={chat.started && !chat.scratch}
                                allExtras={chat.started && chat.scratch}
                                allowEmpty={!chat.started || chat.scratch}
                                submitLabel="Save"
                                disabled={running}
                                intro={folderIntro(chat, running)}
                                onCancel={() => setEditing(false)}
                                onSubmit={saveFolders} />
                        </Modal.Body>
                    </Modal>
                )
                : null}

            {/* Session details, from the ⋯ menu: the chat view draws them into the body. */}
            {detailsOpen && chatOn
                ? (
                    <Modal show onHide={() => setDetailsOpen(false)} ariaLabel="Session details">
                        <Modal.Header closeButton onClose={() => setDetailsOpen(false)}>
                            <Modal.Title>Session details</Modal.Title>
                        </Modal.Header>
                        <Modal.Body>
                            <div className="eesha-session-details" ref={setDetailsBody} />
                        </Modal.Body>
                    </Modal>
                )
                : null}

            {/* Before the questions: Undo may ask first, over this window. */}
            {shown?.kind === "review"
                ? (
                    <ReviewDialog
                        files={shown.files}
                        onUndo={file => bridge.toChat({ type: "undoFiles", changed: file.changed, paths: [file.file] })}
                        onClose={() => setShown(undefined)} />
                )
                : null}

            {prompts[0] ? <PromptDialog key={prompts[0].id} prompt={prompts[0].prompt} onAnswer={value => answer(prompts[0].id, value)} /> : null}

            {aliasFor && !prompts[0]
                ? (
                    <PromptDialog
                        key={aliasFor.key ?? aliasFor.folder}
                        prompt={{
                            kind: "text",
                            title: "Workspace name",
                            value: aliases.get(aliasFor.key ?? folderKey(aliasFor.folder)) ?? "",
                            text: `The session list shows this name for ${aliasFor.folder}. Leave it empty to show '${baseName(aliasFor.folder)}' again.`
                        }}
                        onAnswer={value => void saveAlias(aliasFor.folder, aliasFor.key, value)} />
                )
                : null}

            {folderWindow
                ? (
                    <WorkspaceDialog
                        editing={folderWindow.editing}
                        editKey={folderWindow.editing && workspaces.some(one => workspaceKey(one) === workspaceKey(folderWindow.editing!)) ? workspaceKey(folderWindow.editing) : undefined}
                        next={folderWindow.next}
                        onClose={() => setFolderWindow(undefined)}
                        onAdded={key => {

                            setFolderWindow(undefined);

                            // The lists first, so the new page finds its workspace and does not say it is gone.
                            void loadChats().then(() => goTo(workspaceAddress(key)));
                        }} />
                )
                : null}

            {finishing
                ? (
                    <FinishWorkItem
                        workspace={workspaces.find(one => workspaceKey(one) === workspaceKey(finishing)) ?? finishing}
                        {...(finishingSession ? { chatId: finishingSession } : {})}
                        ai={chat?.workspace === workspaceKey(finishing)}
                        onClose={() => { setFinishing(undefined); setFinishingSession(undefined); }}
                        onDone={(text, ended) => {

                            if (ended) {

                                setFinishing(undefined);
                                setFinishingSession(undefined);
                            }

                            addToast(text);
                        }} />
                )
                : null}

            {newSpecIn && specPlace
                ? (
                    <NewSpecDialog
                        place={newSpecIn.folder ? { ...specPlace, folder: newSpecIn.folder } : specPlace}
                        text={newSpecIn.text}
                        onClose={() => setNewSpecIn(undefined)}
                        onMade={(name, first) => {

                            const at = { spec: name, ...(newSpecIn.folder ? { folder: newSpecIn.folder } : {}) };

                            goTo(first ? chatAddress(first, at) : workspaceAddress(specPlace.key, at));
                        }}
                        onChat={(folder, text, workspace) => { setNewSpecIn(undefined); void newChat(folder, text, undefined, workspace); }}
                        onCopyStyle={() => { setNewSpecIn(undefined); setCopyStyleOpen(true); }}
                        onWriteStyle={() => { setNewSpecIn(undefined); setWriteStyleOpen(true); }} />
                )
                : null}

            {copyStyleOpen && sddShown
                ? <CopyStyleDialog place={sddShown} onClose={() => setCopyStyleOpen(false)} />
                : null}

            {writeStyleOpen && sddShown
                ? (
                    <WriteStyleDialog
                        place={sddShown}
                        onClose={() => setWriteStyleOpen(false)}
                        onChat={made => {
                            setWriteStyleOpen(false);
                            void newChat(made.chat.folder, made.chat.text, undefined, made.chat.workspace, false, { files: made.chat.files, style: made.style });
                        }} />
                )
                : null}

            {shortcuts ? <ShortcutsDialog list={shortcutList(isMac())} onClose={() => setShortcuts(false)} /> : null}
            {updateOpen ? <UpdateDialog onClose={() => setUpdateOpen(false)} onStarted={() => { reloadOnHello.current = true; }} /> : null}

            <Toasts toasts={toasts} shownChat={chatId} onClose={closeToast} onOpen={openChat} onOffer={answer} />
        </>
    );
}
