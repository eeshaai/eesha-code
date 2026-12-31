import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { samePath } from "../../core/agent/permissions";
import { logger } from "../../core/logging/logger";
import { openFolder, openWithSystem, runsWhenOpened, showInFolder } from "../../core/process/openWithSystem";
import type { TurnChanges } from "../../core/models/run";
import { contentAt } from "../../chat/turnSnapshot";
import { isHtmlName } from "../../shared/design";
import { isInside } from "../folders";
import { eeshaHome } from "../paths";
import { type DiffFrom, type ReviewFile } from "../protocol";
import { moveToTrash } from "../storage";
import { MAX_LARGE_BYTES, MAX_SHOWN_BYTES, type ServerChatHost } from "../ServerChatHost";

/*
 * Files the page shows: a file the thread links to, diffs of a turn, Review all, and undoing a file the turn added.
 */

/**
 * Shows a file the thread links to, in the page. Only a file inside
 * the chat's folders or its scratch folder: the link is in text the
 * agent wrote, and could name any path. A text file in ~/.eesha is shown
 * too. Any other file outside them is handed to the system to open in its
 * own app (see `openOutside`).
 *
 * `listed`: a file the runtime's context window lists - see
 * `ChatHost.openFile`. Shown wherever it is, and remembered, so the
 * tab that shows it can read it again (see {@link mayShow}).
 */
export function openFile(chatHost: ServerChatHost, file: string, listed = false): void {

    if (!chatHost.chat)
        return;

    const chat = chatHost.chat;

    const absolute = placeOf(chatHost, file);

    const allowed = listed || [...chatHost.folderList, chatHost.scratchFolder()].some(folder => isInside(folder, absolute));

    // A folder, wherever it is, opens in Explorer or Finder.
    if (openIfFolder(absolute))
        return;

    // A design of this session: its own tab, which draws it.
    const artifacts = chatHost.artifactsFolder();

    if (artifacts && samePath(path.dirname(absolute), artifacts) && isHtmlName(absolute) && fs.existsSync(absolute))
        return chatHost.server.toPage(chat, { type: "eesha.design", path: absolute, show: true });

    const read = allowed || isInside(eeshaHome(), absolute) ? readShown(absolute) : undefined;

    // Outside the chat's folders: the system opens it in its own app. So
    // does a picture in ~/.eesha, which a tab cannot show.
    if (!read || (!allowed && "problem" in read && !read.large))
        return openOutside(chatHost, file, absolute);

    if (listed) {

        // Another chat is on this tab now: what the last one was shown is not this one's.
        if (chatHost.listedFor !== chat.chatId)
            chatHost.listedFiles = [];

        chatHost.listedFor = chat.chatId;

        if (!chatHost.listedFiles.some(one => samePath(one, absolute)))
            chatHost.listedFiles.push(absolute);
    }

    chatHost.server.toPage(chat, "text" in read
        ? { type: "eesha.file", path: absolute, text: read.text }
        : read.large || read.unshown
            ? { type: "eesha.file", path: absolute, asks: true }
            : { type: "eesha.file", path: file, problem: read.problem });
}

/**
 * The full path of a file or folder the thread names. A relative one is
 * looked for in the folder the agent works in, then in the chat's other
 * folders, its scratch folder and its artifacts folder: the AI may name a
 * file it made there by its name alone. The first place that has it
 * counts. When none has, it is the one in the agent's own folder.
 */
function placeOf(chatHost: ServerChatHost, file: string): string {

    // `~/` is the home folder, as the AI writes it.
    const named = /^~[\\/]/.test(file) ? path.join(os.homedir(), file.slice(2)) : file;

    const places = [...chatHost.folders(), chatHost.scratchFolder(), chatHost.artifactsFolder()]
        .filter(folder => folder !== undefined)
        .map(folder => path.resolve(folder, named));

    return places.find(place => fs.existsSync(place)) ?? places[0];
}

/**
 * A file a reply names, outside the chat's folders, after the person
 * clicked it: handed to the system to open in its own app. A program or
 * script is not - the system would run it (see openWithSystem.ts). It
 * opens as a tab, which asks first and then shows its text. A path that
 * is not there says so. Nothing is read here.
 */
