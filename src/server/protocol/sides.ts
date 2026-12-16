
/*
 * The side chats of a session, as its page gets them (docs/phase-2/7-side-chat.md).
 */

/** One side chat. */
export interface SideChatRow {

    chatId: string;

    /** The message of the person it starts from, the how-manyth, from 0. */
    index: number;

    /** The AI's message after that one, from 0. Absent: the person's own. */
    part?: number;

    /** How that message starts. */
    text: string;

    /** When that message was written. */
    at: number;

    /** Its agent is answering now. */
    working?: true;

    /** Something was said in it: deleting it asks first. */
    said?: true;
}

export interface SideChatsView {

    /** The session they belong to. */
    chatId: string;

    /** Whether a new one can be made: the session runs on Kiro or Claude. */
    on: boolean;

    /** The first message of the person a new one can start from - after the newest Handover. */
    from: number;

    /** While a turn runs: its first message. From this one on there is none yet. */
    until?: number;

    chats: SideChatRow[];
}
