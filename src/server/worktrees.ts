import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import { git, GitError } from "./git";
import { eeshaPath, inWorktrees, readJson, worktreesHome, writeAtomic } from "./paths";
import { folderKey, type WorkspaceWorktree, type WorktreeFolderView, type WorktreeOffer, type WorktreeView } from "./protocol";

/*
 * A workspace's own git worktree - level 1 of docs/phase-2/5-worktrees.md.
 *
 * A workspace added with "Own worktree" gets its own folder and branch
 * in its main folder's repository:
 *
 *   ~/.eesha/wt/<repo name>-<4 letters of a hash of its path>/<work item number, or a short name>
 *
 * The folder sits outside the repository, so your clone's `git status`
 * stays clean. It is locked, so a `git worktree prune` you run yourself
 * never removes it. Every session and spec of the workspace works there;
 * your clone is never touched.
 *
 * Finish work item ends it: Keep the branch removes the folder only;
 * Throw it away removes the folder and the branch, and keeps the branch's
 * last commit under `refs/eesha/discarded/<branch>` for 14 days. A branch
 * on the remote is never deleted.
 */

/** Where a thrown-away branch's last commit is kept. */
export const DISCARDED_REFS = "refs/eesha/discarded/";

/**
 * The most worktrees one repository may have open, work items' and
 * session branches' counted together - so a loop of schedules or events
 * cannot fill the disk.
 */
export const WORKTREE_LIMIT = 10;

/** A local step that writes many files - making a worktree of a big repository. */
const ADD_MS = 10 * 60_000;

/** git's own words, without "fatal: " and the like. */
function said(error: unknown): string {

    return (error instanceof Error ? error.message : String(error)).replace(/^(fatal|error): /gim, "").trim();
}

async function quiet(cwd: string, args: string[]): Promise<string | undefined> {

    try {

        return (await git(cwd, args, {})).trim();

    } catch {

        return undefined;
    }
}

/** Whether a new workspace on this main folder can have its own worktree, and what it would start from. */
export async function worktreeOffer(mainFolder: string): Promise<WorktreeOffer> {

    if (!fs.existsSync(mainFolder))
        return { none: "The main folder is not there." };

    if (inWorktrees(mainFolder))
        return { none: "The main folder is already a work item's worktree." };

    const top = await quiet(mainFolder, ["rev-parse", "--show-toplevel"]);

    if (!top)
        return { none: "The main folder is not in a git repository." };

    const commit = await quiet(mainFolder, ["rev-parse", "--verify", "-q", "HEAD"]);

    if (!commit)
        return { none: "The repository has no commit yet." };

    const branch = await quiet(mainFolder, ["symbolic-ref", "--short", "-q", "HEAD"]);
    const status = await quiet(top, ["status", "--porcelain"]) ?? "";

    return {
        repo: path.resolve(top),
        ...(branch ? { branch } : {}),
        commit,
        uncommitted: status.split(/\r?\n/).filter(Boolean).length
    };
}

/**
 * The folder a new worktree gets: under ~/.eesha/wt, a folder per
 * repository, then `name` - the work item's number or a short name. A
 * number is added when that name is taken.
 */
export function worktreeFolder(repo: string, name: string, home: string = worktreesHome()): string {

    const hash = crypto.createHash("sha1").update(folderKey(repo)).digest("hex").slice(0, 4);
    const repoName = path.basename(repo).replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 30) || "repo";
    const own = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 24) || "work";

    const parent = path.join(home, `${repoName}-${hash}`);

    let folder = path.join(parent, own);

    for (let more = 2; fs.existsSync(folder); more++)
        folder = path.join(parent, `${own}-${more}`);

    return folder;
}

/** What `makeWorktree` needs. */
export interface WorktreeAsk {

    /** The workspace's main folder, in your clone. */
    mainFolder: string;

    /** The new branch's name. */
    branch: string;

    /** The folder's own name: the work item's number, or a short name. */
    folderName: string;

    /** The workspace's name, for the lock's reason. */
    label: string;

    /**
     * The branch is the work item's own, made with its "Create a branch":
     * it is fetched from the remote and checked out, not made.
     */
    linked?: boolean;
}

/** A network step: fetch and push. */
const NETWORK_MS = 10 * 60_000;

