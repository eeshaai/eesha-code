import * as fs from "fs";
import * as path from "path";
import { git, GitError } from "../git";
import { worktreesHome } from "../paths";
import { type WorkspaceWorktree } from "../protocol";
import { ADD_MS, NETWORK_MS, quiet, said, worktreeFolder, worktreeOffer, type WorktreeAsk } from "../worktrees";

/*
 * Making worktrees: for a work item's branch, on a new branch, and a session's own branch.
 */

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
export async function addLinked(repo: string, branch: string, folder: string, baseBranch: string | undefined): Promise<boolean> {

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
