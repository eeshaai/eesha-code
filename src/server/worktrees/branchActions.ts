import * as fs from "fs";
import * as path from "path";
import { git, GitError } from "../git";
import { type WorkspaceWorktree, type WorktreeView } from "../protocol";
import { DISCARDED_REFS, NETWORK_MS, isUnder, quiet, said } from "../worktrees";
import { remoteFor } from "./make";
import { rememberDiscarded } from "./discarded";

/*
 * Working on a worktree's branch: what it holds now, commit, update from the base, push, merge and finish.
 */

/** The files not committed in a worktree, as `git status --short` shows them. */
export async function uncommitted(folder: string): Promise<string[]> {

    const status = await git(folder, ["status", "--porcelain"], {});

    return status.split(/\r?\n/).filter(Boolean);
}

/**
 * What the branch's own commits are counted from: the base branch while
 * it is there - so commits an update brought in are not counted - else
 * the commit it started from.
 */
export async function baseRef(worktree: WorkspaceWorktree): Promise<string> {

    const branch = worktree.base.branch;

    return branch && await quiet(worktree.path, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]) ? `refs/heads/${branch}` : worktree.base.commit;
}

/** Whether the worktree is in the middle of a merge. */
export async function merging(folder: string): Promise<boolean> {

    return await quiet(folder, ["rev-parse", "--verify", "-q", "MERGE_HEAD"]) !== undefined;
}

/** A worktree as it is now: commits on its branch, files not committed, and how far its base moved on. */
export async function worktreeView(worktree: WorkspaceWorktree): Promise<WorktreeView> {

    if (!fs.existsSync(worktree.path))
        return { worktree, commits: 0, files: [], behind: 0, subjects: [], missing: true };

    const base = await baseRef(worktree);
    const counted = await quiet(worktree.path, ["rev-list", "--count", `${base}..HEAD`]);
    const behind = base === worktree.base.commit ? 0 : Number(await quiet(worktree.path, ["rev-list", "--count", `HEAD..${base}`])) || 0;
    const subjects = (await quiet(worktree.path, ["log", "--reverse", "--no-merges", "--format=%s", `${base}..HEAD`]) ?? "").split(/\r?\n/).filter(Boolean);

    return {
        worktree,
        commits: Number(counted) || 0,
        files: await uncommitted(worktree.path),
        behind,
        subjects,
        ...(await merging(worktree.path) ? { conflict: true as const } : {})
    };
}

/** Commits every file not committed in the worktree. */
export async function commitWorktree(worktree: WorkspaceWorktree, message: string): Promise<void> {

    const text = message.trim();

    if (!text)
        throw new GitError("Write a commit message first.");

    if (!(await uncommitted(worktree.path)).length)
        throw new GitError("Nothing to commit: every file is committed.");

    await git(worktree.path, ["add", "-A"], {});
    await git(worktree.path, ["commit", "-q", "-m", text], {});
}

/**
 * Update from the base: merges the base branch into the worktree's
 * branch, inside the worktree. Your clone is not part of it. A conflict
 * stays in the worktree - `conflict` lists its files - for the agent or
 * the Git panel to fix.
 */
export async function updateWorktree(worktree: WorkspaceWorktree): Promise<{ text: string; conflict?: string[] }> {

    const base = worktree.base.branch;

    if (!base)
        throw new GitError("The worktree started from no branch, so there is nothing to update from.");

    if (await merging(worktree.path))
        throw new GitError("The worktree is still in a merge. Fix its conflicts and commit first.");

    try {

        const output = await git(worktree.path, ["merge", "--no-edit", base], {});

        return { text: /Already up to date/i.test(output) ? `Already up to date with ${base}.` : `Updated from ${base}.` };

    } catch (error) {

        if (!await merging(worktree.path))
            throw new GitError(`Could not update from ${base}: ${said(error)}`);

        const files = (await quiet(worktree.path, ["diff", "--name-only", "--diff-filter=U"]) ?? "").split(/\r?\n/).filter(Boolean);

        return { text: `Updating from ${base} stopped at a conflict, in the worktree. Fix it there, then commit.`, conflict: files };
    }
}

/**
 * Pushes the worktree's branch to its remote and sets it as the branch's
 * upstream. Everything must be committed. Gives back the remote's
 * address, for the pull request.
 */
