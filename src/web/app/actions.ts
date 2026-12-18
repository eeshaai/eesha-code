import { useCallback } from "react";

import { API, ChatMark, KiroRow, PromptRequest, SearchHit, type StyleChat } from "../../server/protocol";
import { bridge } from "../bridge";
import { FIRST_TEXT_KEY, firstTextValue } from "../firstText";
import { chatAddress, goTo, rememberMadeChat } from "../pageRoute";
import type { StartPickBody } from "../StartPage";
import { writeStyleChat } from "../widgets/styleChat";
import { exportName } from "../exportName";

/*
 * What the page asks the server to do with sessions and workspaces: make
 * one, go to one, answer a question, export, pin, rename, delete.
 */

export function useActions(
    addToast: (text: string, chatId?: string) => void,
    chatId: string | undefined,
    settings: boolean,
    unknown: boolean,
    moved: boolean,
    setPrompts: (update: (current: { id: number; prompt: PromptRequest }[]) => { id: number; prompt: PromptRequest }[]) => void,
    setEditing: (editing: boolean) => void,
    setAliasFor: (aliasFor: undefined) => void) {

    /**
     * Makes a session - with no folder, or in `folder` with its saved
     * defaults - and goes to it, with no page load (`goTo`). `text` waits for it in
     * this tab's storage. `send`: true sends it once the session's page is
     * drawn (the Send button of the start page and a workspace page);
     * false only puts it in the message box. `pick`: the start box's
     * runtime, model and level, when changed there.
     */
    /**
     * `style`: Write a style with AI's chat - `files` go in its box as
     * file chips before the text, and the chat is kept as the one that
     * writes that style.
     *
     * `replace`: the new session takes the place of this address in the
     * tab's history, with no Back entry to it - for `/new`, so Back does
     * not start yet another session.
     */
    const newChat = useCallback(async (folder?: string, text = "", pick?: StartPickBody, workspace?: string, send = false, style?: { files: readonly string[]; style: StyleChat }, replace = false) => {

        let answer: { chatId?: string; workspace?: string; problem?: string };

        try {

            answer = await bridge.request<{ chatId?: string; workspace?: string }>(API.newSession, { ...(folder ? { folder, ...(workspace ? { workspace } : {}) } : { folders: [] }), ...pick });

        } catch (error) {

            answer = { problem: `Could not reach the server: ${(error as Error).message}` };
        }

        if (!answer.chatId) {

            addToast(answer.problem ?? "The server did not make a new session.");

            return;
        }

        if (text.trim())
            try {

                sessionStorage.setItem(FIRST_TEXT_KEY, firstTextValue(answer.chatId, text, send, style?.files));

            } catch {

                // A browser that keeps nothing: the text is lost, the session still opens.
            }

        if (style)
            writeStyleChat(answer.chatId, style.style);

        // Its address names its workspace at once, and the new page shows that workspace, not the place picked last.
        rememberMadeChat(answer.chatId, answer.workspace);

        goTo(chatAddress(answer.chatId), replace);

    }, [addToast]);

    const answer = (id: number, value: string | undefined): void => {

        setPrompts(current => current.filter(one => one.id !== id));

        void bridge.request(API.reply, { view: bridge.view, id, ...(value !== undefined ? { value } : {}) });
    };

    const saveFolders = async (folders: string[]): Promise<string | undefined> => {

        const result = await bridge.request(API.setWorkspace, { view: bridge.view, folders });

        if (result.problem)
            return result.problem;

        setEditing(false);

        return undefined;
    };

    /** Export: the browser saves this chat as `<chat name>.md`. */
    const exportChat = async (): Promise<void> => {

        const answer = await bridge.request<{ title?: string; text?: string }>(API.exportChat, { view: bridge.view });

        if (answer.problem || answer.text === undefined)
            return addToast(answer.problem ?? "The server did not send the session.");

        const url = URL.createObjectURL(new Blob([answer.text], { type: "text/markdown;charset=utf-8" }));
        const link = document.createElement("a");

        link.href = url;
        link.download = exportName(answer.title ?? "");

        document.body.appendChild(link);
        link.click();
        link.remove();

        // The download has its own copy by then.
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
    };

    /** The chats whose messages hold this text. Nothing when the server cannot say. */
    const searchText = useCallback(async (query: string): Promise<readonly SearchHit[]> => {

        const answer = await bridge.request<{ hits?: SearchHit[] }>(API.searchChats, { query });

        return answer.hits ?? [];

    }, []);

    /** Pins or archives a chat. The list is read again when the server says it changed. */
    const markChat = async (id: string, mark: ChatMark | null): Promise<void> => {

        const result = await bridge.request(API.markChat, { chatId: id, mark });

        if (result.problem)
            addToast(result.problem);
    };

    /** The alias dialog's answer. `undefined`: backed out. Empty: the folder's own name again. */
    const saveAlias = async (folder: string, key: string | undefined, alias: string | undefined): Promise<void> => {

        setAliasFor(undefined);

        if (alias === undefined)
            return;

        const result = await bridge.request(API.workspaceName, { folder, ...(key ? { key } : {}), name: alias });

        if (result.problem)
            addToast(result.problem);
    };

    /** Takes a workspace off the list, by its key. Its sessions stay. */
    const removeFolder = async (key: string): Promise<void> => {

        const result = await bridge.request(API.removeWorkspace, { key });

        if (result.problem)
            addToast(result.problem);
    };

    /** Archives a workspace, or brings it back, by its key. */
    const archiveWorkspace = async (key: string, archived: boolean): Promise<void> => {

        const result = await bridge.request(API.archiveWorkspace, { key, archived });

        if (result.problem)
            addToast(result.problem);
    };

    /** A folder's Delete all sessions. The server asks first, in this tab. */
    const deleteMany = async (chatIds: string[], where: string): Promise<void> => {

        const result = await bridge.request(API.deleteChats, { view: bridge.view, chatIds, where });

        if (result.problem)
            addToast(result.problem);
    };

    /**
     * A row's own Delete. Through the server, not the chat, so the
     * question can offer to keep a folder the delete leaves empty.
     */
    const deleteRow = async (id: string): Promise<void> => {

        const result = await bridge.request(API.deleteChats, { view: bridge.view, chatIds: [id], row: true });

        if (result.problem)
            addToast(result.problem);
    };

    /** Makes a Kiro session from the list an Eesha Code one, and goes to it. */
    const openKiro = async (row: KiroRow): Promise<void> => {

        const result = await bridge.request<{ chatId?: string }>(API.openKiro, { sessionId: row.sessionId });

        if (result.problem || !result.chatId)
            return addToast(result.problem ?? "Could not open the Kiro session.");

        openChat(result.chatId);
    };

    /** Rename or Delete on a Kiro row's menu. The server asks in this tab, then changes it in Kiro; the session is not opened. */
    const changeKiro = async (route: string, row: KiroRow): Promise<void> => {

        const result = await bridge.request(route, { view: bridge.view, sessionId: row.sessionId });

        if (result.problem)
            addToast(result.problem);
    };

    /** Goes to a chat at its address - with no page load (pageRoute.ts `goTo`). */
    const openChat = (next: string): void => {

        if (next !== chatId || settings || unknown || moved)
            bridge.switchTo(next);
    };

    return { newChat, answer, saveFolders, exportChat, searchText, markChat, saveAlias, removeFolder, archiveWorkspace, deleteMany, deleteRow, openKiro, changeKiro, openChat };
}
