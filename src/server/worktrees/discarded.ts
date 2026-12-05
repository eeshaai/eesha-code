import * as fs from "fs";
import { eeshaPath, readJson, writeAtomic } from "../paths";
import { folderKey } from "../protocol";
import { DISCARDED_REFS, quiet } from "../worktrees";

/*
 * The last commits of thrown-away branches, kept for 14 days.
 */

/** How long a thrown-away branch's last commit is kept under `refs/eesha/discarded/`. */
export const DISCARDED_KEEP_MS = 14 * 24 * 60 * 60_000;

/** One thrown-away branch's kept last commit: its repository, its ref, and when it was thrown away. */
export interface DiscardedTip {

    repo: string;
    ref: string;
    at: number;
}

/**
 * `~/.eesha/discarded-branches.json`: every kept last commit of a
 * thrown-away branch, with its time. Kept apart from the workspace and
 * session records, so deleting one of those never leaves its kept commit
 * in the repository forever.
 */
export function discardedListFile(): string {

    return eeshaPath("discarded-branches.json");
}

export function readDiscarded(): DiscardedTip[] {

    const saved = readJson(discardedListFile());

    if (!Array.isArray(saved))
        return [];

    return saved.filter((one): one is DiscardedTip =>
        typeof one?.repo === "string" && typeof one?.ref === "string" && one.ref.startsWith(DISCARDED_REFS) && typeof one?.at === "number");
}

export function sameTip(one: DiscardedTip, repo: string, ref: string): boolean {

    return folderKey(one.repo) === folderKey(repo) && one.ref === ref;
}

/**
 * Puts a kept last commit on the list. A branch thrown away again under
 * the same name moves its time later, never earlier, so its 14 days
 * start again.
 */
export function rememberDiscarded(repo: string, ref: string, at: number): void {

    const list = readDiscarded();
    const known = list.find(one => sameTip(one, repo, ref));

    if (known && known.at >= at)
        return;

    writeAtomic(discardedListFile(), JSON.stringify([...list.filter(one => one !== known), { repo, ref, at }], null, 2));
}

/**
 * Lets go every kept last commit thrown away more than 14 days ago: its
 * ref is deleted, and it leaves the list. One whose repository is gone
 * leaves the list too. One git could not delete stays, for the next time.
 */
export async function dropOldDiscarded(now: number = Date.now()): Promise<void> {

    const dropped: DiscardedTip[] = [];

    for (const one of readDiscarded()) {

        if (now - one.at <= DISCARDED_KEEP_MS)
            continue;

        if (fs.existsSync(one.repo)) {

            await quiet(one.repo, ["update-ref", "-d", one.ref]);

            if (await quiet(one.repo, ["rev-parse", "--verify", "-q", one.ref]))
                continue;
        }

        dropped.push(one);
    }

    if (!dropped.length)
        return;

    // Read again: a branch may have been thrown away while git ran.
    const list = readDiscarded();

    writeAtomic(discardedListFile(), JSON.stringify(list.filter(one => !dropped.some(gone => sameTip(gone, one.repo, one.ref) && gone.at === one.at)), null, 2));
}