export async function pushWorktree(worktree: WorkspaceWorktree): Promise<{ remoteUrl: string }> {

    const files = await uncommitted(worktree.path);

    if (files.length)
        throw new GitError(`${files.length === 1 ? "1 file is" : `${files.length} files are`} not committed in the worktree. Commit them first.`);

    if (await merging(worktree.path))
        throw new GitError("The worktree is still in a merge. Fix its conflicts and commit first.");

    const remote = await remoteFor(worktree.repo, worktree.base.branch);
    const remoteUrl = await quiet(worktree.path, ["remote", "get-url", remote]);

    if (!remoteUrl)
        throw new GitError(`The repository has no remote named ${remote} to push to.`);

    try {

        await git(worktree.path, ["push", "-q", "--set-upstream", remote, worktree.branch], { timeout: NETWORK_MS });

    } catch (error) {

        throw new GitError(`Could not push ${worktree.branch} to ${remote}: ${said(error)}`);
    }

    return { remoteUrl };
}

/** Where a branch is checked out: the worktree folder that has it, or nothing. */
export async function checkedOutAt(repo: string, branch: string): Promise<string | undefined> {

    const listing = await git(repo, ["worktree", "list", "--porcelain"], {});

    let at: string | undefined;

    for (const line of listing.split(/\r?\n/)) {

        if (line.startsWith("worktree "))
            at = line.slice("worktree ".length);
        else if (line === `branch refs/heads/${branch}`)
            return at && path.resolve(at);
    }

    return undefined;
}

/** How a merge is asked for. */
export interface MergeAsk {

    /** As one commit: the branch's commits become one, with `message`. */
    squash?: boolean;

    message?: string;

    /**
     * A session branch: the work item's worktree folder, where its base
     * (the work item's branch) is checked out. The fast-forward happens
     * there instead of in your clone.
     */
    into?: string;
}

/**
 * Merge into the base. Everything must be committed. If the base moved
 * on, it updates from it first, and stops at a conflict. Then the base
 * is moved forward to the branch - a fast-forward only, so your clone
 * never gets a merge it did not ask for:
 *
 * - Base checked out in your clone: `git merge --ff-only` there. Git
 *   refuses, and touches nothing, when you changed the same files.
 * - Base checked out nowhere: the branch ref is moved, no files change.
 * - Base checked out in another worktree: refused.
 *
 * Then the worktree is removed and its branch deleted (it is merged).
 * Gives back the record with its new state and the merged commit.
 */
