import { useCallback, useMemo, useState } from "react";

import { API, ChatRow, KiroRow, type Workspace } from "../../server/protocol";
import { dropSavedOfGoneChats } from "../../view/chat/chatSaved";
import { dropStepsOfGoneChats } from "../../view/markdown/stepsSaved";
import { bridge } from "../bridge";
import { type Aliases, namesOf, NO_ALIASES } from "../chatGroups";
import { setAddressBook } from "../pageRoute";

/*
 * The lists the server sends with the chat list: the sessions, the
 * workspaces, the names of other folders and Kiro's own sessions.
 */

/**
 * Whether this page load has told about the chats waiting for an answer
 * yet. Kept outside the page: a move with no page load draws the page
 * again, and must not tell again.
 */
let toldWaiting = false;

/**
 * The lists the page read last. After a move with no page load the new
 * page starts from them - the panel and the links are there at once -
 * and reads them again from the server as any page does.
 */
let lastLists: { chats: ChatRow[]; aliases: Aliases; workspaces: readonly Workspace[]; kiro: readonly KiroRow[] } | undefined;

export function useChatLists(addToast: (text: string, chatId?: string) => void) {

    const [chats, setChats] = useState<ChatRow[]>(() => lastLists?.chats ?? []);

    /** The first chat list came from the server - on this page, or on the one before a move with no page load. */
    const [chatsLoaded, setChatsLoaded] = useState(lastLists !== undefined);

    /** The names given to folders that are no workspace - sent with the chat list. */
    const [folderAliases, setAliases] = useState<Aliases>(() => lastLists?.aliases ?? NO_ALIASES);

    /** The workspaces - sent with the chat list. */
    const [workspaces, setWorkspaces] = useState<readonly Workspace[]>(() => lastLists?.workspaces ?? []);

    /** The names every list shows: each workspace's own name, and the aliases of other folders. */
    const aliases = useMemo(() => namesOf(folderAliases, workspaces), [folderAliases, workspaces]);

    // Before anything draws from the lists: the links made from them
    // carry the workspaces' and sessions' names (pageRoute.ts).
    useMemo(() => setAddressBook(chats, workspaces), [chats, workspaces]);

    /** Kiro's own sessions in the list's folders - sent with the chat list. */
    const [kiroRows, setKiroRows] = useState<readonly KiroRow[]>(() => lastLists?.kiro ?? []);

    const loadChats = useCallback(async () => {

        try {

            const answer = await bridge.request<{ chats?: ChatRow[]; aliases?: Record<string, string>; workspaces?: Workspace[]; kiro?: KiroRow[] }>(API.chats, {});

            if (!answer.chats)
                return;

            lastLists = {
                chats: answer.chats,
                aliases: new Map(Object.entries(answer.aliases ?? {})),
                workspaces: answer.workspaces ?? [],
                kiro: answer.kiro ?? []
            };

            // The steps cards' saved ticks of chats that were deleted.
            dropStepsOfGoneChats(answer.chats.map(chat => chat.chatId));

            // And their text typed and not sent.
            dropSavedOfGoneChats(answer.chats.map(chat => chat.chatId));

            setChats(lastLists.chats);
            setAliases(lastLists.aliases);
            setWorkspaces(lastLists.workspaces);
            setKiroRows(lastLists.kiro);
            setChatsLoaded(true);

            // Once per page load: a chat stopped on a question while no
            // tab was open gets a notice with Open. Its question was told
            // to nobody, or to a tab that is gone. The start page lists
            // them itself.
            if (!toldWaiting) {

                toldWaiting = true;

                if (bridge.chatId)
                    for (const row of answer.chats)
                        if (row.waiting !== undefined && row.chatId !== bridge.chatId)
                            addToast(`The agent in session '${row.title}' is waiting for an answer.`, row.chatId);
            }

        } catch {

            // The stream says when the server is gone.
        }
    }, [addToast]);

    return { chats, chatsLoaded, aliases, workspaces, kiroRows, loadChats };
}
