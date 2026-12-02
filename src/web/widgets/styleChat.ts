/*
 * The style a chat writes - Write a style with AI. A line over the chat
 * names the style, and Eesha Code checks the style after each turn that
 * changed a file in its folder.
 *
 * Kept in this browser, by chat, the same way a chat's tie to a spec is
 * (watchedSpec.ts). Nothing is written on the server: the chat stays a
 * normal chat, with its own prompt and model.
 *
 * No React and no browser globals besides localStorage, so the parts
 * below are tested on their own (src/server/__tests__/styleChat.test.ts).
 */

import type { StyleChat } from "../../server/protocol";

const key = (chatId: string) => `eesha.widget.style:${chatId}`;

export function readStyleChat(chatId: string | undefined): StyleChat | undefined {

    if (!chatId)
        return undefined;

    try {

        return styleChatFrom(localStorage.getItem(key(chatId)));

    } catch {

        // No storage: the chat writes no style as far as this page knows.
        return undefined;
    }
}

export function writeStyleChat(chatId: string, style: StyleChat): void {

    try {

        localStorage.setItem(key(chatId), JSON.stringify(style));

    } catch {

        // Storage full or blocked: the line shows for this page load only.
    }
}

/** A kept style, read back - nothing when it is missing or broken. */
export function styleChatFrom(kept: string | null): StyleChat | undefined {

    try {

        const style = JSON.parse(kept ?? "null") as Partial<Record<keyof StyleChat, unknown>> | null;

        return style && typeof style.id === "string" && style.id
            && typeof style.folder === "string" && style.folder
            && typeof style.workspace === "string" && style.workspace
            ? { id: style.id, folder: style.folder, workspace: style.workspace }
            : undefined;

    } catch {

        return undefined;
    }
}

/**
 * The style's folder as the line over the chat shows it: from the last
 * `.eesha` folder on, with forward slashes - `.eesha/styles/team-flow`.
 * The full path when it has no `.eesha` folder.
 */
export function styleFolderLabel(folder: string): string {

    const parts = folder.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
    const at = parts.lastIndexOf(".eesha");

    return at < 0 ? parts.join("/") : parts.slice(at).join("/");
}

/**
 * What the chat's turns changed inside the style's folder, as one string
 * that is different after every turn that changes one of those files
 * again. The check runs when it changes. Empty: no turn changed a file
 * there yet.
 */
export function styleChanges(files: readonly { path: string; after: string }[], folder: string): string {

    const inside = folder.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() + "/";

    return files
        .filter(file => file.path.replace(/\\/g, "/").toLowerCase().startsWith(inside))
        .map(file => `${file.path}|${file.after}`)
        .sort()
        .join("\n");
}