/** The remote a branch goes to: the base branch's own remote, else `origin`, else the only remote. */
export async function remoteFor(repo: string, baseBranch: string | undefined): Promise<string> {

    const own = baseBranch ? await quiet(repo, ["config", "--get", `branch.${baseBranch}.remote`]) : undefined;

    if (own && own !== ".")
        return own;

    const all = (await quiet(repo, ["remote"]) ?? "").split(/\r?\n/).filter(Boolean);

    if (all.includes("origin") || !all.length)
        return "origin";

    return all[0]!;
}

/**
 * Adds the worktree for a branch the work item already has: fetched
 * first, then checked out - the local branch when there is one, else a
 * new one that tracks the remote's. Gives back whether a local branch
 * was made here, so a failure can take it away again.
 */
async function addLinked(repo: string, branch: string, folder: string, baseBranch: string | undefined): Promise<boolean> {

    const remote = await remoteFor(repo, baseBranch);
    const local = await quiet(repo, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]);

    try {

        await git(repo, ["fetch", "-q", remote, `refs/heads/${branch}:refs/remotes/${remote}/${branch}`], { timeout: NETWORK_MS });

    } catch (error) {

        if (!local)
            throw new GitError(`Could not fetch the work item's branch ${branch} from ${remote}: ${said(error)}`);
    }

    if (local) {

        await git(repo, ["worktree", "add", folder, branch], { timeout: ADD_MS });

        return false;
    }

    await git(repo, ["worktree", "add", "--track", "-b", branch, folder, `${remote}/${branch}`], { timeout: ADD_MS });

    return true;
}

/**
 * Makes a worktree on a new branch from the commit your clone has
 * checked out. Your uncommitted changes stay in your clone. If a step
 * fails, the half-made worktree and branch are removed and the error
 * says why, in git's words.
 */
export async function makeWorktree(ask: WorktreeAsk, home: string = worktreesHome()): Promise<WorkspaceWorktree> {

    const offer = await worktreeOffer(ask.mainFolder);

    if ("none" in offer)
        throw new GitError(offer.none);

    const repo = offer.repo;
    const branch = ask.branch.trim();

    if (!branch)
        throw new GitError("Give the branch a name.");

    try {

        await git(repo, ["check-ref-format", "--branch", branch], {});

    } catch {

        throw new GitError(`'${branch}' cannot be a branch name. Use letters, numbers, - and /, with no spaces.`);
    }

    if (!ask.linked && await quiet(repo, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]))
        throw new GitError(`A branch named '${branch}' is already in this repository. Pick another name.`);

    const folder = worktreeFolder(repo, ask.folderName, home);

    fs.mkdirSync(path.dirname(folder), { recursive: true });

    // Whether the local branch was made here - only then is it taken away on a failure.
    let madeBranch = !ask.linked;

    try {

        if (ask.linked)
            madeBranch = await addLinked(repo, branch, folder, offer.branch);
        else
            await git(repo, ["worktree", "add", "-b", branch, folder, offer.commit], { timeout: ADD_MS });

    } catch (error) {

        // git removes what it made when `add` fails, except a branch it
        // made before the checkout failed.
        if (madeBranch || !ask.linked)
            await quiet(repo, ["branch", "-D", branch]);

        throw error instanceof GitError && /^Could not fetch/.test(error.message) ? error : new GitError(`Could not make the worktree: ${said(error)}`);
    }

    try {

        await git(repo, ["worktree", "lock", "--reason", `Eesha Code workspace ${ask.label}`, folder], {});

    } catch (error) {

        await quiet(repo, ["worktree", "remove", "--force", folder]);

        if (madeBranch)
            await quiet(repo, ["branch", "-D", branch]);

        throw new GitError(`Could not lock the worktree: ${said(error)}`);
    }

    // The main folder's place in the worktree, when it is not the repository root.
    const inside = path.relative(repo, path.resolve(ask.mainFolder));

    return {
        repo,
        path: folder,
        folder: inside ? path.join(folder, inside) : folder,
        branch,
        linked: ask.linked === true,
        base: { ...(offer.branch ? { branch: offer.branch } : {}), commit: offer.commit },
        made: Date.now(),
        state: "open"
    };
}

/** What `makeSessionBranch` needs. */
export interface SessionBranchAsk {

    /** The new branch's name - see `sessionBranchName`. */
    branch: string;

