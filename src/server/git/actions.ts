import * as fs from "fs";
import * as path from "path";

import type { GitAction, GitDiff, GitRepo } from "../protocol";
import { inWorktrees } from "../paths";
import { parseConflicts, resolveConflicts } from "../../view/diff/conflicts";
import { applyPicked, diffStamp, type PickedLines } from "../../view/diff/partApply";
import { GitError, NETWORK_MS, git, shortText } from "../git";
import { operationOf, parseStatus } from "./status";
import { fileDiff, fileOnDisk, indexEntry, isBinary } from "./diffs";
import { checkFlag, checkHash, checkIndex, checkMessage, checkName, checkPath, checkPaths, checkPicked, checkPicks, checkStamp, checkUrl } from "./checks";

/*
 * The panel's actions: staging, committing, branches, pushing and the rest.
 */

// -------------------------------------------------------------------
// Actions
// -------------------------------------------------------------------

/** What the server lends an action: where a discarded file goes instead of being deleted. */
export interface ActionDeps {

    trash(absolute: string): Promise<void>;
}

/** The repository has a commit yet. */
export async function hasHead(root: string): Promise<boolean> {

    try {

        await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], {});

        return true;

    } catch {

        return false;
    }
}

/** The remote a branch with no upstream is pushed to: origin, else the only one. */
export async function pushRemote(root: string): Promise<string> {

    const names = (await git(root, ["remote"], {})).split(/\r?\n/).map(one => one.trim()).filter(Boolean);

    if (!names.length)
        throw new GitError("This repository has no remote to push to. Add one first (the panel's menu, Remotes).");

    return names.includes("origin") ? "origin" : names[0];
}

