import React from "react";

import { AppHeader, HeaderButton, LibraryMenu } from "../../view/ui";
import EeshaLogo from "../EeshaLogo";
import { evalAddress } from "../pageRoute";
import { isMac, modName } from "../shortcuts";
import WorkspacePicker from "../WorkspacePicker";
import { useApp } from "./context";

/*
 * The header at the top of the page: the name, the workspace, Search,
 * More.
 */

export function PageHeader() {

    const {
        settings, chats, chatsLoaded, aliases, workspaces, herePlace, chat, branch, setFolderWindow, removeFolder, setFinishingSession, setFinishing,
        archiveWorkspace, setAliasFor, deleteMany, setSearching, evalsOn, setShortcuts
    } = useApp();
    const mod = modName(isMac());

    // The workspace only once the workspace list came: before, it can't be
    // found by its key, and "No workspace" would show for a moment.
    return (
        <AppHeader
            start={!settings && chatsLoaded
                ? (
                    // After the name, by its style (frame.scss): the header's order is the name, then the workspace.
                    <WorkspacePicker
                        chats={chats}
                        aliases={aliases}
                        workspaces={workspaces}
                        place={herePlace}
                        {...(chat && branch ? { branch } : {})}
                        onAddFolder={() => setFolderWindow({})}
                        onEditFolder={folder => setFolderWindow({ editing: folder })}
                        onRemoveFolder={key => void removeFolder(key)}
                        onNextItem={workspace => setFolderWindow({ next: workspace })}
                        onFinishWorkItem={workspace => { setFinishingSession(undefined); setFinishing(workspace); }}
                        onArchiveWorkspace={(key, archived) => void archiveWorkspace(key, archived)}
                        onAlias={(folder, key) => setAliasFor({ folder, ...(key ? { key } : {}) })}
                        onDeleteMany={(ids, where) => void deleteMany(ids, where)} />
                )
                : undefined}
            name="Eesha Code"
            href="/"
            hrefTitle="Open the start page"
            logo={<EeshaLogo />}
            end={
                <>
                    <HeaderButton label="Search sessions" title={`Search sessions (${mod}+K)`} aria-haspopup="dialog" icon="search" onClick={() => setSearching(true)} />
                    {/* A More menu only when it holds two or more items; with one, that item is its own button. */}
                    {evalsOn
                        ? (
                            <LibraryMenu
                                ariaLabel="More"
                                placement="bottom"
                                items={[
                                    { label: "Keyboard shortcuts", icon: "keyboard", end: `${mod}+/`, onSelect: () => setShortcuts(true) },
                                    { label: "Evaluator", icon: "diff", href: evalAddress() }
                                ]}
                                trigger={<HeaderButton label="More" icon="more" />} />
                        )
                        : <HeaderButton label="Keyboard shortcuts" title={`Keyboard shortcuts (${mod}+/)`} aria-haspopup="dialog" icon="keyboard" onClick={() => setShortcuts(true)} />}
                </>
            } />
    );
}
