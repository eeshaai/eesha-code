import * as fs from "fs";
import * as path from "path";

import { chatEventsPath, eventsRoot } from "../core/events/eventFile";
import { currentEvents, type RunEvent } from "../core/events/runEvents";
import { eeshaPath, readJson, writeAtomic } from "./paths";
import { isChatId } from "./sessions";

/*
 * The side chats' files (docs/phase-2/7-side-chat.md). A side chat starts
 * from a copy of a session's conversation up to one message, only reads,
 * and the session never sees it.
 *
 *   ~/.eesha/side/<session id>/side.json   the session's side chats
 *   ~/.eesha/side/<session id>/state.json  their saved picks
 *
 * Nothing of a side chat is in `sessions/`, `state.json` or the
 * no-workspace `events/` folder, so no session list, search or start page
 * ever shows one.
 */

/** One side chat of a session. */
export interface SavedSideChat {

    chatId: string;

    /** Which of the session's messages it starts from: the how-manyth message of the person, from 0. */
    index: number;

    /** The AI's message after that one, from 0. Absent: the person's own message. */
    part?: number;

    /** How that message starts, for the panel's list. */
    text: string;

    /** When that message was written. */
    at: number;

    /** The runtime it runs on, which is the session's. It never changes. */
    provider: string;
}

/** The longest start of a message kept for the list. */
export const SIDE_TEXT_LIMIT = 200;

/** `~/.eesha/side/<session id>`. The side chats' own history is filed under this folder's name too. */
export function sideDir(mainId: string): string {

    return eeshaPath("side", mainId);
}

/** Where a session's side chats keep their saved picks. */
export function sideStateFile(mainId: string): string {

    return path.join(sideDir(mainId), "state.json");
}

function sideFile(mainId: string): string {

    return path.join(sideDir(mainId), "side.json");
}

function isSide(value: unknown): value is SavedSideChat {

    const one = value as Partial<SavedSideChat> | null | undefined;

    return Boolean(one) && isChatId(one!.chatId)
        && Number.isInteger(one!.index) && one!.index! >= 0
        && (one!.part === undefined || (Number.isInteger(one!.part) && one!.part >= 0))
        && typeof one!.text === "string" && typeof one!.at === "number"
        && typeof one!.provider === "string" && one!.provider !== "";
}

/** A session's side chats, in the order of the messages they start from. */
export function readSides(mainId: string): SavedSideChat[] {

    const saved = isChatId(mainId) ? readJson(sideFile(mainId)) as { chats?: unknown } | null | undefined : undefined;

    return Array.isArray(saved?.chats)
        ? saved.chats.filter(isSide).sort((left, right) => left.index - right.index || (left.part ?? -1) - (right.part ?? -1))
        : [];
}

/** Saves a session's side chats. None left: their whole folder and history go. */
export function writeSides(mainId: string, chats: readonly SavedSideChat[]): void {

    if (chats.length)
        return writeAtomic(sideFile(mainId), JSON.stringify({ chats }, undefined, 2) + "\n");

    for (const folder of [sideDir(mainId), eventsRoot(sideDir(mainId))])
        fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
}

/** The sessions that have side chats. */
function sidedSessions(): string[] {

    try {

        return fs.readdirSync(eeshaPath("side")).filter(isChatId);

    } catch {

        return [];
    }
}

/** The session and the side chat this id names. Nothing: it is not a side chat's. */
export function sideOfChat(chatId: string): { mainId: string; side: SavedSideChat } | undefined {

    for (const mainId of sidedSessions()) {

        const side = readSides(mainId).find(one => one.chatId === chatId);

        if (side)
            return { mainId, side };
    }

    return undefined;
}

/** Where one side chat's history is. */
export function sideEventsPath(mainId: string, chatId: string): string {

    return chatEventsPath(sideDir(mainId), chatId);
}

/** Every side chat's history file - the Kiro sessions they name are ours, not Kiro's own. */
export function sideEventFiles(): string[] {

    return sidedSessions().flatMap(mainId => readSides(mainId).map(one => sideEventsPath(mainId, one.chatId)));
}

/**
 * The Kiro sessions of side chats being made or deleted since the server
 * started. Kiro has them a moment before they are saved and a moment
 * after they are gone here, and its list read then would show one as a
 * Kiro session of its own.
 */
export const passingCopies = new Set<string>();

/** A message of the person, in a chat's history. */
export function isPrompt(event: RunEvent): boolean {

    return event.kind === "prompt" && event.ownerId === "chat";
}

/**
 * The first message of the person the runtime's conversation still holds:
 * the first one after the newest Handover, or after a go back that started
 * a new conversation. A side chat can start from that one on.
 */
export function firstHeld(events: readonly RunEvent[]): number {

    let prompts = 0;
    let first = 0;

    for (const event of currentEvents(events)) {

        if (isPrompt(event))
            prompts++;
        else if (event.kind === "handover" || event.kind === "rewound")
            first = prompts;
    }

    return first;
}
