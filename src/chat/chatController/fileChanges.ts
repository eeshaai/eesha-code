import * as fs from "fs";
import * as path from "path";

import { currentEvents } from "../../core/events/runEvents";
import { logger } from "../../core/logging/logger";
import type { ContextUsage, TurnChanges } from "../../core/models/run";
import { contextFiles } from "../../shared/contextFiles";
import type { ToChatHost } from "../../shared/chatMessages";
import { applyPicked, diffStamp, isPickedLines } from "../../view/diff/partApply";
import { changedBetween, contentAt, repoRoot, snapshot, withLineCounts } from "../turnSnapshot";
import type { ChatController } from "../ChatController";

/*
 * Files a turn changed: snapshots before the turn, the changes list, diffs, review and undo.
 */

/**
 * The git repositories a turn is watched in: each of the chat's
 * change folders'. Each once, however many folders sit in it.
 * Folders outside git are left out.
 */
export async function watchedRoots(controller: ChatController): Promise<string[]> {

    const folders = controller.host.changeFolders();

    const roots: string[] = [];

    for (const folder of folders) {

        const root = await repoRoot(folder);

        if (root && !roots.includes(root))
            roots.push(root);
    }

    return roots;
}

/** Each watched repository's working tree now. When git fails in one, that one is left out. */
export async function snapshotsBefore(controller: ChatController): Promise<{ root: string; tree: string }[]> {

    const taken: { root: string; tree: string }[] = [];

    for (const root of await watchedRoots(controller))
        try {

            taken.push({ root, tree: await snapshot(root) });

        } catch (error) {

            // Never worth holding the message back for.
            logger.warning(`Chat: no snapshot of ${root} before the turn, so the files it changed there will not be listed. ${(error as Error).message}`);
        }

    return taken;
}

/**
 * Lists what the turn changed, as one line the view draws as the
 * changed-files bar - the first repository with changes in
 * `changed`, any others in `changedMore`.
 */
export async function postChanges(controller: ChatController, before: readonly { root: string; tree: string }[]): Promise<void> {

    const found: TurnChanges[] = [];

    for (const { root, tree } of before)
        try {

            const after = await snapshot(root);
            const files = await changedBetween(root, tree, after);

            // With each file's lines added and removed, for the Changes tab.
            if (files.length)
                found.push({ root, before: tree, after, files: await withLineCounts(root, tree, after, files) });

        } catch (error) {

            logger.warning(`Chat: could not list the files the turn changed in ${root}. ${(error as Error).message}`);
        }

    if (!found.length)
        return;

    const count = found.reduce((sum, one) => sum + one.files.length, 0);

    // With several repositories, each path says which one it is in.
    const paths = found.flatMap(one =>
        one.files.map(file => found.length > 1 ? `${path.basename(one.root)}/${file.path}` : file.path));

    controller.post({
        type: "log",
        stream: "system",
        text: `Changed ${count === 1 ? "1 file" : `${count} files`}: ${paths.join(", ")}\n`,
        meta: { kind: "files.changed", changed: found[0], ...(found.length > 1 ? { changedMore: found.slice(1) } : {}) }
    });
}

/**
 * Checked, not trusted: the snapshot and path come back from the
 * page. The root must be one of the repositories this chat
 * watches, and the path must stay inside it.
 */
export async function ownFile(controller: ChatController, changed: { root: string }, file: string): Promise<string | undefined> {

    const root = (await watchedRoots(controller)).find(one => one === path.resolve(changed.root));

    if (!root)
        return undefined;

    const absolute = path.resolve(root, file);

    return absolute.startsWith(root + path.sep) ? absolute : undefined;
}

/**
 * A file row of the context window was clicked - a steering file, a
 * CLAUDE.md. Such a file can be outside the chat's folders, so it is
 * shown only when the newest context window the runtime reported
 * lists it: the page could send any path.
 */
export function openContextFile(controller: ChatController, file: string): void {

    let context: ContextUsage | undefined;

    for (const event of currentEvents(controller.events.read()))
        if (event.context)
            context = event.context;

    if (!context || !contextFiles(context).includes(file))
        return controller.host.note("That file is not in the context window any more.");

    controller.host.openFile(file, true);
}

/** Says why a change does not open: {@link ownFile} refused it. */
function noteGone(controller: ChatController, changed: { root: string }, file: string): void {

    controller.host.note(`Cannot show the change to ${file}: its repository, ${changed.root}, is not in this session any more.`);
}

/** The file before the turn on the left, as it is now on the right. */
export async function diffFile(controller: ChatController, changed: { root: string; before: string; after: string }, file: string): Promise<void> {

    const absolute = await ownFile(controller, changed, file);

    if (!absolute)
        return noteGone(controller, changed, file);

    await controller.host.showDiff(changed, file, absolute);
}

/** What one turn did to the file: before it against after it. */
export async function diffTurn(controller: ChatController, changed: { root: string; before: string; after: string }, file: string): Promise<void> {

    if (!await ownFile(controller, changed, file))
        return noteGone(controller, changed, file);

    await controller.host.showTurnDiff(changed, file);
}

