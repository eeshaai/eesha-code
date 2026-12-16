import type { LogEntry } from "../templates/logEntry";
import type { Turn } from "./turns";

/*
 * Which messages of the thread have a side chat or can have one - the
 * fork icon beside Copy (docs/phase-2/7-side-chat.md).
 */

/** The message a side chat starts from, the way the host knows it. */
export interface SideSpot {

    /** The person's message it belongs to: the how-manyth prompt line, from 0. */
    index: number;

    /** The AI's message after that one, from 0. Absent: the person's own message. */
    part?: number;

    /** The person's message as logged, so the host can check it is the same one. */
    prompt: string;

    /** The message itself, for the list of side chats. */
    text: string;

    /** When it was written. */
    at: number;
}

/** What the thread needs to know of a session's side chats. */
export interface ThreadSides {

    /** A new one can be made. */
    on: boolean;

    /** The first message of the person a new one can start from. */
    from: number;

    /** The running turn's first message: from it on there is none yet. */
    until?: number;

    chats: readonly { chatId: string; index: number; part?: number; working?: true }[];

    /** The one the panel shows now. */
    shown?: string;

    /** The fork icon of a message was clicked. */
    onPick(spot: SideSpot): void;
}

/** The fork icon of one message: it can have a side chat, has one, or its one is shown. */
export type SideMark = "none" | "has" | "shown";

/**
 * The messages a side chat can start from, by their turn's id: what the
 * person sent and what the agent itself said. Not a sub agent's text, a
 * message still being sent, or a line before the first message.
 */
export function sideSpots(entries: readonly LogEntry[], turns: readonly Turn[]): Map<string, SideSpot> {

    const spots = new Map<string, SideSpot>();

    /** The message of the person each line comes after, or is. */
    const under = new Map<string, number>();
    const prompts: LogEntry[] = [];

    for (const entry of entries) {

        if (entry.category === "prompt" && entry.pending === undefined)
            prompts.push(entry);

        under.set(entry.id, prompts.length - 1);
    }

    /** How many messages of the agent there were after each message of the person. */
    const said = new Map<number, number>();

    for (const turn of turns) {

        const index = under.get(turn.id) ?? -1;
        const prompt = prompts[index]?.message;

        if (prompt === undefined)
            continue;

        if (turn.shape === "user" && turn.prompt && turn.pending === undefined)
            spots.set(turn.id, { index, prompt, text: turn.text, at: turn.at });

        else if (turn.shape === "ai" && !turn.agent) {

            const part = said.get(index) ?? 0;

            said.set(index, part + 1);

            if (!turn.live)
                spots.set(turn.id, { index, part, prompt, text: turn.text, at: turn.at });
        }
    }

    return spots;
}

/** The side chat of one message, when it has one. */
export function sideOf<T extends { index: number; part?: number }>(chats: readonly T[], spot: { index: number; part?: number }): T | undefined {

    return chats.find(one => one.index === spot.index && one.part === spot.part);
}

/** How a message's fork icon is drawn. Nothing: no icon. */
export function sideMark(sides: ThreadSides, spot: SideSpot): { mark: SideMark; working: boolean } | undefined {

    const has = sideOf(sides.chats, spot);

    if (has)
        return { mark: has.chatId === sides.shown ? "shown" : "has", working: has.working === true };

    return sides.on && spot.index >= sides.from && (sides.until === undefined || spot.index < sides.until)
        ? { mark: "none", working: false }
        : undefined;
}
