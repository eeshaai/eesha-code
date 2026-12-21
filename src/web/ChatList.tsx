import { useEffect, useState } from "react";

import { type MenuEntry, mostUrgent, type SessionGroup, SessionList, type SessionRow } from "../view/ui";
import { API, type ChatMark, type ChatRow, type KiroRow, newestAt, type SpecExplorerView, type SpecSort, type Workspace, workspaceKey } from "../server/protocol";
import { bridge } from "./bridge";
import { type Aliases, chatsIn, copyName, folded, inSpecExplorer, oldCopies } from "./chatGroups";
import { chatAddress } from "./pageRoute";
import { isMac, modName } from "./shortcuts";
import { loadClosedGroups, saveClosedGroups, type SessionGroupKey } from "./sideState";
import SideView, { type SideViewAction } from "./SideView";
import { askText, countsLine, type ListedFolder, listedFolders, type ListedSpec, workItemFacts } from "./sideViewFacts";
import { chatsInTree } from "./specsPane/tree";
import { useShownPlace } from "./WorkspacePicker";
import { dueText } from "../view/chat/BackgroundStrip";

export { StateDot } from "./chatList/StateDot";

/*
 * The Session explorer: the Sessions view of the panel on the left (see sideState.ts). It
 * lists the workspace the header's picker names (WorkspacePicker.tsx):
 * the page's own - the session's, or the workspace page's - else the one
 * picked last.
 *
 * On top, when the workspace is for a work item (an Azure DevOps work
 * item or a GitHub issue): a card with its number, its title, where it
 * lives, and how many sessions and specs the workspace has. Then a box
 * that narrows every group to the names that hold what is typed.
 *
 * Only sessions are listed here. The specs have their own view (the
 * Specs view, SpecsPane.tsx), and a spec's phase chats are listed there,
 * not here. One that view has no line for - its spec is gone, or the
 * workspace is archived - is listed here, with the checklist icon in
 * front of its name, so it can still be opened.
 *
 * Then the groups, each hidden while it has nothing in it:
 * 1. Pinned - the pinned sessions of every workspace.
 * 2. Needs you - the sessions of this workspace whose agent waits for an
 *    answer.
 * 3. Waiting - the sessions with a wakeup or a background job out.
 * 4. Chats - every session here, newest first, then Kiro's own sessions
 *    in its folder.
 *    Needs you, Waiting and Chats close on their heading and stay closed
 *    across page loads in this browser (sideState.ts). A closed one still
 *    shows the dot of its most urgent row.
 * 5. Done - the archived sessions here. Closed until clicked.
 *
 * The old copies "Go back to here" made are folded under the session they
 * came from, in Pinned, Chats and Done. Closed until its arrow is clicked,
 * or until one of them is the session on screen.
 *
 * Each row is a plain link: a click goes there with no page load
 * (`followLinks` in pageRoute.ts). A chat's "⋯" menu has Rename, Pin or Unpin, Archive or Unarchive
 * and Delete. A row whose agent waits for your answer says what it wants
 * on a red line under its name - "Wants to edit: notes.txt".
 */

type Row = Pick<ChatRow, "chatId" | "title" | "folders" | "workspace" | "working" | "waiting" | "ask" | "unseen" | "later" | "mark" | "spec">;

/** "wakes at 14:20 · 1 job running" - what waits in a chat, for its row's hover text. */
export function laterText(later: NonNullable<ChatRow["later"]>, now: number): string {

    const parts = [
        ...(later.next !== undefined ? [`wakes ${dueText(later.next, now)}`] : []),
        ...(later.jobs ? [`${later.jobs} job${later.jobs === 1 ? "" : "s"} running`] : [])
    ];

    return parts.join(" · ");
}

export interface ChatListProps {

    chats: readonly ChatRow[];

    /** The first chat list came from the server. Before that `chats` is empty because it is not known yet. */
    loaded: boolean;

    /** The session this tab shows. A new session nobody wrote in yet is not in `chats`, so not in the list. */
    current?: string;

    /**
     * The workspace of the page: a session's workspace (else its first
     * folder's key, "" with no folder), or a workspace page's key. Nothing:
     * a page with none - the list shows the one picked last.
     */
    place?: string;

    /** Kiro's own sessions in the list's folders - shown under Chats in their folder. */
    kiro: readonly KiroRow[];

    /** Opens one of `kiro`: it becomes an Eesha Code session. */
    onOpenKiro(row: KiroRow): void;

    /** Rename on a Kiro row's menu: asks for the name, then renames it in Kiro. It is not opened. */
    onRenameKiro(row: KiroRow): void;

    /** Delete on a Kiro row's menu: asks, then deletes it in Kiro. It is not opened. */
    onDeleteKiro(row: KiroRow): void;

