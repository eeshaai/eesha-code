/*
 * Where a steps card keeps your ticks: the browser's localStorage, so a
 * reload or a visit the next day shows the same ticks and the same open
 * step. One key per card:
 *
 *   eesha.steps.chat.<chat id>.<hash of the fence text>   in a chat
 *   eesha.steps.doc.<hash of the fence text>              anywhere else (the spec page)
 *
 * A chat's keys go when the chat does - see `dropStepsOfGoneChats`.
 */

export interface StepsState {

    /** The steps ticked done, by their place in the list (0 is the first). */
    done: number[];

    /** The step that is open. */
    current: number;
}

const PREFIX = "eesha.steps.";
const CHAT_PREFIX = PREFIX + "chat.";

/** The key a card's ticks are saved under. `chatId` is left out outside a chat. */
export function stepsKey(hash: string, chatId?: string): string {

    return chatId ? `${CHAT_PREFIX}${chatId}.${hash}` : `${PREFIX}doc.${hash}`;
}

/** The saved ticks, or none when nothing is saved or the browser blocks storage. */
export function readSteps(key: string, count: number): StepsState | undefined {

    try {

        const raw = localStorage.getItem(key);

        if (!raw)
            return undefined;

        const saved = JSON.parse(raw) as Partial<StepsState>;
        const inList = (index: unknown): index is number => Number.isInteger(index) && (index as number) >= 0 && (index as number) < count;

        return {
            done: Array.isArray(saved.done) ? saved.done.filter(inList) : [],
            current: inList(saved.current) ? saved.current : 0
        };

    } catch {

        return undefined;
    }
}

/** Saves the ticks. A browser that blocks storage keeps them for this page only. */
export function writeSteps(key: string, state: StepsState): void {

    try {

        localStorage.setItem(key, JSON.stringify(state));

    } catch {

        // Nothing to do: the card still works, it just forgets on reload.
    }
}

/**
 * Removes the saved ticks of every chat that is not in `chatIds` - the
 * full chat list the server just sent. A deleted chat leaves nothing
 * behind in the browser.
 */
export function dropStepsOfGoneChats(chatIds: Iterable<string>): void {

    try {

        const kept = new Set(chatIds);
        const gone: string[] = [];

        for (let index = 0; index < localStorage.length; index++) {

            const key = localStorage.key(index);

            if (!key?.startsWith(CHAT_PREFIX))
                continue;

            // The chat id is everything up to the last dot; the hash has none.
            const rest = key.slice(CHAT_PREFIX.length);
            const chatId = rest.slice(0, rest.lastIndexOf("."));

            if (!kept.has(chatId))
                gone.push(key);
        }

        for (const key of gone)
            localStorage.removeItem(key);

    } catch {

        // Storage blocked: there is nothing saved to remove.
    }
}
