/*
 * The first message of a new session, kept in the tab's storage while the
 * page loads the session. Two kinds:
 *
 * - From the Send button of the start page or a workspace page: sent as
 *   soon as the session's page is drawn, the same as pressing Send there.
 * - From anywhere else (a spec phase, Spec Kit's New spec): only put in
 *   the message box, for the person to read and send.
 *
 * No React and no browser here, so it is tested on its own
 * (src/server/__tests__/firstText.test.ts).
 */

/** Where the first message waits for its new session's page to load. */
export const FIRST_TEXT_KEY = "eesha.firstText";

/** What is kept in storage. */
export interface FirstText {
    chatId: string;
    text: string;

    /** True: send it on arrival. Otherwise it only goes in the message box. */
    send?: boolean;

    /** Full paths put in the message box as file chips, before the text - Write a style with AI's. */
    files?: string[];
}

/** What the chat view is told on arrival: send the text, or put it in the box. */
export type FirstTextMessage = { type: "sendText"; text: string } | { type: "addText"; text: string };

/** What to keep in storage for this session. */
export function firstTextValue(chatId: string, text: string, send: boolean, files: readonly string[] = []): string {

    return JSON.stringify({ chatId, text, ...(send ? { send: true } : {}), ...(files.length ? { files: [...files] } : {}) } satisfies FirstText);
}

/**
 * The files to put in the message box before the text, from what storage
 * holds - none when it holds nothing for this session, or nothing usable.
 */
export function firstTextFiles(stored: string | null, chatId: string): string[] {

    let first: Partial<Record<keyof FirstText, unknown>> | null;

    try {

        first = JSON.parse(stored ?? "null") as typeof first;

    } catch {

        return [];
    }

    if (!first || first.chatId !== chatId || !Array.isArray(first.files))
        return [];

    return first.files.filter((one): one is string => typeof one === "string" && one.length > 0);
}

/**
 * The message for the chat view, from what storage holds - undefined when
 * it holds nothing for this session or holds something broken.
 */
export function firstTextMessage(stored: string | null, chatId: string): FirstTextMessage | undefined {

    let first: Partial<Record<keyof FirstText, unknown>> | null;

    try {

        first = JSON.parse(stored ?? "null") as typeof first;

    } catch {

        return undefined;
    }

    if (!first || first.chatId !== chatId || typeof first.text !== "string")
        return undefined;

    return { type: first.send === true ? "sendText" : "addText", text: first.text };
}