export async function push(root: string): Promise<string> {

    const status = parseStatus(await git(root, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=no"], {}));

    if (!status.branch)
        throw new GitError("Not on a branch - switch to a branch to push.");

    if (status.upstream)
        return git(root, ["push"], { timeout: NETWORK_MS });

    return git(root, ["push", "--set-upstream", await pushRemote(root), status.branch], { timeout: NETWORK_MS });
}

/** What a part action says when the file is not what the page drew. */
export const CHANGED_SINCE = "The file changed after the diff was drawn. Look at it again.";

/**
 * Bytes that are not UTF-8 read as U+FFFD. Writing such a text back would
 * change those bytes in lines nobody picked, so a part action refuses it.
 */
export const notUtf8 = (...texts: (string | undefined)[]): boolean => texts.some(text => text?.includes("�"));

/** `applyPicked` on a git diff; its refusal said as a `GitError`. */
export function applyPart(diff: GitDiff, picked: PickedLines, way: "forward" | "back", ignoreSpace: boolean): string {

    try {

        return applyPicked(diff.before ?? "", diff.after, picked, way, { ignoreSpace });

    } catch (error) {

        throw new GitError((error as Error).message);
    }
}

/**
 * Makes `text` the file's staged copy. Written as it is, with no line-end
 * filters: it is already in the staged copy's form. The file keeps its
 * mode; one not staged yet gets a plain file's.
 */
export async function writeStaged(root: string, file: string, text: string): Promise<void> {

    const entry = await indexEntry(root, file);
    const mode = entry && /^\d{6} /.test(entry) ? entry.slice(0, 6) : "100644";
    const id = (await git(root, ["hash-object", "-w", "--no-filters", "--stdin"], { input: text })).trim();

    await git(root, ["update-index", "--add", "--cacheinfo", `${mode},${id},${file}`], {});
}

/** Runs one of the panel's actions. Resolves with git's own words when it said something worth showing; throws a `GitError` when it failed. */
export async function runAction(repo: GitRepo, action: GitAction, deps: ActionDeps): Promise<string | undefined> {

    const root = repo.root;
    const run = (args: string[], timeout?: number) => git(root, args, { ...(timeout ? { timeout } : {}) });

    // A work item's worktree stays on its branch: its workspace and
    // sessions are tied to that branch.
    if (inWorktrees(root)) {

        const onBranch = async (): Promise<string> => (await run(["symbolic-ref", "--short", "-q", "HEAD"]).catch(() => "")).trim();

        if (action.kind === "switch" || action.kind === "createBranch" || action.kind === "checkoutCommit"
            || (action.kind === "renameBranch" && checkName(action.from, "branch name") === await onBranch()))
            throw new GitError("This folder is a work item's worktree, and it stays on its branch. To work on another branch, use another workspace.");
    }

    switch (action.kind) {

        case "stage":
            await run(["add", "-A", "--", ...checkPaths(root, action.paths)]);

            return undefined;

        case "stageAll":
            await run(["add", "-A"]);

            return undefined;

        case "unstage": {

            const paths = checkPaths(root, action.paths);

            await run(await hasHead(root) ? ["restore", "--staged", "--", ...paths] : ["rm", "--cached", "-r", "-q", "--", ...paths]);

            return undefined;
        }

        case "unstageAll":
            await run(await hasHead(root) ? ["reset", "-q"] : ["rm", "--cached", "-r", "-q", "--", "."]);

            return undefined;

        case "discard":
        case "discardAll": {

            const status = parseStatus(await run(["status", "--porcelain=v2", "-z", "--untracked-files=all"]));
            const asked = action.kind === "discard" ? new Set(checkPaths(root, action.paths)) : undefined;
            const picked = status.files.filter(file => !file.conflict && (!asked || asked.has(file.path)));

            const untracked = picked.filter(file => file.index === "?");

            // A staged new file has nothing to go back to on disk but the
            // staged copy - restoring the working copy from it.
            const tracked = picked.filter(file => file.index !== "?" && file.work !== ".");

            if (tracked.length)
                await run(["restore", "--worktree", "--", ...tracked.map(file => file.path)]);

            // Never deleted: moved to the trash, as Undo does.
            for (const file of untracked)
                await deps.trash(path.join(root, file.path));

            return undefined;
        }

        case "commit": {

            const message = checkMessage(action.message, !action.amend);

            if (action.then !== undefined && action.then !== "push" && action.then !== "sync")
                throw new GitError("After a commit the panel can only push or sync.");

            if (action.all)
                await run(["add", "-A"]);

            const args = ["commit"];

            if (action.amend)
                args.push("--amend");

            if (message)
                args.push("-m", message);
            else
                args.push("--no-edit");

            const committed = await run(args);

            if (!action.then)
                return shortText(committed);

            // The commit is made by now. A failed pull or push says so, so
            // the person does not think the commit failed and make it again.
            try {

                const pulled = action.then === "sync" ? await run(["pull", "--no-edit"], NETWORK_MS) : "";
                const pushed = await push(root);

                return shortText(`${committed}\n${pulled}\n${pushed}`);

            } catch (error) {

                throw new GitError(`The commit is made, but the ${action.then} after it failed. ${(error as Error).message}`);
            }
        }

        case "ignore": {

            const paths = checkPaths(root, action.paths);
            const file = path.join(root, ".gitignore");

            let text = "";

            try {

                text = await fs.promises.readFile(file, "utf8");

            } catch {

                // No .gitignore yet: it is made.
            }

            const eol = text.includes("\r\n") ? "\r\n" : "\n";
            const have = new Set(text.split(/\r?\n/).map(line => line.trimEnd()));
            const lines: string[] = [];

            for (const one of paths) {

                // A line starting with # is a comment and one starting with
                // ! takes a file back in: a backslash keeps it a plain path.
                const line = /^[#!]/.test(one) ? `\\${one}` : one;

                if (have.has(line))
                    continue;

                have.add(line);
                lines.push(line);
            }

            if (lines.length)
                await fs.promises.appendFile(file, `${text && !text.endsWith("\n") ? eol : ""}${lines.join(eol)}${eol}`);

            return undefined;
        }

        case "undoCommit": {

            if (!await hasHead(root))
                throw new GitError("There is no commit to undo.");

            let hasParent = true;

            try {

                await run(["rev-parse", "--verify", "--quiet", "HEAD~1"]);

            } catch {

                hasParent = false;
            }

            // The first commit has no parent to go back to: the branch is
            // emptied, and its files stay staged.
            await run(hasParent ? ["reset", "--soft", "HEAD~1"] : ["update-ref", "-d", "HEAD"]);

            return undefined;
        }

        case "undoTo": {

            const id = checkHash(action.hash);

            // Only a commit the branch holds: one git would not find going back from HEAD is refused.
            try {

                await run(["merge-base", "--is-ancestor", id, "HEAD"]);

            } catch {

                throw new GitError("That commit is not on the branch checked out, so it cannot be undone from here.");
            }

            let parent: string | undefined;

            try {

                parent = (await run(["rev-parse", "--verify", "--quiet", `${id}^`])).trim();

            } catch {

                parent = undefined;
            }

            // Undoing till the first commit empties the branch: every file stays staged.
            await run(parent ? ["reset", "--soft", parent] : ["update-ref", "-d", "HEAD"]);

            return undefined;
        }

        case "fetch":
            return shortText(await run(["fetch", "--all", "--prune"], NETWORK_MS)) || undefined;

        case "pull":
            return shortText(await run(action.rebase ? ["pull", "--rebase"] : ["pull", "--no-edit"], NETWORK_MS));

        case "push":
            return shortText(await push(root)) || undefined;

        case "sync": {

            const pulled = await run(["pull", "--no-edit"], NETWORK_MS);
            const pushed = await push(root);

            return shortText(`${pulled}\n${pushed}`) || undefined;
        }

        case "pushTags":
            return shortText(await run(["push", "--tags"], NETWORK_MS)) || undefined;

        case "switch": {

            const name = checkName(action.branch, "branch name");

            if (!action.remote) {

                await run(["switch", name]);

                return undefined;
            }

            // A remote branch: its local branch when there is one, else a
            // new one that tracks it.
            const local = name.slice(name.indexOf("/") + 1);

            let exists = true;

            try {

                await run(["rev-parse", "--verify", "--quiet", `refs/heads/${local}`]);

            } catch {

                exists = false;
            }

            await run(exists ? ["switch", local] : ["switch", "--track", name]);

            return undefined;
        }

        case "createBranch": {

            const name = checkName(action.name, "branch name");

            await run(["check-ref-format", "--branch", name]);

            await run(action.from ? ["switch", "-c", name, checkName(action.from, "branch name")] : ["switch", "-c", name]);

            return undefined;
        }

        case "renameBranch": {

            const from = checkName(action.from, "branch name");
            const to = checkName(action.to, "branch name");

            await run(["check-ref-format", "--branch", to]);
            await run(["branch", "-m", from, to]);

            return undefined;
        }

        case "deleteBranch": {

            const name = checkName(action.name, "branch name");

            await run(["branch", action.force ? "-D" : "-d", name]);

            return undefined;
        }

        case "merge":
            return shortText(await run(["merge", "--no-edit", checkName(action.branch, "branch name")]));

        case "rebase":
            return shortText(await run(["rebase", checkName(action.branch, "branch name")]));

        case "continue":
        case "abort": {

            const operation = await operationOf(root);

            if (!operation)
                throw new GitError("Nothing to continue or abort - no merge, rebase, cherry-pick or revert is in progress.");

            const step = action.kind === "continue" ? "--continue" : "--abort";

            // A merge has no --continue before git 2.12; a commit with the
            // prepared message is the same.
            const args = operation === "merge" && action.kind === "continue"
                ? ["-c", "core.editor=true", "commit", "--no-edit"]
                : ["-c", "core.editor=true", operation, step];

            return shortText(await run(args)) || undefined;
        }

        case "stash": {

            const message = typeof action.message === "string" ? action.message.trim() : "";

            if (message.length > 1000 || /[\0\r\n]/.test(message))
                throw new GitError("A stash message is one line.");

            return shortText(await run(["stash", "push", "--include-untracked", ...(message ? ["-m", message] : [])]));
        }

        case "stashApply":
            return shortText(await run(["stash", "apply", checkIndex(action.index)]));

        case "stashPop":
            return shortText(await run(["stash", "pop", checkIndex(action.index)]));

        case "stashDrop":
            await run(["stash", "drop", checkIndex(action.index)]);

            return undefined;

        case "createTag": {

            const name = checkName(action.name, "tag name");

            // A commit id: the tag goes there. None: on the commit checked out.
            const at = action.at !== undefined ? [checkHash(action.at)] : [];

            await run(["check-ref-format", `refs/tags/${name}`]);

            const message = typeof action.message === "string" ? action.message.trim() : "";

            if (message.length > 100_000 || message.includes("\0"))
                throw new GitError("That message is too long.");

            await run(message ? ["tag", "-a", name, "-m", message, ...at] : ["tag", name, ...at]);

            return undefined;
        }

        case "deleteTag":
            await run(["tag", "-d", checkName(action.name, "tag name")]);

            return undefined;

        case "addRemote":
            await run(["remote", "add", checkName(action.name, "remote name"), checkUrl(action.url)]);

            return undefined;

        case "removeRemote":
            await run(["remote", "remove", checkName(action.name, "remote name")]);

            return undefined;

        case "revert":
            return shortText(await run(["revert", "--no-edit", checkHash(action.hash)]));

        case "cherryPick":
            return shortText(await run(["cherry-pick", checkHash(action.hash)]));

        case "checkoutCommit":
            await run(["switch", "--detach", checkHash(action.hash)]);

            return undefined;

        case "takeOurs":
        case "takeTheirs": {

            const paths = checkPaths(root, action.paths);

            await run(["checkout", action.kind === "takeOurs" ? "--ours" : "--theirs", "--", ...paths]);
            await run(["add", "--", ...paths]);

            return undefined;
        }

        case "resolve":
            await run(["add", "--", ...checkPaths(root, action.paths)]);

            return undefined;

        case "stagePart":
        case "unstagePart":
        case "revertPart": {

            const file = checkPath(root, action.path);
            const picked = checkPicked(action.picked);
            const ignoreSpace = checkFlag(action.ignoreSpace, "ignoreSpace");
            const stamp = checkStamp(action.stamp);

            // Stage and Revert work on the Changes diff, Unstage on the Staged diff.
            const diff = await fileDiff(repo, { side: action.kind === "unstagePart" ? "staged" : "changes", path: file });

            if (diff.binary || diff.tooLarge)
                throw new GitError("Not a text file.");

            if (diffStamp(diff.before, diff.after) !== stamp)
                throw new GitError(CHANGED_SINCE);

            if (notUtf8(diff.before, diff.after))
                throw new GitError("This file is not UTF-8 text, so only the whole file can be staged, unstaged or reverted.");

            // Stage makes the picked changes in the staged copy; Unstage and Revert undo them in the newer side.
            const text = applyPart(diff, picked, action.kind === "stagePart" ? "forward" : "back", ignoreSpace);

            if (action.kind === "revertPart") {

                const absolute = path.join(root, file);

                await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
                await fs.promises.writeFile(absolute, text, "utf8");

            } else if (action.kind === "unstagePart" && diff.before === undefined && text === "") {

                // Nothing left of a file the last commit does not have: it leaves the staged list.
                await run(["update-index", "--force-remove", "--", file]);

            } else
                await writeStaged(root, file, text);

            return undefined;
        }

        case "resolveConflicts": {

            const file = checkPath(root, action.path);
            const picks = checkPicks(action.picks);
            const stage = checkFlag(action.stage, "stage");
            const stamp = checkStamp(action.stamp);
            const absolute = path.join(root, file);
            const bytes = fileOnDisk(absolute);

            if (bytes === undefined)
                throw new GitError("That file is not on disk.");

            if (isBinary(bytes))
                throw new GitError("Not a text file.");

            const text = bytes.toString("utf8");

            if (diffStamp(undefined, text) !== stamp)
                throw new GitError(CHANGED_SINCE);

            if (notUtf8(text))
                throw new GitError("This file is not UTF-8 text, so its conflicts cannot be settled here.");

            const conflicts = parseConflicts(text);

            if (!conflicts)
                throw new GitError("This file has no conflict marks.");

            if (picks.length !== conflicts.count)
                throw new GitError(`This file has ${conflicts.count === 1 ? "1 conflict" : `${conflicts.count} conflicts`}: send one pick for each.`);

            if (stage && picks.some(pick => pick === null))
                throw new GitError("Pick a side for every conflict first.");

            await fs.promises.writeFile(absolute, resolveConflicts(conflicts, picks), "utf8");

            // Complete merge: the settled file is staged, which tells git it is resolved.
            if (stage)
                await run(["--literal-pathspecs", "add", "--", file]);

            return undefined;
        }
    }
}

/** Whether a value the page sent is an action this file knows - its fields are checked as it runs. */
export function isGitAction(value: unknown): value is GitAction {

    const kinds: readonly GitAction["kind"][] = [
        "stage", "stageAll", "unstage", "unstageAll", "discard", "discardAll", "commit", "ignore", "undoCommit",
        "fetch", "pull", "push", "sync", "pushTags", "switch", "createBranch", "renameBranch", "deleteBranch",
        "merge", "rebase", "continue", "abort", "stash", "stashApply", "stashPop", "stashDrop", "createTag",
        "deleteTag", "addRemote", "removeRemote", "revert", "cherryPick", "checkoutCommit", "takeOurs",
        "takeTheirs", "resolve", "undoTo", "stagePart", "unstagePart", "revertPart", "resolveConflicts"
    ];

    return typeof value === "object" && value !== null && (kinds as readonly unknown[]).includes((value as { kind?: unknown }).kind);
}
