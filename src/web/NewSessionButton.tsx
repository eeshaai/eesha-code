import React from "react";

import { HeaderButton, LibraryMenu, type MenuEntry } from "../view/ui";
import type { ChatRow, Workspace } from "../server/protocol";
import type { FolderGroup } from "./chatGroups";
import { openWindow } from "./openWindow";
import { newSessionAddress } from "./pageRoute";
import { useShownPlace } from "./WorkspacePicker";

/*
 * The "+" in the header, right after the workspace picker: two buttons
 * joined as one.
 *
 * 1. "+" starts a new session in the workspace the header names, in a
 *    new tab (a new app window, or a browser tab - windowMode.ts).
 * 2. The arrow opens a menu: "No workspace" first, on its own, then every
 *    workspace that is not archived. Each starts a new session there, in
 *    a new tab.
 *
 * The workspace picker beside it moves this tab to a workspace; this
 * starts a new session in a new tab and leaves this tab as it is.
 *
 * Both open `/new` (pageRoute.ts), which starts the session itself, so a
 * bookmark of `/new` does the same as "+" in No workspace.
 */

export interface NewSessionButtonProps {

    chats: readonly ChatRow[];

    workspaces: readonly Workspace[];

    /** The page's own workspace - as the workspace picker's `place`. */
    place?: string;
}

/** The `/new` address for a place: "" is No workspace. */
function addressOf(group: Pick<FolderGroup, "key" | "workspace">): string {

    return newSessionAddress(group.workspace ? group.key : undefined);
}

export default function NewSessionButton({ chats, workspaces, place }: NewSessionButtonProps) {

    const { groups, shown } = useShownPlace(chats, workspaces, place);
    const archived = shown.workspace?.archived === true;

    const item = (group: FolderGroup): MenuEntry => ({
        label: group.label,
        icon: group.workspace ? "workspace" : "folder-off",
        // A link too, so Ctrl+click and a middle-click open it as any other page link does.
        href: addressOf(group),
        onSelect: () => openWindow(addressOf(group))
    });

    const noWorkspace = groups.find(group => group.key === "")!;
    const open = groups.filter(group => group.workspace && !group.hidden);

    const menu: MenuEntry[] = [
        { heading: "New session in a new tab" },
        item(noWorkspace),
        ...(open.length ? ["divider" as const, ...open.map(item)] : [])
    ];

    // In a box of its own, placed by the header's style after the picker (frame.scss).
    return (
        <div className="eesha-header-new">
            <HeaderButton
                label="New session"
                title={archived ? `${shown.label} is archived: no new sessions in it` : `New session in ${shown.label}, in a new tab`}
                icon="add"
                disabled={archived}
                onClick={() => openWindow(addressOf(shown))} />
            <span className="eesha-header-new__line" aria-hidden="true" />
            <LibraryMenu
                ariaLabel="New session in"
                placement="bottom"
                items={menu}
                trigger={<HeaderButton label="New session in..." title="New session in another workspace, in a new tab" icon="expand" />} />
        </div>
    );
}
