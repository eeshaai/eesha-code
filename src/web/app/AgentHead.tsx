import { elapsedText } from "../../view/templates/runList";
import { ElapsedTimer, LibraryMenu, type MenuEntry, PanelButton } from "../../view/ui";
import { bridge } from "../bridge";
import { isMac, modName } from "../shortcuts";
import { askText } from "../sideViewFacts";
import { useApp } from "./context";

/**
 * The head of the agent pane. The session's name; under it, the spec
 * it belongs to - a phase chat's, or the one a normal chat is tied to
 * - with Open spec while that spec is not beside it (there is no
 * untie). Then where its turn stands: "Needs you" while the agent
 * waits on an answer, "Working" with the time while a turn runs, and
 * nothing when it is idle. Then the session's menu.
 */
export function AgentHead() {

    const { chat, chatRow, chatOn, listed, setDetailsOpen, exportChat, markChat, deleteRow, lineSpec, lineTab, link, linkPhase, specsAt, lineSpecShown, openSpecTab, progress } = useApp();

    /** The ⋯ menu of the agent pane's head: Session details, then what the list's row menu offers, and Export. */
    const sessionMenu: MenuEntry[] = chat
        ? [
            { label: "Find in this chat", icon: "search", end: `${modName(isMac())}+F`, onSelect: () => bridge.toView({ type: "find" }) },
            { label: "Session details", icon: "wrench", onSelect: () => setDetailsOpen(true) },
            "divider",
            { label: "Rename", icon: "edit", onSelect: () => bridge.toChat({ type: "renameChat", chatId: chat.chatId }) },
            {
                label: "Export", icon: "download",
                ...(listed ? { onSelect: () => void exportChat() } : { disabled: true, reason: "Nothing to export yet" })
            },
            ...(chatRow
                ? [
                    ...(chatRow.mark === "archived"
                        ? []
                        : [chatRow.mark === "pinned"
                            ? { label: "Unpin", icon: "pin" as const, onSelect: () => void markChat(chat.chatId, null) }
                            : { label: "Pin", icon: "pin" as const, onSelect: () => void markChat(chat.chatId, "pinned") }]),
                    chatRow.mark === "archived"
                        ? { label: "Unarchive", icon: "unarchive" as const, onSelect: () => void markChat(chat.chatId, null) }
                        : { label: "Archive", icon: "archive" as const, onSelect: () => void markChat(chat.chatId, "archived") },
                    "divider" as const,
                    { label: "Delete", icon: "delete" as const, danger: true, onSelect: () => void deleteRow(chat.chatId) }
                ]
                : [])
        ]
        : [];

    // The list's name first: the chat's own is not sent again when the
    // first message names the session.
    const headTitle = chatRow?.title || chat?.title || "New session";

    return chatOn && chat
        ? (
            <div className="eesha-agent__head">
                <div className="eesha-agent__head-text">
                    <strong className="eesha-agent__name" title={headTitle}>{headTitle}</strong>
                    {lineSpec && lineTab
                        ? (
                            <span className="eesha-agent__sub">
                                {link
                                    ? (
                                        <span className="eesha-agent__sub-text" title={`SDD made this session for the ${linkPhase} phase of spec ${link.spec}`}>
                                            Phase chat · <strong>{link.spec}</strong> · {linkPhase}
                                        </span>
                                    )
                                    : (
                                        <span className="eesha-agent__sub-text" title={`This chat worked with spec ${lineSpec.spec}. Its phases are on the spec's page.`}>
                                            Tied to spec <strong>{lineSpec.spec}</strong>
                                        </span>
                                    )}
                                {specsAt && !lineSpecShown
                                    ? (
                                        <button type="button" className="eesha-agent__open-spec" onClick={() => openSpecTab(specsAt, lineTab, link?.phase)}>
                                            Open spec
                                        </button>
                                    )
                                    : null}
                            </span>
                        )
                        : null}
                </div>
                {chatRow?.waiting !== undefined
                    ? (
                        // The question itself is in the thread below.
                        <span className="eesha-agent__state eesha-agent__state--waiting" title={askText(chatRow.ask, chatRow.waiting)}>
                            Needs you
                        </span>
                    )
                    : progress.working !== undefined
                        ? (
                            <span className="eesha-agent__state eesha-agent__state--working" title="A turn is running">
                                Working · <ElapsedTimer active since={progress.working} format={elapsedText} />
                            </span>
                        )
                        : null}
                <LibraryMenu
                    ariaLabel="Session actions"
                    placement="bottom"
                    items={sessionMenu}
                    trigger={<PanelButton icon="more" label="Session actions" onClick={() => undefined} />} />
            </div>
        )
        : null;
}
