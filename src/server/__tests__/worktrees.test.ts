// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newChatId } from "../../chat/chatRules";
import { scheduleProblem } from "../background/scheduleApi";
import { inWorktrees, worktreesHome } from "../paths";
import { folderKey, sessionBranchName } from "../protocol";
import { readSession, removeSession, sessionBranchOf, writeSession } from "../sessions";
import { checkSetup } from "../workspaces";
import { checkWorktree, cloneFolderOf, closedText, commitWorktree, copySetupFiles, DISCARDED_KEEP_MS, DISCARDED_REFS, discardedListFile, dropOldDiscarded, finishWorktree, makeSessionBranch, makeWorktree, mergeWorktree, pushWorktree, remakeWorktree, remoteFor, removeWorktreeFolder, updateWorktree, worktreeFolder, worktreeFolders, worktreeOffer, worktreeView } from "../worktrees";
import { WorktreeSetups } from "../worktreeSetup";

/*
 * A workspace's own git worktree, in throwaway repositories: what is
 * offered, making one, what it shows, and both endings. The tests' home
 * folder is a temp folder (src/__tests__/setup.ts), so ~/.eesha/wt is too.
 */

function sh(cwd: string, ...args: string[]): string {

    return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
}

let clone: string;

beforeEach(() => {

    clone = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-wt-")));

    sh(clone, "init", "-q", "-b", "master");
    sh(clone, "config", "user.name", "Test");
    sh(clone, "config", "user.email", "test@example.invalid");
    sh(clone, "config", "core.autocrlf", "false");

    fs.mkdirSync(path.join(clone, "api"));
    fs.writeFileSync(path.join(clone, "api", "a.txt"), "one\n");
    sh(clone, "add", "-A");
    sh(clone, "commit", "-q", "-m", "first");
});

afterEach(() => {

    // Unlock and remove every worktree this test made, then the clone.
    for (const line of sh(clone, "worktree", "list", "--porcelain").split(/\r?\n/))
        if (line.startsWith("worktree ") && path.resolve(line.slice(9)) !== path.resolve(clone)) {

            try { sh(clone, "worktree", "unlock", line.slice(9)); } catch { /* not locked */ }
            try { sh(clone, "worktree", "remove", "--force", line.slice(9)); } catch { /* gone */ }
        }

    fs.rmSync(clone, { recursive: true, force: true });
});

describe("what a new workspace is offered", () => {

    it("a worktree from the branch checked out, with how many files are not committed", async () => {

        fs.writeFileSync(path.join(clone, "api", "a.txt"), "changed\n");
        fs.writeFileSync(path.join(clone, "new.txt"), "new\n");

        const offer = await worktreeOffer(path.join(clone, "api"));

        expect(offer).toEqual({ repo: path.resolve(clone), branch: "master", commit: sh(clone, "rev-parse", "HEAD"), uncommitted: 2 });
    });

    it("nothing for a folder not in git, or a repository with no commit", async () => {

        const plain = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-plain-"));
        const empty = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-empty-"));

        sh(empty, "init", "-q");

        try {

            expect(await worktreeOffer(plain)).toEqual({ none: "The main folder is not in a git repository." });
            expect(await worktreeOffer(empty)).toEqual({ none: "The repository has no commit yet." });

        } finally {

            fs.rmSync(plain, { recursive: true, force: true });
            fs.rmSync(empty, { recursive: true, force: true });
        }
    });
});