    /** A new session. `folder`: in that folder, with the workspace's key when it is one. */
    onNew(folder?: string, workspace?: string): void;

    /** The workspaces. */
    workspaces: readonly Workspace[];

    onRename(chatId: string): void;

    onDelete(chatId: string): void;

    /** Pins or archives a chat. `null`: back among the other chats. */
    onMark(chatId: string, mark: ChatMark | null): void;

    /** The names given to folders. */
    aliases: Aliases;

}

/** The New spec button on the head of the Sessions view and of the Specs view (SpecsPane.tsx). `place`: the workspace's name. */
export function newSpecAction(place: string, onClick: () => void): SideViewAction {

    return { icon: "file-new", label: "New spec", title: `New spec in ${place}`, onClick };
}

/** The names of a menu's items, for the hover text of its "⋯" button: "Rename, Pin, Archive, Delete". */
function itemNames(items: readonly MenuEntry[]): string {

    return items.flatMap(item => typeof item === "object" && "label" in item ? [item.label] : []).join(", ");
}

interface SpecsRead {

    specs?: ListedSpec[];

    folders?: ListedFolder[];

    /** The order the workspace's specs are shown in. */
    sort?: SpecSort;

    problem?: string;
}

/**
 * The last answer for each workspace. A move to another session or stage
 * draws the page again: it starts from these, so the list is there at
 * once, and reads them again.
 */
const lastRead = new Map<string, SpecsRead>();

const NOT_READ: SpecsRead = {};

/**
 * The specs of a saved workspace, read from the server and read again
 * when a spec changes. Nothing until the first answer, and for a place
 * that is no workspace or an archived one. The Specs view
 * (SpecsPane.tsx) reads them with this too.
 */
export function useSpecs(workspace: Workspace | undefined): SpecsRead {

    const key = workspace && !workspace.archived ? workspaceKey(workspace) : undefined;
    const [read, setRead] = useState<{ key: string } & SpecsRead | undefined>();

    useEffect(() => {

        if (!key)
            return;

        let live = true;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const ask = () => void bridge.request<SpecExplorerView>(API.sddExplorer, { workspace: key })
            .then(answer => {

                if (!live)
                    return;

                if (answer.problem || !Array.isArray(answer.folders))
                    return setRead({ key, problem: answer.problem ?? "The server sent no list." });

                const folders = listedFolders(answer.folders);
                const now: SpecsRead = { folders, specs: folders.flatMap(folder => folder.specs), sort: answer.sort };

                lastRead.set(key, now);
                setRead({ key, ...now });
            })
            .catch(() => undefined);

        ask();

        // A phase writing its document says so many times in a row: read once.
        const off = bridge.onPage(message => {

            if (message.type === "eesha.specsChanged" || message.type === "eesha.hello") {

                clearTimeout(timer);
                timer = setTimeout(ask, 300);
            }
        });

        return () => { live = false; clearTimeout(timer); off(); };

    }, [key, workspace?.folders.join("|")]);

    return read && read.key === key ? read : key ? lastRead.get(key) ?? NOT_READ : NOT_READ;
}

