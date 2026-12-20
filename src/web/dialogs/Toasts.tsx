import { useCallback, useMemo } from "react";
import { LibraryToasts } from "../../view/ui";

export interface Toast {

    id: number;

    text: string;

    /** A chat waiting for an answer - the toast opens it. */
    chatId?: string;

    /** The server's own button on it, and the chat it is about. Shown only while that chat is on screen. */
    offer?: { id: number; action: string; chatId: string };
}

/** Short notices, top right. A plain note goes by itself; one with a button stays until closed. Open shows a waiting chat; an offer's button tells the server. */
export function Toasts({ toasts, shownChat, onClose, onOpen, onOffer }: {
    toasts: Toast[];
    shownChat: string | undefined;
    onClose(id: number): void;
    onOpen(chatId: string): void;
    onOffer(id: number, action: string): void;
}) {

    const items = useMemo(() => toasts
        .filter(toast => !toast.offer || toast.offer.chatId === shownChat)
        .map(toast => {

            const actionLabel = toast.offer?.action ?? (toast.chatId ? "Open" : undefined);

            return { id: toast.id, text: toast.text, ...(actionLabel ? { actionLabel } : {}) };
        }), [toasts, shownChat]);

    const act = useCallback((id: number) => {

        const toast = toasts.find(one => one.id === id);

        if (toast?.offer)
            onOffer(toast.offer.id, toast.offer.action);
        else if (toast?.chatId)
            onOpen(toast.chatId);

    }, [toasts, onOpen, onOffer]);

    return <LibraryToasts toasts={items} onClose={onClose} onAction={act} />;
}
