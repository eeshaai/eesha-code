/*
 * What this browser remembers of a chat, in localStorage, under one key
 * per chat (`eesha.chat.<chat id>`):
 *
 *   draft   the text typed in its message box and not sent
 *   seen    when the chat was last on screen, for the "New since you
 *           left" line
 *
 * A deleted chat's key goes when the chat list no longer has the chat -
 * see `dropSavedOfGoneChats`.
 */

interface ChatSaved {

    draft?: string;

    seen?: number;

    /** When this was last written, in ms. */
    at: number;

    /** The chat list had this chat once, so when it is missing there it was deleted. */
    listed?: boolean;
}

const PREFIX = "eesha.chat.";

/**
 * How long a chat that was never in the list is remembered. A new session
 * with no message yet and a side chat are not in the list, and they are
 * not deleted chats.
 */
export const KEEP_UNLISTED_MS = 30 * 24 * 60 * 60 * 1000;

function read(key: string): ChatSaved | undefined {

    try {

        const saved = JSON.parse(localStorage.getItem(key) ?? "null") as ChatSaved | null;

        return saved && typeof saved === "object" ? saved : undefined;

    } catch {

        return undefined;
    }
}

/** Changes a chat's saved values. A browser that blocks storage remembers nothing. */
function write(chatId: string, change: Pick<ChatSaved, "draft" | "seen">): void {

    const key = PREFIX + chatId;

    try {

        localStorage.setItem(key, JSON.stringify({ ...read(key), ...change, at: Date.now() }));

    } catch {

        // Blocked or full: the text stays in the box, it is just not kept.
    }
}

/** The text typed in this chat and not sent. Empty: none. */
export function readDraft(chatId: string): string {

    const draft = read(PREFIX + chatId)?.draft;

    return typeof draft === "string" ? draft : "";
}

export function writeDraft(chatId: string, draft: string): void {

    if (draft !== readDraft(chatId))
        write(chatId, { draft: draft || undefined });
}

/** When this chat was last on screen in this browser, in ms. Nothing: never. */
export function readSeen(chatId: string): number | undefined {

    const seen = read(PREFIX + chatId)?.seen;

    return typeof seen === "number" ? seen : undefined;
}

export function writeSeen(chatId: string, seen: number): void {

    write(chatId, { seen });
}

/**
 * Forgets the chats that were deleted. `chatIds` is the whole chat list
 * the server just sent. A chat the list never had is forgotten after
 * {@link KEEP_UNLISTED_MS}.
 */
export function dropSavedOfGoneChats(chatIds: Iterable<string>, now = Date.now()): void {

    try {

        const here = new Set(chatIds);
        const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
            .filter((key): key is string => key !== null && key.startsWith(PREFIX));

        for (const key of keys) {

            const saved = read(key);

            if (here.has(key.slice(PREFIX.length))) {

                if (saved && !saved.listed)
                    localStorage.setItem(key, JSON.stringify({ ...saved, listed: true }));
            }
            else if (!saved || saved.listed || !(now - saved.at < KEEP_UNLISTED_MS))
                localStorage.removeItem(key);
        }

    } catch {

        // Storage blocked: there is nothing saved to remove.
    }
}