describe("making a worktree", () => {

    it("makes a locked worktree on a new branch under ~/.eesha/wt, and leaves the clone clean", async () => {

        fs.writeFileSync(path.join(clone, "api", "a.txt"), "mine\n");

        const made = await makeWorktree({ mainFolder: path.join(clone, "api"), branch: "12345-login", folderName: "12345", label: "12345 Login" });

        expect(inWorktrees(made.path)).toBe(true);
        expect(path.basename(made.path)).toBe("12345");
        expect(made).toMatchObject({ repo: path.resolve(clone), folder: path.join(made.path, "api"), branch: "12345-login", linked: false, state: "open" });
        expect(made.base).toEqual({ branch: "master", commit: sh(clone, "rev-parse", "HEAD") });

        // The worktree has what is committed; your uncommitted change stays in the clone.
        expect(fs.readFileSync(path.join(made.folder, "a.txt"), "utf8")).toBe("one\n");
        expect(sh(made.path, "symbolic-ref", "--short", "HEAD")).toBe("12345-login");
        expect(sh(clone, "worktree", "list", "--porcelain")).toContain("locked Eesha Code workspace 12345 Login");
        expect(sh(clone, "status", "--porcelain")).toBe("M api/a.txt");
    });

    it("refuses a branch that is already there, and a name git does not take", async () => {

        sh(clone, "branch", "taken");

        await expect(makeWorktree({ mainFolder: clone, branch: "taken", folderName: "x", label: "x" }))
            .rejects.toThrow("A branch named 'taken' is already in this repository. Pick another name.");

        await expect(makeWorktree({ mainFolder: clone, branch: "two words", folderName: "x", label: "x" }))
            .rejects.toThrow("'two words' cannot be a branch name.");
    });

    it("refuses a folder that is already a work item's worktree", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "first", folderName: "first", label: "first" });

        expect(await worktreeOffer(made.path)).toEqual({ none: "The main folder is already a work item's worktree." });
    });

    it("gives a second worktree with the same name a folder of its own", () => {

        const first = worktreeFolder(clone, "12345");

        fs.mkdirSync(first, { recursive: true });

        try {

            expect(worktreeFolder(clone, "12345")).toBe(`${first}-2`);
            expect(path.dirname(first).startsWith(worktreesHome())).toBe(true);

        } finally {

            fs.rmSync(first, { recursive: true, force: true });
        }
    });
});

describe("a worktree as it is now", () => {

    it("counts commits since it started and files not committed", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "work", folderName: "work", label: "work" });

        fs.writeFileSync(path.join(made.path, "b.txt"), "b\n");
        sh(made.path, "add", "-A");
        sh(made.path, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "b");
        fs.writeFileSync(path.join(made.path, "c.txt"), "c\n");

        expect(await worktreeView(made)).toEqual({ worktree: made, commits: 1, files: ["?? c.txt"], behind: 0, subjects: ["b"] });
    });

    it("says when its folder is gone", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "gone", folderName: "gone", label: "gone" });

        expect(await worktreeView({ ...made, path: path.join(made.path, "nothing-here") })).toMatchObject({ missing: true });
    });
});

describe("finishing a worktree", () => {

    it("Keep the branch: refused while files are not committed, then removes the folder and keeps the branch", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "keep-me", folderName: "keep", label: "keep" });

        fs.writeFileSync(path.join(made.path, "loose.txt"), "x\n");

        await expect(finishWorktree(made, "keep")).rejects.toThrow("1 file is not committed in the worktree.");
        expect(fs.existsSync(made.path)).toBe(true);

        fs.rmSync(path.join(made.path, "loose.txt"));

        const ended = await finishWorktree(made, "keep");

        expect(ended.state).toBe("kept");
        expect(fs.existsSync(made.path)).toBe(false);
        expect(sh(clone, "branch", "--list", "keep-me")).toContain("keep-me");
    });

    it("Throw it away: removes the folder and the branch, and keeps its last commit under refs/eesha/discarded", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "throw-me", folderName: "throw", label: "throw" });

        fs.writeFileSync(path.join(made.path, "b.txt"), "b\n");
        sh(made.path, "add", "-A");
        sh(made.path, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "b");

        const tip = sh(made.path, "rev-parse", "HEAD");

        fs.writeFileSync(path.join(made.path, "loose.txt"), "x\n");

        const ended = await finishWorktree(made, "discard");

        expect(ended.state).toBe("discarded");
        expect(fs.existsSync(made.path)).toBe(false);
        expect(sh(clone, "branch", "--list", "throw-me")).toBe("");
        expect(sh(clone, "rev-parse", `${DISCARDED_REFS}throw-me`)).toBe(tip);
    });
});

