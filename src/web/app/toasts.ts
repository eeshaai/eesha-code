import { useCallback, useState } from "react";

import type { Toast } from "../Dialogs";

/*
 * The toasts at the foot of the page.
 */

export function useToasts() {

    const [toasts, setToasts] = useState<Toast[]>([]);

    const addToast = useCallback((text: string, chatId?: string, offer?: Toast["offer"]) => {

        setToasts(current => [...current.slice(-4), { id: Date.now() + Math.random(), text, ...(chatId ? { chatId } : {}), ...(offer ? { offer } : {}) }]);
    }, []);

    const closeToast = useCallback((id: number) => setToasts(current => current.filter(toast => toast.id !== id)), []);

    return { toasts, addToast, closeToast };
}
