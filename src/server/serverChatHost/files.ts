import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { samePath } from "../../core/agent/permissions";
import { openWithSystem, runsWhenOpened } from "../../core/process/openWithSystem";
import type { TurnChanges } from "../../core/models/run";
import { contentAt } from "../../chat/turnSnapshot";
import { isInside } from "../folders";
import { type DiffFrom, type ReviewFile } from "../protocol";
import { moveToTrash } from "../storage";
import { MAX_SHOWN_BYTES, type ServerChatHost } from "../ServerChatHost";

/*
 * Files the page shows: a file the thread links to, diffs of a turn, Review all, and undoing a file the turn added.
 */

/**
 * Shows a file the thread links to, in the page. Only a file inside
 * the chat's folders or its scratch folder: the link is in text the
 * agent wrote, and could name any path. A file outside them is handed
 * to the system to open in its own app (see `openOutside`).
 *
 * `listed`: a file the runtime's context window lists - see
 * `ChatHost.openFile`. Shown wherever it is, and remembered, so the
 * tab that shows it can read it again (see {@link mayShow}).
 */
export function openFile(chatHost: ServerChatHost, file: string, listed = false): void {

    if (!chatHost.chat)
        return;

    const chat = chatHost.chat;

    const root = chatHost.inScratch() ? chatHost.scratchFolder() : chatHost.folderList[0];

    // `~/` is the home folder, as the AI writes it.
    const absolute = path.resolve(root, /^~[\\/]/.test(file) ? path.join(os.homedir(), file.slice(2)) : file);

    const allowed = listed || [...chatHost.folderList, chatHost.scratchFolder()].some(folder => isInside(folder, absolute));

    // Outside the chat's folders: the system opens it in its own app.
    if (!allowed)
        return openOutside(chatHost, file, absolute);

    if (listed) {

        // Another chat is on this tab now: what the last one was shown is not this one's.
        if (chatHost.listedFor !== chat.chatId)
            chatHost.listedFiles = [];

        chatHost.listedFor = chat.chatId;

        if (!chatHost.listedFiles.some(one => samePath(one, absolute)))
            chatHost.listedFiles.push(absolute);
    }

    const read = readShown(absolute);

    chatHost.server.toPage(chat, "text" in read
        ? { type: "eesha.file", path: absolute, text: read.text }
        : { type: "eesha.file", path: file, problem: read.problem });
}

/**
 * A file a reply names, outside the chat's folders, after the person
 * clicked it: handed to the system to open in its own app. A program or
 * script is not - the system would run it (see openWithSystem.ts) - and
 * a path that is not there says so. Nothing is read here.
 */
function openOutside(chatHost: ServerChatHost, file: string, absolute: string): void {

    const chat = chatHost.chat!;
    const say = (problem: string) => chatHost.server.toPage(chat, { type: "eesha.file", path: file, problem });

    if (!fs.existsSync(absolute))
        return say(`Could not find ${absolute}.`);

    if (runsWhenOpened(absolute))
        return say(`${absolute} is a program or script, so it is not opened from chat. Open it yourself if you trust it.`);

    if (!openWithSystem(absolute, error => say(`Could not open ${absolute}: ${error.message}`)))
        say(`Could not open ${absolute}.`);
}

/**
 * Whether the page may read this file although it is outside the
 * chat's folders: only a context-window file this chat was already
 * shown - see {@link openFile}. `absolute` is a full, resolved path.
 */
export function mayShow(chatHost: ServerChatHost, absolute: string): boolean {

    return chatHost.listedFor !== undefined
        && chatHost.listedFor === chatHost.chat?.chatId
        && chatHost.listedFiles.some(one => samePath(one, absolute));
}

/** Before the turn against the file as it is now - deleted and not put back, an empty right side. */
export async function showDiff(chatHost: ServerChatHost, changed: Omit<TurnChanges, "files">, file: string, absolute: string): Promise<void> {

    if (!chatHost.chat)
        return;

    chatHost.server.toPage(chatHost.chat, { type: "eesha.diff", ...await diffOf(chatHost, changed, file, absolute), from: diffFrom(changed, file) });
}

/** One turn's own change to the file, from its two snapshots - the changed-files panel. */
export async function showTurnDiff(chatHost: ServerChatHost, changed: Omit<TurnChanges, "files">, file: string): Promise<void> {

    if (!chatHost.chat)
        return;

    chatHost.server.toPage(chatHost.chat, { type: "eesha.diff", ...await diffOf(chatHost, changed, file), turn: true, from: diffFrom(changed, file) });
}

/** Review all: every file the turn changed, in one window. */
export async function showReview(chatHost: ServerChatHost, files: { changed: TurnChanges; file: string; absolute: string }[]): Promise<void> {

    if (!chatHost.chat)
        return;

    const shown: ReviewFile[] = [];

    for (const { changed, file, absolute } of files)
        shown.push({
            ...await diffOf(chatHost, changed, file, absolute),
            file,
            status: changed.files.find(one => one.path === file)?.status ?? "modified",
            changed
        });

    chatHost.server.toPage(chatHost.chat, { type: "eesha.review", files: shown });
}

/**
 * One file before the turn and now, as the page shows it. With no
 * `absolute`: before the turn and right after it, from the turn's
 * own snapshot.
 */
export async function diffOf(chatHost: ServerChatHost, changed: Omit<TurnChanges, "files">, file: string, absolute?: string): Promise<{ path: string; before?: string; after: string; binary?: boolean }> {

    // With several folders, the dialog says which repository the file is in.
    const label = chatHost.folderList.length > 1 ? `${path.basename(changed.root)}/${file}` : file;

    const before = await contentAt(changed.root, changed.before, file);

    let after: Buffer | undefined;

    if (absolute === undefined)
        after = await contentAt(changed.root, changed.after, file);

    else
        try {

            after = fs.readFileSync(absolute);

        } catch {

            // Deleted.
        }

    if ((before && isBinary(before)) || (after && isBinary(after)))
        return { path: label, after: "", binary: true };

    return {
        path: label,
        ...(before ? { before: before.toString("utf8") } : {}),
        after: after?.toString("utf8") ?? ""
    };
}

/**
 * A file the turn added, undone: moved to ~/.eesha/trash, not
 * deleted.
 */
export async function trash(chatHost: ServerChatHost, absolute: string): Promise<void> {

    await moveToTrash(absolute);
}

/**
 * A file's text, for the page to show - a thread link or the files pane.
 * Not a folder, not past 2 MB, not binary; each says why it is not shown.
 */
export function readShown(absolute: string): { text: string } | { problem: string } {

    try {

        const stat = fs.statSync(absolute);

        if (!stat.isFile())
            return { problem: "Not a file." };

        if (stat.size > MAX_SHOWN_BYTES)
            return { problem: `Too large to show here (${Math.round(stat.size / 1024)} KB). Open it in your editor: ${absolute}` };

        const bytes = fs.readFileSync(absolute);

        return isBinary(bytes)
            ? { problem: `Not a text file. Open it in another program: ${absolute}` }
            : { text: bytes.toString("utf8") };

    } catch (error) {

        return { problem: (error as Error).message };
    }
}

/** Where a turn's diff came from, for the page's address. */
export function diffFrom(changed: { root: string; before: string; after: string }, file: string): DiffFrom {

    return { root: changed.root, before: changed.before, after: changed.after, file };
}

/** A NUL byte in the first 8 KB: not text. */
export function isBinary(bytes: Buffer): boolean {

    return bytes.subarray(0, 8192).includes(0);
}