/** A commit in a folder, by the tests' own name. */
function commitIn(folder: string, file: string, text: string, message = file): void {

    fs.writeFileSync(path.join(folder, file), text);
    sh(folder, "add", "-A");
    sh(folder, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", message);
}

describe("committing, updating from the base, and merging into it", () => {

    it("commits every file not committed", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "c", folderName: "c", label: "c" });

        sh(made.path, "config", "user.name", "T");
        sh(made.path, "config", "user.email", "t@example.invalid");
        fs.writeFileSync(path.join(made.path, "x.txt"), "x\n");

        await expect(commitWorktree(made, " ")).rejects.toThrow("Write a commit message first.");
        await commitWorktree(made, "Add x");

        expect((await worktreeView(made)).commits).toBe(1);
        await expect(commitWorktree(made, "again")).rejects.toThrow("Nothing to commit");
    });

    it("says how far the base moved, and updates from it inside the worktree", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "u", folderName: "u", label: "u" });

        commitIn(clone, "base.txt", "base\n");

        expect((await worktreeView(made)).behind).toBe(1);

        sh(made.path, "config", "user.name", "T");
        sh(made.path, "config", "user.email", "t@example.invalid");

        expect((await updateWorktree(made)).text).toBe("Updated from master.");
        expect((await worktreeView(made)).behind).toBe(0);
        expect(fs.existsSync(path.join(made.path, "base.txt"))).toBe(true);
    });

    it("stops an update at a conflict, and leaves it in the worktree", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "k", folderName: "k", label: "k" });

        sh(made.path, "config", "user.name", "T");
        sh(made.path, "config", "user.email", "t@example.invalid");
        commitIn(made.path, "same.txt", "mine\n");
        commitIn(clone, "same.txt", "theirs\n");

        const updated = await updateWorktree(made);

        expect(updated.conflict).toEqual(["same.txt"]);
        expect((await worktreeView(made)).conflict).toBe(true);
        expect(sh(clone, "status", "--porcelain")).toBe("");

        await expect(mergeWorktree(made, {})).rejects.toThrow("still in a merge");
    });

    it("fast-forwards the base in the clone, removes the worktree and its branch", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "m", folderName: "m", label: "m" });

        commitIn(made.path, "one.txt", "1\n");
        commitIn(made.path, "two.txt", "2\n");

        const tip = sh(made.path, "rev-parse", "HEAD");
        const ended = await mergeWorktree(made, {});

        expect(ended).toMatchObject({ state: "merged", merged: tip });
        expect(sh(clone, "rev-parse", "HEAD")).toBe(tip);
        expect(fs.existsSync(path.join(clone, "two.txt"))).toBe(true);
        expect(fs.existsSync(made.path)).toBe(false);
        expect(sh(clone, "branch", "--list", "m")).toBe("");
    });

    it("as one commit, and moves only the branch when the base is checked out nowhere", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "s", folderName: "s", label: "s" });

        commitIn(made.path, "one.txt", "1\n");
        commitIn(made.path, "two.txt", "2\n");

        // The clone moves to another branch: master is checked out nowhere.
        sh(clone, "switch", "-q", "-c", "elsewhere");

        const view = await worktreeView(made);

        expect(view.subjects).toEqual(["one.txt", "two.txt"]);

        await expect(mergeWorktree(made, { squash: true })).rejects.toThrow("Write the message for the one commit first.");

        const ended = await mergeWorktree(made, { squash: true, message: "Both files" });

        expect(sh(clone, "log", "-1", "--format=%s", "master")).toBe("Both files");
        expect(sh(clone, "rev-list", "--count", "master")).toBe("2");
        expect(sh(clone, "rev-parse", "master")).toBe(ended.merged);
        expect(fs.existsSync(path.join(clone, "one.txt"))).toBe(false);
    });

    it("refuses while files are not committed, and changes nothing", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "d", folderName: "d", label: "d" });

        commitIn(made.path, "one.txt", "1\n");
        fs.writeFileSync(path.join(made.path, "loose.txt"), "x\n");

        const before = sh(clone, "rev-parse", "master");

        await expect(mergeWorktree(made, {})).rejects.toThrow("1 file is not committed in the worktree. Commit them first.");
        expect(sh(clone, "rev-parse", "master")).toBe(before);
    });
});