    /** The folder's own name: the work item's number and the last 6 letters of the session id. */
    folderName: string;

    /** The workspace's name, for the lock's reason. */
    label: string;
}

/**
 * A session's own branch (level 2): a new worktree on a new branch from
 * the work item branch's last commit, beside the work item's. Files not
 * committed in the work item's folder stay there. Its record's base is
 * the work item's branch, so its line counts commits from there, and its
 * merge moves that branch forward.
 */
export async function makeSessionBranch(workItem: WorkspaceWorktree, ask: SessionBranchAsk, home: string = worktreesHome()): Promise<WorkspaceWorktree> {

    const { repo } = workItem;
    const branch = ask.branch.trim();

    if (!fs.existsSync(workItem.path))
        throw new GitError("The work item's worktree folder is gone. Make it again from its line first.");

    try {

        await git(repo, ["check-ref-format", "--branch", branch], {});

    } catch {

        throw new GitError(`'${branch}' cannot be a branch name.`);
    }

    if (await quiet(repo, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]))
        throw new GitError(`A branch named '${branch}' is already in this repository.`);

    const commit = (await git(workItem.path, ["rev-parse", "HEAD"], {})).trim();
    const folder = worktreeFolder(repo, ask.folderName, home);

    fs.mkdirSync(path.dirname(folder), { recursive: true });

    try {

        await git(repo, ["worktree", "add", "-b", branch, folder, commit], { timeout: ADD_MS });

    } catch (error) {

        await quiet(repo, ["branch", "-D", branch]);

        throw new GitError(`Could not make the session's branch: ${said(error)}`);
    }

    try {

        await git(repo, ["worktree", "lock", "--reason", `Eesha Code session branch in ${ask.label}`, folder], {});

    } catch (error) {

        await quiet(repo, ["worktree", "remove", "--force", folder]);
        await quiet(repo, ["branch", "-D", branch]);

        throw new GitError(`Could not lock the session's worktree: ${said(error)}`);
    }

    // The work item's main folder has the same place in this worktree.
    const inside = path.relative(workItem.path, workItem.folder);

    return {
        repo,
        path: folder,
        folder: inside ? path.join(folder, inside) : folder,
        branch,
        linked: false,
        base: { branch: workItem.branch, commit },
        made: Date.now(),
        state: "open"
    };
}

/** The files not committed in a worktree, as `git status --short` shows them. */
async function uncommitted(folder: string): Promise<string[]> {

    const status = await git(folder, ["status", "--porcelain"], {});

    return status.split(/\r?\n/).filter(Boolean);
}

/**
 * What the branch's own commits are counted from: the base branch while
 * it is there - so commits an update brought in are not counted - else
 * the commit it started from.
 */
async function baseRef(worktree: WorkspaceWorktree): Promise<string> {

    const branch = worktree.base.branch;

    return branch && await quiet(worktree.path, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]) ? `refs/heads/${branch}` : worktree.base.commit;
}

