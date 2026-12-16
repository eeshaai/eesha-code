import { useState } from "react";

import type { SideChatRow } from "../../server/protocol";
import { ConfirmModal, LibraryMenu, PanelButton, StatusDot, UiIcon } from "../../view/ui";
import { sideAddress } from "../pageRoute";
import { useApp } from "./context";

/** "14:30" - when the message a side chat starts from was written. */
function clock(at: number): string {

    return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function named(side: SideChatRow): string {

    return `${clock(side.at)}: ${side.text || "Files only"}`;
}

/**
 * The drawer's Side chat tab: a line that says which message the side
 * chat starts from, with the list of all of them behind it, and the chat
 * itself in a frame (SideColumn.tsx). The frame is on the page only while
 * the tab shows. The chat goes on without it.
 */
export function SideChatTab() {

    const { sides, sideShown, sideWait, showSide, deleteSide, addToast } = useApp();

    /** The one whose delete is being asked. */
    const [deleting, setDeleting] = useState<string | undefined>();

    const remove = async (chatId: string): Promise<void> => {

        setDeleting(undefined);

        const problem = await deleteSide(chatId);

        if (problem)
            addToast(problem);
    };

    const chats = sides?.chats ?? [];
    const line = sideWait ? sideWait.text || "Files only" : sideShown ? named(sideShown) : "";

    return (
        <div className="eesha-side">
            {line
                ? (
                    <div className="eesha-side__head">
                        <LibraryMenu
                            ariaLabel="Side chats"
                            placement="top"
                            items={chats.length
                                ? chats.map(one => ({
                                    label: named(one),
                                    icon: "branch" as const,
                                    onSelect: () => showSide(one.chatId),
                                    end: one.working ? <StatusDot tone="working" label="Working" /> : one.chatId === sideShown?.chatId ? "shown" : undefined
                                }))
                                : [{ label: "No side chats yet", disabled: true }]}
                            className="eesha-side__list"
                            trigger={(
                                <button type="button" className="eesha-side__from" title={`${line}\n\nShow the list of side chats`}>
                                    <UiIcon name="branch" size="xs" />
                                    <span className="eesha-side__text">From {line}</span>
                                    <UiIcon name="expand" size="xs" />
                                </button>
                            )} />
                        <span className="eesha-side__reads" title="The agent can read files and search here. It cannot change files or run commands.">Reads only</span>
                        {sideShown
                            ? (
                                <PanelButton
                                    icon="delete"
                                    label="Delete this side chat"
                                    onClick={() => sideShown.said ? setDeleting(sideShown.chatId) : void remove(sideShown.chatId)} />
                            )
                            : null}
                    </div>
                )
                : null}

            {sideWait
                ? sideWait.problem
                    ? (
                        <div className="eesha-side__note" role="alert">
                            <strong>The side chat could not be opened</strong>
                            <p>{sideWait.problem}</p>
                        </div>
                    )
                    : <p className="eesha-side__note">Copying the session up to this message…</p>
                : sideShown
                    ? <iframe key={sideShown.chatId} className="eesha-side__frame" title="Side chat" src={sideAddress(sideShown.chatId)} />
                    : <p className="eesha-side__note">{sides ? "No side chats in this session. Click the fork icon beside Copy on a message to open one." : "Loading…"}</p>}

            {deleting !== undefined
                ? (
                    <ConfirmModal
                        text="Delete this side chat? It cannot be brought back. The session is not changed."
                        confirm="Delete"
                        onCancel={() => setDeleting(undefined)}
                        onConfirm={() => void remove(deleting)} />
                )
                : null}
        </div>
    );
}