describe("the work item's own branch, and pushing", () => {

    let remote: string;

    beforeEach(() => {

        remote = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-remote-")));

        sh(remote, "init", "-q", "--bare");
        sh(clone, "remote", "add", "origin", remote);
        sh(clone, "push", "-q", "origin", "master");
    });

    afterEach(() => fs.rmSync(remote, { recursive: true, force: true }));

    it("fetches the work item's branch and checks it out, tracking the remote's", async () => {

        sh(clone, "branch", "12345-from-ado");
        sh(clone, "push", "-q", "origin", "12345-from-ado");
        sh(clone, "branch", "-q", "-D", "12345-from-ado");

        const made = await makeWorktree({ mainFolder: clone, branch: "12345-from-ado", folderName: "12345", label: "12345", linked: true });

        expect(made.linked).toBe(true);
        expect(sh(made.path, "rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/12345-from-ado");
    });

    it("says why when the work item's branch is not on the remote", async () => {

        await expect(makeWorktree({ mainFolder: clone, branch: "not-there", folderName: "x", label: "x", linked: true }))
            .rejects.toThrow("Could not fetch the work item's branch not-there from origin");
        expect(sh(clone, "branch", "--list", "not-there")).toBe("");
    });

    it("pushes the branch and sets its upstream", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "p", folderName: "p", label: "p" });

        commitIn(made.path, "one.txt", "1\n");

        const pushed = await pushWorktree(made);

        expect(path.resolve(pushed.remoteUrl)).toBe(path.resolve(remote));
        expect(sh(remote, "rev-parse", "p")).toBe(sh(made.path, "rev-parse", "HEAD"));
        expect(await remoteFor(clone, "master")).toBe("origin");
    });
});

describe("why a session may not be sent to", () => {

    it("names how its work item was finished, and says nothing for an open one or a folder elsewhere", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "t", folderName: "t", label: "t" });

        expect(closedText(made.folder, made)).toBeUndefined();
        expect(closedText(clone, { ...made, state: "merged" })).toBeUndefined();
        expect(closedText(made.folder, { ...made, state: "merged", merged: "1a2b3c4d" })).toContain("merged into master as 1a2b3c4");
        expect(closedText(made.folder, { ...made, state: "kept" })).toContain("the branch t kept");
        expect(closedText(path.join(worktreesHome(), "x-0000", "gone"), undefined)).toContain("worktree folder is gone");
    });
});

describe("the clone's folder a worktree folder stands for", () => {

    it("is the same place in the repository it was made from", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "mem", folderName: "mem", label: "mem" });

        expect(path.resolve(cloneFolderOf(path.join(made.path, "api")))).toBe(path.join(path.resolve(clone), "api"));
        expect(path.resolve(cloneFolderOf(made.path))).toBe(path.resolve(clone));
        expect(cloneFolderOf(clone)).toBe(clone);
    });
});

