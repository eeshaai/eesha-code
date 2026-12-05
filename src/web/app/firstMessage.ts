import { useEffect, useRef } from "react";

import { API, type ChatInfo } from "../../server/protocol";
import { bridge } from "../bridge";
import { FIRST_TEXT_KEY, firstTextFiles, type FirstTextMessage, firstTextMessage } from "../firstText";
import { fileName } from "./helpers";

/*
 * A new session's first message: sent, or put in its message box, once
 * its chat is drawn.
 */

export function useFirstMessage(chat: ChatInfo | undefined, chatId: string | undefined): void {

    /** Sessions whose first message the server was asked for - asked once each. */
    const askedFirst = useRef(new Set<string>());

    // A first message kept for this session (see firstText.ts): sent, or
    // put in the message box, once the chat is drawn. Taken out of storage
    // so a reload does not do it again.
    useEffect(() => {

        if (!chat || chat.chatId !== chatId)
            return;

        let message: FirstTextMessage | undefined;
        let files: string[] = [];

        try {

            const stored = sessionStorage.getItem(FIRST_TEXT_KEY);

            message = firstTextMessage(stored, chatId);
            files = firstTextFiles(stored, chatId);

            if (message)
                sessionStorage.removeItem(FIRST_TEXT_KEY);

        } catch {

            return;
        }

        // The files first, so the chips are in the box before the text is sent or read.
        const tell = (told: FirstTextMessage, chips: readonly string[]) => setTimeout(() => {

            if (chips.length)
                bridge.toView({ type: "addFiles", files: chips.map(path => ({ path, name: fileName(path) })) });

            bridge.toView(told);
        }, 0);

        if (message) {

            tell(message, files);

            return;
        }

        // A window of its own (File explorer's Chat about this) cannot read
        // the storage of the window that started the session: the server
        // keeps that first message instead, and gives it once.
        if (askedFirst.current.has(chatId))
            return;

        askedFirst.current.add(chatId);

        bridge.request<{ first?: { text: string; files: string[] } }>(API.firstText, { chatId })
            .then(answer => answer.first && tell({ type: "sendText", text: answer.first.text }, answer.first.files))
            .catch(() => undefined);

    }, [chat, chatId]);
}