/** Whether the worktree is in the middle of a merge. */
async function merging(folder: string): Promise<boolean> {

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
async function checkedOutAt(repo: string, branch: string): Promise<string | undefined> {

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

    const elsewhere = await checkedOutAt(repo, base);
    const allowed = ask.into ?? repo;

    if (elsewhere && !isUnder(elsewhere, allowed) && !isUnder(allowed, elsewhere))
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

/** How long a thrown-away branch's last commit is kept under `refs/eesha/discarded/`. */
export const DISCARDED_KEEP_MS = 14 * 24 * 60 * 60_000;

/** One thrown-away branch's kept last commit: its repository, its ref, and when it was thrown away. */
interface DiscardedTip {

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

function readDiscarded(): DiscardedTip[] {

    const saved = readJson(discardedListFile());

    if (!Array.isArray(saved))
        return [];

    return saved.filter((one): one is DiscardedTip =>
        typeof one?.repo === "string" && typeof one?.ref === "string" && one.ref.startsWith(DISCARDED_REFS) && typeof one?.at === "number");
}

function sameTip(one: DiscardedTip, repo: string, ref: string): boolean {

    return folderKey(one.repo) === folderKey(repo) && one.ref === ref;
}

/**
 * Puts a kept last commit on the list. A branch thrown away again under
 * the same name moves its time later, never earlier, so its 14 days
 * start again.
 */
function rememberDiscarded(repo: string, ref: string, at: number): void {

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

/**
 * A worktree record checked against the disk, at server start:
 *
 * - Open, folder gone, branch still there: kept as it is - its line says
 *   the folder is gone and offers Make it again.
 * - Open, and the branch or the repository is gone too: `gone`.
 * - Thrown away, and its kept last commit still there: put on the list
 *   with the time it was thrown away, for one thrown away before the list
 *   was kept. `dropOldDiscarded` lets it go after 14 days.
 *
 * Gives back the record, changed or not.
 */
export async function checkWorktree(worktree: WorkspaceWorktree, now: number = Date.now()): Promise<WorkspaceWorktree> {

    if (worktree.state === "discarded") {

        const ref = `${DISCARDED_REFS}${worktree.branch}`;

        if (worktree.ended !== undefined && fs.existsSync(worktree.repo) && await quiet(worktree.repo, ["rev-parse", "--verify", "-q", ref]))
            rememberDiscarded(worktree.repo, ref, worktree.ended);

        return worktree;
    }

    if (worktree.state !== "open" && worktree.state !== "pr")
        return worktree;

    if (!fs.existsSync(worktree.repo) || !await quiet(worktree.repo, ["rev-parse", "--verify", "-q", `refs/heads/${worktree.branch}`]))
        return fs.existsSync(worktree.path) ? worktree : { ...worktree, state: "gone", ended: now };

    return worktree;
}

/** Makes a worktree's folder again from its branch, when the folder is gone and the branch is still there. */
export async function remakeWorktree(worktree: WorkspaceWorktree, label: string): Promise<void> {

    if (fs.existsSync(worktree.path))
        throw new GitError("The worktree folder is there already.");

    // git still lists the missing folder until it is pruned.
    await quiet(worktree.repo, ["worktree", "prune"]);

    try {

        await git(worktree.repo, ["worktree", "add", worktree.path, worktree.branch], { timeout: ADD_MS });

    } catch (error) {

        throw new GitError(`Could not make the worktree again: ${said(error)}`);
    }

    await quiet(worktree.repo, ["worktree", "lock", "--reason", `Eesha Code workspace ${label}`, worktree.path]);
}

/**
 * Copies a workspace's setup files from your clone's main folder into
 * the worktree's: each when it is there. Gives back what was copied.
 */
export function copySetupFiles(mainFolder: string, worktreeFolder: string, paths: readonly string[]): string[] {

    const copied: string[] = [];

    for (const one of paths) {

        const from = path.resolve(mainFolder, one);
        const to = path.resolve(worktreeFolder, one);

        // Never outside either folder - the paths were checked when saved, and again here.
        if (!isUnder(from, mainFolder) || !isUnder(to, worktreeFolder) || !fs.existsSync(from))
            continue;

        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.cpSync(from, to, { recursive: true, force: true });
        copied.push(one);
    }

    return copied;
}

/** The most files counted for one folder's size in Settings › Storage. */
const SIZE_FILE_LIMIT = 200_000;

/** A folder's size on disk, counting at most `SIZE_FILE_LIMIT` files. */
function folderSize(folder: string): { bytes: number; more?: true } {

    let bytes = 0;
    let files = 0;
    const waiting = [folder];

    while (waiting.length) {

        const at = waiting.pop()!;
        let entries: fs.Dirent[];

        try {

            entries = fs.readdirSync(at, { withFileTypes: true });

        } catch {

            continue;
        }

        for (const entry of entries) {

            if (++files > SIZE_FILE_LIMIT)
                return { bytes, more: true };

            const full = path.join(at, entry.name);

            if (entry.isDirectory())
                waiting.push(full);
            else if (entry.isFile()) {

                try {

                    bytes += fs.statSync(full).size;

                } catch {

                    // Gone while counting.
                }
            }
        }
    }

    return { bytes };
}

/**
 * Every worktree folder under ~/.eesha/wt (`<repo>-<hash>/<name>`), with
 * its size, and who uses it from `owners` (a folder's key to a name).
 */
export function worktreeFolders(owners: ReadonlyMap<string, { name: string; branch: string }>, home: string = worktreesHome()): WorktreeFolderView[] {

    const folders: WorktreeFolderView[] = [];

    const list = (folder: string): string[] => {

        try {

            return fs.readdirSync(folder, { withFileTypes: true }).filter(one => one.isDirectory()).map(one => path.join(folder, one.name));

        } catch {

            return [];
        }
    };

    for (const repo of list(home))
        for (const one of list(repo)) {

            const owner = owners.get(folderKey(one));

            folders.push({ path: one, ...(owner ? { owner: owner.name, branch: owner.branch } : {}), ...folderSize(one) });
        }

    return folders;
}

/**
 * Removes a folder under ~/.eesha/wt that nothing uses any more: through
 * git when it is still a worktree of its repository, else from disk.
 */
export async function removeWorktreeFolder(folder: string): Promise<void> {

    const home = worktreesHome();
    const relative = path.relative(home, path.resolve(folder)).split(path.sep);

    if (relative.length !== 2 || relative.some(part => !part || part === ".."))
        throw new GitError("Only a worktree folder under ~/.eesha/wt can be removed here.");

    const clone = cloneFolderOf(folder);

    if (clone !== folder && fs.existsSync(clone)) {

        await quiet(clone, ["worktree", "unlock", folder]);
        await quiet(clone, ["worktree", "remove", "--force", folder]);
    }

    fs.rmSync(folder, { recursive: true, force: true });

    if (clone !== folder && fs.existsSync(clone))
        await quiet(clone, ["worktree", "prune"]);
}

/**
 * Why a session may not be sent to: its first folder is in a worktree
 * that was finished, or whose folder is gone. Nothing when it may.
 */
export function closedText(firstFolder: string | undefined, worktree: WorkspaceWorktree | undefined, sessionBranch = false): string | undefined {

    if (!firstFolder || !inWorktrees(firstFolder))
        return undefined;

    const inside = worktree && isUnder(firstFolder, worktree.path);

    if (inside && sessionBranch && worktree.state === "merged")
        return `This session's branch was merged into ${worktree.base.branch ?? "the work item's branch"}${worktree.merged ? ` as ${worktree.merged.slice(0, 7)}` : ""}, and its folder removed. This session can be read, not sent to.`;

    if (inside && sessionBranch && worktree.state === "discarded")
        return "This session's branch was thrown away, with its folder. This session can be read, not sent to.";

    if (inside && worktree.state === "merged")
        return `This work item is finished: merged into ${worktree.base.branch ?? "its base"}${worktree.merged ? ` as ${worktree.merged.slice(0, 7)}` : ""}, and its worktree was removed. This session can be read, not sent to.`;

    if (inside && worktree.state === "kept")
        return `This work item is finished: its worktree was removed and the branch ${worktree.branch} kept. This session can be read, not sent to.`;

    if (inside && worktree.state === "discarded")
        return "This work item was thrown away, with its worktree. This session can be read, not sent to.";

    if (!fs.existsSync(firstFolder))
        return "This session's worktree folder is gone. This session can be read, not sent to.";

    return undefined;
}

/** Whether a path is a folder or inside it. */
export function isUnder(candidate: string, root: string): boolean {

    const windows = process.platform === "win32";
    const a = path.resolve(candidate);
    const b = path.resolve(root);

    const one = windows ? a.toLowerCase() : a;
    const other = windows ? b.toLowerCase() : b;

    return one === other || one.startsWith(other.endsWith(path.sep) ? other : other + path.sep);
}

/**
 * The folder in your clone a worktree folder stands for: the same place
 * in the repository it was made from. Any other folder comes back as it
 * is. Read from the worktree's `.git` file, so it needs no record.
 */
export function cloneFolderOf(folder: string): string {

    if (!inWorktrees(folder))
        return folder;

    const home = worktreesHome();
    const parts = path.relative(home, path.resolve(folder)).split(path.sep);

    // ~/.eesha/wt/<repo>-<hash>/<worktree>/...
    if (parts.length < 2)
        return folder;

    const root = path.join(home, parts[0]!, parts[1]!);

    try {

        const text = fs.readFileSync(path.join(root, ".git"), "utf8");
        const gitdir = /^gitdir:\s*(.+)$/m.exec(text)?.[1]?.trim();

        // <repo>/.git/worktrees/<name>
        if (!gitdir || path.basename(path.dirname(gitdir)) !== "worktrees")
            return folder;

        const repo = path.dirname(path.dirname(path.dirname(gitdir)));

        return path.join(repo, ...parts.slice(2));

    } catch {

        return folder;
    }
}