describe("the worktree's setup", () => {

    it("keeps relative paths and a command, and refuses paths outside the main folder", () => {

        expect(checkSetup(undefined)).toBeUndefined();
        expect(checkSetup({ copy: [" ", ""], run: "  " })).toBeUndefined();
        expect(checkSetup({ copy: [".env", "config\\local.json"], run: " npm ci " })).toEqual({ copy: [".env", "config/local.json"], run: "npm ci" });
        expect(checkSetup({ copy: ["../secret"] })).toHaveProperty("problem");
        expect(checkSetup({ copy: ["C:/x"] })).toHaveProperty("problem");
        expect(checkSetup({ copy: ["/etc/x"] })).toHaveProperty("problem");
        expect(checkSetup({ copy: ".env" })).toHaveProperty("problem");
        expect(checkSetup({ copy: [], run: "x".repeat(2001) })).toHaveProperty("problem");
    });

    it("copies the files that are there, folders too, and skips the rest", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "setup", folderName: "setup", label: "setup" });

        fs.writeFileSync(path.join(clone, ".env"), "KEY=1\n");
        fs.mkdirSync(path.join(clone, "config"));
        fs.writeFileSync(path.join(clone, "config", "local.json"), "{}");

        expect(copySetupFiles(clone, made.folder, [".env", "config", "missing.txt", "../outside"])).toEqual([".env", "config"]);
        expect(fs.readFileSync(path.join(made.folder, ".env"), "utf8")).toBe("KEY=1\n");
        expect(fs.existsSync(path.join(made.folder, "config", "local.json"))).toBe(true);
    });

    it("runs the command in the worktree, and says when it failed", async () => {

        const changed: string[] = [];
        const setups = new WorktreeSetups(key => changed.push(key));
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-setup-"));

        try {

            expect(setups.start("w", folder, "echo setup-ok")).toEqual({ ok: true });
            expect(setups.view("w")?.state).toBe("running");
            expect(setups.start("w", folder, "echo again")).toHaveProperty("problem");

            const done = await setups.wait("w");

            expect(done?.state).toBe("done");
            expect(done?.last).toContain("setup-ok");

            setups.start("w", folder, "exit 3");

            const failed = await setups.wait("w");

            expect(failed?.state).toBe("failed");
            expect(failed?.last).toContain("exit code 3");
            expect(changed.length).toBeGreaterThanOrEqual(4);

            setups.stop("w");
            expect(setups.view("w")).toBeUndefined();
            expect(await setups.wait("w")).toBeUndefined();

        } finally {

            fs.rmSync(folder, { recursive: true, force: true });
        }
    }, 30_000);
});

describe("checking worktrees when the server starts", () => {

    it("makes a missing folder again from its branch, and marks one whose branch is gone", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "chk", folderName: "chk", label: "chk" });

        expect(await checkWorktree(made)).toBe(made);

        sh(clone, "worktree", "unlock", made.path);
        fs.rmSync(made.path, { recursive: true, force: true });

        // The branch is still there: the folder can be made again.
        expect(await checkWorktree(made)).toBe(made);
        await remakeWorktree(made, "chk");
        expect(fs.readFileSync(path.join(made.path, "api", "a.txt"), "utf8")).toBe("one\n");
        await expect(remakeWorktree(made, "chk")).rejects.toThrow("there already");

        sh(clone, "worktree", "unlock", made.path);
        sh(clone, "worktree", "remove", "--force", made.path);
        sh(clone, "branch", "-D", "chk");

        expect(await checkWorktree(made, 5)).toMatchObject({ state: "gone", ended: 5 });
    });

    it("lets a thrown-away branch's kept last commit go after 14 days, with no record of it needed", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "old", folderName: "old", label: "old" });
        const ended = await finishWorktree(made, "discard");
        const kept = `${DISCARDED_REFS}old`;

        // The record is never looked at again: the session or workspace that had it was deleted.
        await dropOldDiscarded(ended.ended! + 1000);
        expect(sh(clone, "rev-parse", "--verify", "-q", kept)).not.toBe("");

        await dropOldDiscarded(ended.ended! + DISCARDED_KEEP_MS + 1000);
        expect(() => sh(clone, "rev-parse", "--verify", "-q", kept)).toThrow();
    });

    it("puts the kept last commit of a branch thrown away before the list was kept on it, from its record", async () => {

        const made = await makeWorktree({ mainFolder: clone, branch: "older", folderName: "older", label: "older" });
        const ended = await finishWorktree(made, "discard");
        const kept = `${DISCARDED_REFS}older`;

        // As if thrown away before the list was kept.
        fs.rmSync(discardedListFile(), { force: true });

        await dropOldDiscarded(ended.ended! + DISCARDED_KEEP_MS + 1000);
        expect(sh(clone, "rev-parse", "--verify", "-q", kept)).not.toBe("");

        expect(await checkWorktree(ended)).toBe(ended);

        await dropOldDiscarded(ended.ended! + DISCARDED_KEEP_MS + 1000);
        expect(() => sh(clone, "rev-parse", "--verify", "-q", kept)).toThrow();
    });

    it("starts the 14 days again when a branch of the same name is thrown away again", async () => {

        const day = 24 * 60 * 60_000;
        const first = Date.now();
        const kept = `${DISCARDED_REFS}again`;

        try {

            vi.spyOn(Date, "now").mockReturnValue(first);
            await finishWorktree(await makeWorktree({ mainFolder: clone, branch: "again", folderName: "again", label: "again" }), "discard");

            vi.spyOn(Date, "now").mockReturnValue(first + 10 * day);
            await finishWorktree(await makeWorktree({ mainFolder: clone, branch: "again", folderName: "again", label: "again" }), "discard");

        } finally {

            vi.restoreAllMocks();
        }

        // 15 days after the first, 5 after the second: kept.
        await dropOldDiscarded(first + 15 * day);
        expect(sh(clone, "rev-parse", "--verify", "-q", kept)).not.toBe("");

        await dropOldDiscarded(first + 25 * day);
        expect(() => sh(clone, "rev-parse", "--verify", "-q", kept)).toThrow();
    });
});