function openOutside(chatHost: ServerChatHost, file: string, absolute: string): void {

    const chat = chatHost.chat!;
    const say = (problem: string) => chatHost.server.toPage(chat, { type: "eesha.file", path: file, problem });

    if (!fs.existsSync(absolute))
        return say(`Could not find ${absolute}.`);

    if (runsWhenOpened(absolute))
        return chatHost.server.toPage(chat, { type: "eesha.file", path: absolute, asks: true });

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
 * What {@link readShown} gives. `large`: shown once the person says yes.
 * `unshown`: the file is there but a tab cannot show it, so its tab offers
 * to show it in its folder - and with `app`, to open it in its own app.
 */
export type Shown = { text: string } | { problem: string; large?: true; unshown?: true; app?: true };

/**
 * A file's text, for the page to show - a thread link or the files pane.
 * Not a folder, not binary, not past 2 MB; each says why it is not shown.
 * One past 2 MB and up to 10 MB says `large`: it is read with `openLarge`,
 * once the person said to open it.
 */
export function readShown(absolute: string, openLarge = false): Shown {

    // Set once the file is known to be there.
    let there = false;

    try {

        const stat = fs.statSync(absolute);

        if (!stat.isFile())
            return { problem: "Not a file." };

        there = true;

        // A program or script gets no such offer: the system would run it.
        const app = runs(absolute) ? {} : { app: true as const };

        if (isBinary(firstBytes(absolute)))
            return { problem: "Not a text file, so it cannot be shown here.", unshown: true, ...app };

        const size = `${(stat.size / 1024 / 1024).toFixed(1)} MB`;

        if (stat.size > MAX_LARGE_BYTES)
            return { problem: `Too large to show here (${size}).`, unshown: true, ...app };

        if (stat.size > MAX_SHOWN_BYTES && !openLarge)
            return { problem: `This file is large (${size}), so the page may be slow with it.`, large: true };

        return { text: fs.readFileSync(absolute, "utf8") };

    } catch (error) {

        return { problem: (error as Error).message, ...(there ? { unshown: true as const } : {}) };
    }
}

/** Opens `absolute` in Explorer or Finder when it is a folder. False when it is not one. */
export function openIfFolder(absolute: string): boolean {

    try {

        if (!fs.statSync(absolute).isDirectory())
            return false;

    } catch {

        return false;
    }

    openFolder(absolute, error => logger.warning(`Eesha Code: could not open ${absolute}. ${error.message}`));

    return true;
}

/** A file tab's "Show in folder" - see `API.showInFolder`. */
export function showFileInFolder(value: unknown): { ok: true } | { problem: string } {

    if (typeof value !== "string" || !path.isAbsolute(value))
        return { problem: "Not a full file path." };

    const file = path.resolve(value);

    if (!fs.existsSync(file))
        return { problem: `Could not find ${file}.` };

    return showInFolder(file, error => logger.warning(`Eesha Code: could not show ${file} in its folder. ${error.message}`))
        ? { ok: true }
        : { problem: "Could not open its folder." };
}

/** Whether the system would run this file. A link counts as the file it points to. */
function runs(absolute: string): boolean {

    return runsWhenOpened(absolute) || runsWhenOpened(fs.realpathSync(absolute));
}

/** A file tab's "Open in its app": hands the file to the system - see `API.openInApp`. */
export function openInApp(value: unknown): { ok: true } | { problem: string } {

    if (typeof value !== "string" || !path.isAbsolute(value))
        return { problem: "Not a full file path." };

    const file = path.resolve(value);

    try {

        if (!fs.statSync(file).isFile())
            return { problem: "Not a file." };

        if (runs(file))
            return { problem: "This is a program or script, so it is not opened from here." };

    } catch (error) {

        return { problem: (error as Error).message };
    }

    return openWithSystem(file, error => logger.warning(`Eesha Code: could not open ${file}. ${error.message}`))
        ? { ok: true }
        : { problem: "Could not open it in its app." };
}

/** Where a turn's diff came from, for the page's address. */
export function diffFrom(changed: { root: string; before: string; after: string }, file: string): DiffFrom {

    return { root: changed.root, before: changed.before, after: changed.after, file };
}

/** The first 8 KB of a file - enough for {@link isBinary}, without reading a large file whole. */
function firstBytes(file: string): Buffer {

    const bytes = Buffer.alloc(8192);
    const open = fs.openSync(file, "r");

    try {

        return bytes.subarray(0, fs.readSync(open, bytes, 0, bytes.length, 0));

    } finally {

        fs.closeSync(open);
    }
}

/** A NUL byte in the first 8 KB: not text. */
export function isBinary(bytes: Buffer): boolean {

    return bytes.subarray(0, 8192).includes(0);
}