export default function ChatList({ chats, loaded, current, place, kiro, onOpenKiro, onRenameKiro, onDeleteKiro, onNew, workspaces, onRename, onDelete, onMark }: ChatListProps) {

    const mod = modName(isMac());

    /** What the search box narrows the list to. */
    const [search, setSearch] = useState("");

    /** "Done" is open. Starts closed. */
    const [doneOpen, setDoneOpen] = useState(false);

    /** The groups closed on their heading. Kept in this browser, so they stay closed after a reload and in other tabs. */
    const [closed, setClosed] = useState<SessionGroupKey[]>(loadClosedGroups);

    /** A Needs you, Waiting or Chats heading clicked: the group closes, or opens when it is closed. */
    const toggleGroup = (group: SessionGroupKey): void => {

        const next = closed.includes(group) ? closed.filter(one => one !== group) : [...closed, group];

        setClosed(next);
        saveClosedGroups(next);
    };

    // The same workspace the header's picker names.
    const { shownKey, shown } = useShownPlace(chats, workspaces, place);
    const workspace = shown.workspace;

    // For the work item card's count of specs, and to leave out the sessions the Spec explorer lists.
    const { specs, folders: specFolders, problem: specsProblem } = useSpecs(workspace);

    /** The sessions whose old copies show. Starts with none. */
    const [copiesOpen, setCopiesOpen] = useState<string[]>([]);

    const toggleCopies = (chatId: string): void =>
        setCopiesOpen(now => now.includes(chatId) ? now.filter(one => one !== chatId) : [...now, chatId]);

    // An old copy on screen: its session opens, so the open row is seen.
    const currentCopyOf = chats.find(chat => chat.chatId === current)?.copyOf;

    useEffect(() => {

        if (currentCopyOf)
            setCopiesOpen(now => now.includes(currentCopyOf) ? now : [...now, currentCopyOf]);

    }, [current, currentCopyOf]);

    const needle = folded(search.trim());
    const matches = (text: string): boolean => !needle || folded(text).includes(needle);

    /** What the menu of a chat with this mark offers. */
    const menuItems = (chat: Row): MenuEntry[] => [
        { label: "Rename", icon: "edit", onSelect: () => onRename(chat.chatId) },
        ...(chat.mark === "archived"
            ? []
            : [chat.mark === "pinned"
                ? { label: "Unpin", icon: "pin" as const, onSelect: () => onMark(chat.chatId, null) }
                : { label: "Pin", icon: "pin" as const, onSelect: () => onMark(chat.chatId, "pinned") }]),
        chat.mark === "archived"
            ? { label: "Unarchive", icon: "unarchive", onSelect: () => onMark(chat.chatId, null) }
            : { label: "Archive", icon: "archive", onSelect: () => onMark(chat.chatId, "archived") },
        { label: "Delete", icon: "delete", onSelect: () => onDelete(chat.chatId) }
    ];

    /** One chat's row: a link to its session, its dot and its "⋯" menu. Its folders show in the hover text. */
    const row = (chat: Row): SessionRow => {

        const menu = menuItems(chat);
        const phase = chat.spec ? `\nPhase chat of spec ${chat.spec.spec}` : "";
        const later = chat.later ? `\nBackground: ${laterText(chat.later, Date.now())}` : "";

        return {
            id: chat.chatId,
            title: chat.title,
            // A spec's phase chat: the spec's checklist icon in front of its name.
            ...(chat.spec ? { icon: "checklist" as const } : {}),
            href: chatAddress(chat.chatId),
            tip: `${chat.title}${phase}${later}\n${chat.folders.join("\n") || "No workspace - works in its own scratch folder"}`,
            // What the agent waits on, as one short red line under the
            // name: "Wants to edit: notes.txt", the same words as the
            // footer's popup. The agent's own text is in the thread.
            ...(chat.waiting !== undefined ? { note: folded(askText(chat.ask, chat.waiting)), noteTone: "waiting" as const } : {}),
            state: chat,
            active: chat.chatId === current,
            menu,
            menuTitle: itemNames(menu)
        };
    };

    // The sessions of the shown workspace: pinned ones are under Pinned, archived ones under Done.
    // A spec's session is left out when the Spec explorer lists it. While the specs of this workspace are being read, all are.
    const inTree = specFolders ? chatsInTree(specFolders, chats, shownKey) : undefined;
    const elsewhere = (chat: ChatRow): boolean => inSpecExplorer(chat, workspaces)
        && (chat.workspace !== shownKey || (inTree ? inTree.has(chat.chatId) : !specsProblem));

    const own = chats.filter(chat => !elsewhere(chat));
    const here = chatsIn(own, shownKey);
    const copies = oldCopies(own.filter(chat => matches(chat.title)));
    const isFolded = (chat: ChatRow): boolean => chat.copyOf !== undefined && copies.get(chat.copyOf)?.includes(chat) === true;

    /** A session's row with its old copies folded under it. While they are hidden, its dot is the most urgent one of them all. */
    const rowWithCopies = (chat: ChatRow): SessionRow => {

        const old = copies.get(chat.chatId);

        if (!old)
            return row(chat);

        const open = copiesOpen.includes(chat.chatId);

        return {
            ...row(chat),
            state: open ? chat : mostUrgent([chat, ...old]) ?? chat,
            rows: old.map(copy => ({ ...row(copy), title: copyName(copy) })),
            open,
            onToggle: () => toggleCopies(chat.chatId),
            toggleTitle: open ? "Hide the copies from before going back" : "Show the copies from before going back"
        };
    };

    const pinned = own.filter(chat => chat.mark === "pinned" && matches(chat.title));
    const done = here.filter(chat => chat.mark === "archived" && matches(chat.title));
    const unmarked = here.filter(chat => !chat.mark && matches(chat.title));
    const live = unmarked.filter(chat => !isFolded(chat));

    // Old copies too: one that waits for an answer is listed here by itself.
    const waitingChats = unmarked.filter(chat => chat.waiting !== undefined);

    // Waiting: a wakeup or a background job is out in it.
    const laterChats = here.filter(chat => chat.later !== undefined && chat.mark !== "archived" && matches(chat.title));

    // Kiro's own sessions: in the newest workspace on their folder (a new
    // session there goes in it), else in "No workspace".
    const kiroPlace = (cwd: string): string => {

        const home = newestAt(workspaces.filter(one => !one.archived), cwd);

        return home ? workspaceKey(home) : "";
    };
    const kiroRows = shown.hidden ? [] : kiro.filter(one => kiroPlace(one.cwd) === shownKey && matches(one.title));

    const needCount = waitingChats.length;

    // No new session in an archived workspace.
    const canChat = !workspace?.archived;

    const list: SessionGroup[] = [
        ...(pinned.length ? [{ key: "pinned", label: "Pinned", icon: "pin" as const, rows: pinned.map(rowWithCopies) }] : []),
        ...(needCount
            ? [{
                key: "needs-you",
                label: "Needs you",
                tip: "The agent stopped on a question here and waits for your answer.",
                open: !closed.includes("needs-you"),
                onToggle: () => toggleGroup("needs-you"),
                toggleTitle: closed.includes("needs-you") ? "Show what waits for you" : "Hide what waits for you",
                rows: waitingChats.map(row)
            }]
            : []),
        ...(laterChats.length
            ? [{
                key: "waiting",
                label: "Waiting",
                icon: "hourglass" as const,
                tip: "A wakeup the AI set or a background job is out in these sessions. Hover one to see when it wakes.",
                open: !closed.includes("waiting"),
                onToggle: () => toggleGroup("waiting"),
                toggleTitle: closed.includes("waiting") ? "Show what waits to run" : "Hide what waits to run",
                rows: laterChats.map(row)
            }]
            : []),
        {
            key: "chats",
            label: "Chats",
            open: !closed.includes("chats"),
            onToggle: () => toggleGroup("chats"),
            toggleTitle: closed.includes("chats") ? "Show the chats" : "Hide the chats",
            rows: live.map(rowWithCopies),
            // On a first run (no sessions, no workspaces) one line says what the list is for.
            emptyText: needle ? "No session has that name." : !loaded ? "Reading the sessions..." : !chats.length && !workspaces.length ? "No sessions yet. Sessions you write in show up here." : "No sessions here yet.",
            extra: kiroRows.length
                ? {
                    label: "Kiro sessions",
                    rows: kiroRows.map(one => {

                        const items: MenuEntry[] = [
                            { label: "Rename", icon: "edit", onSelect: () => onRenameKiro(one) },
                            { label: "Delete", icon: "delete", onSelect: () => onDeleteKiro(one) }
                        ];

                        return {
                            id: one.sessionId,
                            title: one.title,
                            tag: "Kiro",
                            tip: `${one.title}\nStarted in Kiro, outside Eesha Code${one.working ? " - Kiro says it is working now" : ""}. Open it to carry on here.\n${one.cwd}`,
                            onOpen: () => onOpenKiro(one),
                            menu: items,
                            menuTitle: `${itemNames(items)} - in Kiro itself`
                        };
                    })
                }
                : undefined
        },
        ...(done.length
            ? [{
                key: "done",
                label: `Done (${done.length})`,
                tip: "The archived sessions of this workspace.",
                open: doneOpen || done.some(chat => chat.chatId === current || chat.chatId === currentCopyOf),
                onToggle: () => setDoneOpen(!doneOpen),
                toggleTitle: doneOpen ? "Hide the archived sessions" : "Show the archived sessions",
                rows: done.map(rowWithCopies)
            }]
            : [])
    ];

    // The work item this workspace is for: its card on top.
    const link = workspace?.link;
    const item = link ? workItemFacts(link) : undefined;

    return (
        <SideView
            name="sessions"
            title="Session explorer"
            fact={needCount ? `${needCount} need${needCount === 1 ? "s" : ""} you` : undefined}
            actions={[
                ...(canChat ? [{ icon: "edit-draft" as const, label: "New session", title: `New session in ${shown.label} (${mod}+Shift+O)`, onClick: () => onNew(shown.path, workspace ? shownKey : undefined) }] : [])
            ]}>
            {link && item
                ? (
                    <section className="eesha-item-card" aria-label="Work item">
                        <div className="eesha-item-card__top">
                            <span className="eesha-item-card__number">{item.number}</span>
                            <span className="eesha-item-card__where">{item.where}</span>
                        </div>
                        <div className="eesha-item-card__title" title={link.title}>{link.title}</div>
                        <div className="eesha-item-card__counts">{countsLine(here.length, specs?.length)}</div>
                    </section>
                )
                : null}
            <div className="eesha-place">
                <input
                    type="search"
                    className="eesha-place__search"
                    placeholder="Filter by name"
                    aria-label="Filter the sessions by name"
                    value={search}
                    onChange={event => setSearch(event.target.value)} />
            </div>
            <SessionList
                title={`Sessions in ${shown.label}`}
                className="eesha-place__list"
                groups={list} />
        </SideView>
    );
}