describe("worktree folders in Settings › Storage", () => {

    it("lists each folder with its owner and size, and removes one nothing uses", async () => {

        const used = await makeWorktree({ mainFolder: clone, branch: "used", folderName: "used", label: "used" });
        const left = await makeWorktree({ mainFolder: clone, branch: "left", folderName: "left", label: "left" });

        const listed = worktreeFolders(new Map([[folderKey(used.path), { name: "Workspace used", branch: "used" }]]));
        const same = (one: string, other: string): boolean => folderKey(one) === folderKey(other);

        expect(listed.find(one => same(one.path, used.path))).toMatchObject({ owner: "Workspace used", branch: "used" });
        expect(listed.find(one => same(one.path, left.path))?.owner).toBeUndefined();
        expect(listed.find(one => same(one.path, left.path))!.bytes).toBeGreaterThan(0);

        await removeWorktreeFolder(left.path);

        expect(fs.existsSync(left.path)).toBe(false);
        expect(sh(clone, "worktree", "list")).not.toContain("left");
        await expect(removeWorktreeFolder(clone)).rejects.toThrow("under ~/.eesha/wt");
    });
});

describe("a session's own branch inside the work item (level 2)", () => {

    it("is named from the work item's number, the first message and the session id", () => {

        const link = { kind: "workitem" as const, id: "12345" };

        expect(sessionBranchName(link, "Try a cache for the token lookup!", "2026-11-30T10-00-00-K3X9Q2")).toBe("12345-try-a-cache-for-the-k3x9q2");
        expect(sessionBranchName({ kind: "issue", id: "me/app#7" }, "", "x-abcdef")).toBe("7-session-abcdef");
        expect(sessionBranchName(undefined, "fix it", "x-abcdef")).toBe("fix-it-abcdef");
    });

    it("branches from the work item's last commit, and merges back into it in the work item's folder", async () => {

        const workItem = await makeWorktree({ mainFolder: path.join(clone, "api"), branch: "12345-fix", folderName: "12345", label: "w" });

        fs.writeFileSync(path.join(workItem.folder, "w.txt"), "work item\n");
        sh(workItem.path, "add", "-A");
        sh(workItem.path, "commit", "-q", "-m", "work item commit");

        const own = await makeSessionBranch(workItem, { branch: "12345-try-abc123", folderName: "12345-abc123", label: "w" });

        expect(own).toMatchObject({ repo: workItem.repo, branch: "12345-try-abc123", base: { branch: "12345-fix", commit: sh(workItem.path, "rev-parse", "HEAD") }, state: "open" });
        expect(own.folder).toBe(path.join(own.path, "api"));
        expect(fs.existsSync(path.join(own.folder, "w.txt"))).toBe(true);
        expect(sh(clone, "worktree", "list", "--porcelain")).toContain("locked");

        fs.writeFileSync(path.join(own.folder, "s.txt"), "session\n");
        await commitWorktree(own, "session commit");

        // The work item's branch moved on meanwhile: merge back updates from it first.
        fs.writeFileSync(path.join(workItem.folder, "w2.txt"), "more\n");
        sh(workItem.path, "add", "-A");
        sh(workItem.path, "commit", "-q", "-m", "more work item");

        expect((await worktreeView(own)).behind).toBe(1);

        const merged = await mergeWorktree(own, { into: workItem.path });

        expect(merged.state).toBe("merged");
        expect(sh(workItem.path, "rev-parse", "HEAD")).toBe(merged.merged);
        expect(fs.readFileSync(path.join(workItem.folder, "s.txt"), "utf8")).toBe("session\n");
        expect(fs.existsSync(own.path)).toBe(false);
        expect(() => sh(clone, "rev-parse", "--verify", "-q", "refs/heads/12345-try-abc123")).toThrow();

        // Your clone was not touched.
        expect(sh(clone, "rev-parse", "--abbrev-ref", "HEAD")).toBe("master");
        expect(fs.existsSync(path.join(clone, "api", "s.txt"))).toBe(false);
    });

    it("is refused into a work item's folder that is not the one named, and thrown away on its own", async () => {

        const workItem = await makeWorktree({ mainFolder: clone, branch: "w-two", folderName: "two", label: "w" });
        const own = await makeSessionBranch(workItem, { branch: "two-try-abc123", folderName: "two-abc123", label: "w" });

        fs.writeFileSync(path.join(own.folder, "s.txt"), "session\n");
        await commitWorktree(own, "session commit");

        await expect(mergeWorktree(own, {})).rejects.toThrow("checked out in another worktree");

        const ended = await finishWorktree(own, "discard");

        expect(ended.state).toBe("discarded");
        expect(fs.existsSync(own.path)).toBe(false);
        expect(sh(clone, "rev-parse", "--verify", "-q", `${DISCARDED_REFS}two-try-abc123`)).not.toBe("");
        expect(sh(workItem.path, "rev-parse", "--abbrev-ref", "HEAD")).toBe("w-two");
        expect(closedText(path.join(own.folder), ended, true)).toContain("This session's branch was thrown away");
    });

    it("is kept in the session's file, and a Go back copy finds it through the session that owns it", async () => {

        const workItem = await makeWorktree({ mainFolder: clone, branch: "w-three", folderName: "three", label: "w" });
        const owner = newChatId(Date.now());
        const copy = newChatId(Date.now() + 1000);
        const own = await makeSessionBranch(workItem, { branch: "three-x-abc123", folderName: "three-abc123", label: "w" });

        try {

            writeSession(owner, { folders: [own.folder], scratch: false, workspace: "k", branch: own });
            writeSession(copy, { folders: [own.folder], scratch: false, workspace: "k", branchOf: owner });

            expect(readSession(owner)?.branch).toEqual(own);
            expect(sessionBranchOf(owner)).toEqual({ owner, branch: own });
            expect(sessionBranchOf(copy)).toEqual({ owner, branch: own });

        } finally {

            removeSession(owner);
            removeSession(copy);
        }
    });

    it("is on by default for a schedule; a schedule may share the work item's folder", () => {

        const sent = { name: "Nightly", text: "Run the tests", days: [1], time: "09:00", on: true };

        expect(scheduleProblem(sent, "k", [], [])).not.toHaveProperty("schedule.sharedFolder");
        expect(scheduleProblem({ ...sent, sharedFolder: true }, "k", [], [])).toHaveProperty("schedule.sharedFolder", true);
    });
});
