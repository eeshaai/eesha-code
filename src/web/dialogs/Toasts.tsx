import { useCallback, useMemo } from "react";
import { LibraryToasts } from "../../view/ui";

export interface Toast {

    id: number;

    text: string;

    /** A chat waiting for an answer - the toast opens it. */
    chatId?: string;
}

/** Short notices, top right. A plain note goes by itself; one about a waiting chat stays until closed, and Open shows that chat. */
export function Toasts({ toasts, onClose, onOpen }: { toasts: Toast[]; onClose(id: number): void; onOpen(chatId: string): void }) {

    const items = useMemo(() => toasts.map(toast => ({ id: toast.id, text: toast.text, ...(toast.chatId ? { actionLabel: "Open" } : {}) })), [toasts]);

    const open = useCallback((id: number) => {

        const chatId = toasts.find(toast => toast.id === id)?.chatId;

        if (chatId)
            onOpen(chatId);

    }, [toasts, onOpen]);

    return <LibraryToasts toasts={items} onClose={onClose} onAction={open} />;
}