/** Every file in `changes` at once, each checked like `diffFile`. */
export async function reviewFiles(controller: ChatController, changes: readonly TurnChanges[]): Promise<void> {

    const files: { changed: TurnChanges; file: string; absolute: string }[] = [];
    const gone = new Set<string>();

    for (const changed of changes)
        for (const file of changed.files) {

            const absolute = await ownFile(controller, changed, file.path);

            if (absolute)
                files.push({ changed, file: file.path, absolute });
            else
                gone.add(changed.root);
        }

    if (gone.size)
        controller.host.note(`Some changes are not shown. These repositories are not in this session any more: ${[...gone].join(", ")}.`);

    if (files.length)
        await controller.host.showReview(files);
}

/**
 * Puts files back as they were before the turn: a changed or deleted
 * file gets its old content, an added one goes to the trash.
 *
 * A file that changed again since the turn ended is asked about
 * first - undoing it loses that later work too.
 */
export async function undoFiles(controller: ChatController, changed: TurnChanges, paths: readonly string[]): Promise<void> {

    const wanted = changed.files.filter(file => paths.includes(file.path));

    const plan: { file: TurnChanges["files"][number]; absolute: string }[] = [];

    for (const file of wanted) {

        const absolute = await ownFile(controller, changed, file.path);

        if (absolute)
            plan.push({ file, absolute });
    }

    // Changed again after the turn: the file on disk is not what the
    // turn left.
    const since: string[] = [];

    for (const { file, absolute } of plan) {

        const left = await contentAt(changed.root, changed.after, file.path);
        const now = fs.existsSync(absolute) ? fs.readFileSync(absolute) : undefined;

        if ((left === undefined) !== (now === undefined) || (left && now && !left.equals(now)))
            since.push(file.path);
    }

    if (since.length
        && !await controller.host.confirm(
            `${since.join(", ")} changed again after the turn. Undo anyway? The later changes are lost too.`,
            "Undo anyway"))
        return;

    const undone: TurnChanges["files"] = [];

    for (const { file, absolute } of plan)
        try {

            if (file.status === "added") {

                if (fs.existsSync(absolute))
                    await controller.host.trash(absolute);

            } else {

                const content = await contentAt(changed.root, changed.before, file.path);

                if (content === undefined)
                    throw new Error("its content before the turn could not be read");

                fs.mkdirSync(path.dirname(absolute), { recursive: true });
                fs.writeFileSync(absolute, content);
            }

            undone.push(file);

        } catch (error) {

            controller.fail(`Could not undo ${file.path}: ${(error as Error).message}`);
        }

    if (undone.length)
        controller.post({
            type: "log",
            stream: "system",
            text: `Undone: ${undone.map(file => file.path).join(", ")}\n`,
            meta: { kind: "files.undone", changed: { ...changed, files: undone } }
        });
}

/**
 * Puts some lines of a file back as they were before the turns: one
 * block or some lines of its AI diff. Checked, not trusted: the root
 * must be one this chat watches, the path inside it, and the file must
 * still be what the page drew (`stamp`) - else nothing is written.
 * Either way the page then gets the file's diff again.
 */
export async function undoPart(controller: ChatController, message: Extract<ToChatHost, { type: "undoPart" }>): Promise<void> {

    const { changed, path: file, picked, ignoreSpace, stamp } = message as Partial<typeof message>;

    if (typeof changed !== "object" || changed === null || typeof changed.root !== "string" || typeof changed.before !== "string"
        || typeof changed.after !== "string" || typeof file !== "string" || !file || !isPickedLines(picked)
        || (ignoreSpace !== undefined && typeof ignoreSpace !== "boolean") || typeof stamp !== "string" || !stamp || stamp.length > 40)
        return;

    const absolute = await ownFile(controller, changed, file);

    if (!absolute)
        return;

    // The two sides as the page's diff shows them: before the turns, and the file now.
    const before = await contentAt(changed.root, changed.before, file);

    let now: Buffer | undefined;

    try {

        now = fs.readFileSync(absolute);

    } catch {

        // Deleted: an empty right side.
    }

    const binary = (bytes: Buffer | undefined) => bytes !== undefined && bytes.subarray(0, 8192).includes(0);
    const beforeText = before?.toString("utf8");
    const nowText = now?.toString("utf8") ?? "";

    if (binary(before) || binary(now))
        controller.note("Not a text file.");

    else if (diffStamp(beforeText, nowText) !== stamp)
        controller.note("The file changed after the diff was drawn. Look at it again.");

    // Bytes that are not UTF-8 would change in lines nobody picked.
    else if (beforeText?.includes("�") || nowText.includes("�"))
        controller.note("This file is not UTF-8 text, so only the whole file can be undone.");

    else {

        let text: string | undefined;

        try {

            text = applyPicked(beforeText ?? "", nowText, picked, "back", { ignoreSpace: ignoreSpace === true });

        } catch (error) {

            controller.note((error as Error).message);
        }

        if (text !== undefined) {

            fs.mkdirSync(path.dirname(absolute), { recursive: true });
            fs.writeFileSync(absolute, text, "utf8");
        }
    }

    await diffFile(controller, changed, file);
}