export async function mergeWorktree(worktree: WorkspaceWorktree, ask: MergeAsk): Promise<WorkspaceWorktree> {

    const { repo, branch } = worktree;
    const base = worktree.base.branch;

    if (!base)
        throw new GitError("The worktree started from no branch, so there is nothing to merge into. Keep the branch instead.");

    if (!await quiet(repo, ["rev-parse", "--verify", "-q", `refs/heads/${base}`]))
        throw new GitError(`The branch ${base} is not in the repository any more.`);

    if (await merging(worktree.path))
        throw new GitError("The worktree is still in a merge. Fix its conflicts and commit first.");

    const files = await uncommitted(worktree.path);

    if (files.length)
        throw new GitError(`${files.length === 1 ? "1 file is" : `${files.length} files are`} not committed in the worktree. Commit them first.`);

    // Git gives each worktree's folder with its links followed, so the
    // folder it is checked against is too: on macOS a folder under /var
    // comes back from git as /private/var/...
    const elsewhere = await checkedOutAt(repo, base);
    const allowed = realPathOf(ask.into ?? repo);

    if (elsewhere && !isUnder(realPathOf(elsewhere), allowed) && !isUnder(allowed, realPathOf(elsewhere)))
        throw new GitError(`${base} is checked out in another worktree, at ${elsewhere}. Merge there, or switch that worktree to another branch first.`);

    if (Number(await quiet(worktree.path, ["rev-list", "--count", `HEAD..refs/heads/${base}`])) > 0) {

        const updated = await updateWorktree(worktree);

        if (updated.conflict)
            throw new GitError(`${updated.text} Conflicts in: ${updated.conflict.join(", ")}.`);
    }

    if (!(Number(await quiet(worktree.path, ["rev-list", "--count", `refs/heads/${base}..HEAD`])) > 0))
        throw new GitError(`The branch has nothing that ${base} does not have. Keep the branch or throw it away instead.`);

    if (ask.squash) {

        const message = ask.message?.trim();

        if (!message)
            throw new GitError("Write the message for the one commit first.");

        await git(worktree.path, ["reset", "--soft", `refs/heads/${base}`], {});
        await git(worktree.path, ["commit", "-q", "-m", message], {});
    }

    const tip = (await git(worktree.path, ["rev-parse", "HEAD"], {})).trim();
    const old = (await git(repo, ["rev-parse", `refs/heads/${base}`], {})).trim();

    try {

        if (elsewhere)
            await git(elsewhere, ["merge", "--ff-only", "-q", branch], {});
        else
            await git(repo, ["update-ref", `refs/heads/${base}`, tip, old], {});

    } catch (error) {

        throw new GitError(ask.into
            ? `Could not move ${base} forward in the work item's folder: ${said(error)}. Nothing there was changed. Commit or undo the files changed there first.`
            : `Could not move ${base} forward in your clone: ${said(error)}. Nothing in your clone was changed.`);
    }

    await quiet(repo, ["worktree", "unlock", worktree.path]);

    try {

        await git(repo, ["worktree", "remove", worktree.path], {});

    } catch (error) {

        await quiet(repo, ["worktree", "lock", "--reason", "Eesha Code workspace", worktree.path]);

        throw new GitError(`Merged into ${base} as ${tip.slice(0, 7)}, but the worktree folder could not be removed: ${said(error)}. Close any program with files open there, then use Keep the branch.`);
    }

    // Its tip is the base's now. `-d` would check it against your clone's
    // checked-out branch, which a session branch's base is not.
    await quiet(repo, ["branch", "-D", branch]);

    return { ...worktree, state: "merged", merged: tip, ended: Date.now() };
}

/**
 * Ends a worktree:
 * - `keep`: removes the folder, keeps the branch. Refused while files
 *   are not committed - removing the folder would lose them.
 * - `discard`: keeps the branch's last commit under `refs/eesha/discarded/`,
 *   then removes the folder, uncommitted files too, and the local branch.
 *
 * Gives back the record with its new state.
 */
export async function finishWorktree(worktree: WorkspaceWorktree, ending: "keep" | "discard"): Promise<WorkspaceWorktree> {

    const { repo, branch } = worktree;
    const there = fs.existsSync(worktree.path);
    const now = Date.now();

    if (!fs.existsSync(repo))
        throw new GitError(`The repository ${repo} is not there any more.`);

    if (ending === "keep" && there) {

        const files = await uncommitted(worktree.path);

        if (files.length)
            throw new GitError(`${files.length === 1 ? "1 file is" : `${files.length} files are`} not committed in the worktree. Commit them or undo them first: removing the folder would lose them.`);
    }

    if (ending === "discard") {

        const tip = await quiet(repo, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]);

        if (tip) {

            await git(repo, ["update-ref", `${DISCARDED_REFS}${branch}`, tip], {});
            rememberDiscarded(repo, `${DISCARDED_REFS}${branch}`, now);
        }
    }

    if (there) {

        await quiet(repo, ["worktree", "unlock", worktree.path]);

        try {

            await git(repo, ending === "discard" ? ["worktree", "remove", "--force", worktree.path] : ["worktree", "remove", worktree.path], {});

        } catch (error) {

            // Put the lock back: the folder is still in use.
            await quiet(repo, ["worktree", "lock", "--reason", "Eesha Code workspace", worktree.path]);

            throw new GitError(`Could not remove the worktree folder: ${said(error)}. If a program has files open there, close it and try again.`);
        }

    } else
        await quiet(repo, ["worktree", "prune"]);

    if (ending === "discard" && await quiet(repo, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]))
        await git(repo, ["branch", "-D", branch], {});

    return { ...worktree, state: ending === "keep" ? "kept" : "discarded", ended: now };
}

/** The folder with its links followed, or as given if it cannot be read. */
function realPathOf(folder: string): string {

    try {

        return fs.realpathSync.native(folder);

    } catch {

        return path.resolve(folder);
    }
}
