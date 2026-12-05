import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { git } from "./git";
import { inWorktrees, worktreesHome } from "./paths";
import { folderKey, type WorkspaceWorktree, type WorktreeOffer } from "./protocol";

export { remoteFor, makeWorktree, type SessionBranchAsk, makeSessionBranch } from "./worktrees/make";
export { worktreeView, commitWorktree, updateWorktree, pushWorktree, type MergeAsk, mergeWorktree, finishWorktree } from "./worktrees/branchActions";
export { DISCARDED_KEEP_MS, discardedListFile, dropOldDiscarded } from "./worktrees/discarded";
export { checkWorktree, remakeWorktree, copySetupFiles, worktreeFolders, removeWorktreeFolder } from "./worktrees/folders";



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
export const ADD_MS = 10 * 60_000;

/** git's own words, without "fatal: " and the like. */
export function said(error: unknown): string {

    return (error instanceof Error ? error.message : String(error)).replace(/^(fatal|error): /gim, "").trim();
}

export async function quiet(cwd: string, args: string[]): Promise<string | undefined> {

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
export const NETWORK_MS = 10 * 60_000;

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
