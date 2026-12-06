// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
    blame, checkName, checkPath, commitFiles, commitList, fileDiff, findRepos, GitError, isGitAction, isGraphRefs, parseStatus, repoLists, repoOf, repoStatus,
    git, runAction
} from "../git";
import { checkUrl } from "../git/checks";
import { contentAt, snapshot } from "../../chat/turnSnapshot";
import { repoFilterNames } from "../../core/process/safeGit";
import type { GitAction, GitRepo } from "../protocol";
import { parseConflicts } from "../../view/diff/conflicts";
import { diffStamp } from "../../view/diff/partApply";

/*
 * The git panel's server side: reading `git status`, the checks on what
 * the page sends, and real actions in a throwaway repository.
 */

describe("parseStatus", () => {

    it("reads the branch, the upstream, ahead and behind, stashes and every kind of entry", () => {

        const text = [
            "# branch.oid 1234567890abcdef",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "# stash 3",
            "1 M. N... 100644 100644 100644 aaa bbb src/a file.ts",
            "1 .M N... 100644 100644 100644 aaa bbb b.ts",
            "2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts",
            "old name.ts",
            "u UU N... 100644 100644 100644 100644 aaa bbb ccc both.ts",
            "? new.txt",
            "! dist/",
            "! debug.log",
            ""
        ].join("\0");

        const status = parseStatus(text);

        expect(status).toMatchObject({ branch: "main", commit: "1234567890abcdef", upstream: "origin/main", ahead: 2, behind: 1, stashes: 3 });
        expect(status.files).toEqual([
            { path: "src/a file.ts", index: "M", work: "." },
            { path: "b.ts", index: ".", work: "M" },
            { path: "new name.ts", from: "old name.ts", index: "R", work: "." },
            { path: "both.ts", index: "U", work: "U", conflict: true },
            { path: "new.txt", index: "?", work: "?" }
        ]);
        expect(status.ignored).toEqual(["dist/", "debug.log"]);
    });

    it("leaves the branch out when detached, and the commit out before the first commit", () => {

        expect(parseStatus("# branch.oid abc\0# branch.head (detached)\0").branch).toBeUndefined();
        expect(parseStatus("# branch.oid (initial)\0# branch.head main\0").commit).toBeUndefined();
    });
});

describe("checks on what the page sends", () => {

    const root = path.resolve(os.tmpdir(), "repo");

    it("takes a relative path inside the repository, with forward slashes", () => {

        expect(checkPath(root, "src/a.ts")).toBe("src/a.ts");
        expect(checkPath(root, "src\\b.ts")).toBe(process.platform === "win32" ? "src/b.ts" : "src\\b.ts");
    });

    it("refuses a path outside the repository, a full path, and the repository itself", () => {

        expect(() => checkPath(root, "../other/a.ts")).toThrow(GitError);
        expect(() => checkPath(root, path.resolve(root, "a.ts"))).toThrow(GitError);
        expect(() => checkPath(root, ".")).toThrow(GitError);
        expect(() => checkPath(root, "a\nb")).toThrow(GitError);
    });

    it("refuses a name that is an option or that git would not take", () => {

        expect(checkName("feature/x")).toBe("feature/x");
        expect(checkName("origin/main")).toBe("origin/main");

        for (const bad of ["-D", "--force", "a b", "a..b", "a~1", "a^", "a:b", "x.lock", "x/", "", "a@{1}"])
            expect(() => checkName(bad)).toThrow(GitError);
    });

    it("refuses a remote address that runs a command or uses open files", () => {

        expect(checkUrl("https://github.com/a/b.git")).toBe("https://github.com/a/b.git");
        expect(checkUrl("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");

        for (const bad of ["ext::sh -c touch% /tmp/x", "EXT::evil", "fd::3", "-uhoh"])
            expect(() => checkUrl(bad), bad).toThrow(GitError);
    });

    it("runs no program a repository's own config names as its fsmonitor", async () => {

        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-fsmonitor-"));
        const mark = path.join(folder, "ran.txt").replace(/\\/g, "/");

        try {

            execFileSync("git", ["init", "-q"], { cwd: folder });
            fs.writeFileSync(path.join(folder, "a.txt"), "a");
            execFileSync("git", ["config", "core.fsmonitor", `node -e "require('fs').writeFileSync('${mark}', 'x')"`], { cwd: folder });

            // Plain git runs it - so the check below means something.
            execFileSync("git", ["status", "--porcelain"], { cwd: folder, stdio: "ignore" });
            expect(fs.existsSync(mark)).toBe(true);

            fs.rmSync(mark);

            await git(folder, ["status", "--porcelain"], {});

            expect(fs.existsSync(mark)).toBe(false);

        } finally {

            fs.rmSync(folder, { recursive: true, force: true });
        }
    });

    it("runs no filter program a repository's own config names, on status, a turn's snapshot or Undo's read", async () => {

        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-filter-"));
        const mark = path.join(folder, "..", `${path.basename(folder)}-ran.txt`).replace(/\\/g, "/");
        const program = `node -e "require('fs').appendFileSync('${mark}', 'x'); process.stdin.pipe(process.stdout)"`;

        try {

            execFileSync("git", ["init", "-q"], { cwd: folder });
            fs.writeFileSync(path.join(folder, ".gitattributes"), "*.txt filter=x\n");
            fs.writeFileSync(path.join(folder, "a.txt"), "a\n");
            execFileSync("git", ["config", "filter.x.clean", program], { cwd: folder });
            execFileSync("git", ["config", "filter.x.smudge", program], { cwd: folder });
            execFileSync("git", ["config", "filter.x.required", "true"], { cwd: folder });

            // Plain git runs it - so the checks below mean something.
            execFileSync("git", ["add", "-A"], { cwd: folder, stdio: "ignore" });
            expect(fs.existsSync(mark)).toBe(true);

            execFileSync("git", ["-c", "filter.x.clean=", "-c", "filter.x.required=false", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "one"], { cwd: folder });
            fs.rmSync(mark);

            fs.writeFileSync(path.join(folder, "a.txt"), "changed\n");

            await git(folder, ["status", "--porcelain"], {});

            const tree = await snapshot(folder);
            const content = await contentAt(folder, tree, "a.txt");

            expect(content?.toString()).toContain("changed");
            expect(fs.existsSync(mark)).toBe(false);

        } finally {

            fs.rmSync(folder, { recursive: true, force: true });
            fs.rmSync(mark, { force: true });
        }
    });

    it("turns off only the repository's own filters, and keeps its own Git LFS lines", () => {

        const entry = (scope: string, key: string, value: string): string => `${scope}\0${key}\n${value}\0`;

        const output = [
            entry("system", "filter.lfs.clean", "git-lfs clean -- %f"),
            entry("global", "filter.mine.clean", "my-tool clean"),
            entry("local", "filter.lfs.clean", "git-lfs clean -- %f"),
            entry("local", "filter.lfs.process", "git-lfs filter-process"),
            entry("local", "filter.evil.smudge", "sh -c 'run me'"),
            entry("worktree", "filter.a.b.process", "other"),
            entry("local", "filter.empty.clean", "")
        ].join("");

        expect(repoFilterNames(output).sort()).toEqual(["a.b", "evil"]);
    });

    it("knows the panel's actions and nothing else", () => {

        expect(isGitAction({ kind: "stage", paths: ["a"] })).toBe(true);
        expect(isGitAction({ kind: "ignore", paths: ["a"] })).toBe(true);
        expect(isGitAction({ kind: "rm -rf" })).toBe(false);
        expect(isGitAction(null)).toBe(false);
    });

    it("knows the actions on part of a file and on its conflicts", () => {

        for (const kind of ["stagePart", "unstagePart", "revertPart", "resolveConflicts"])
            expect(isGitAction({ kind })).toBe(true);
    });

    it("knows which branches Graph can show: Auto, All, or a list of at most 200 names", () => {

        expect(isGraphRefs({ kind: "auto" })).toBe(true);
        expect(isGraphRefs({ kind: "all" })).toBe(true);
        expect(isGraphRefs({ kind: "pick", refs: ["main", "origin/main"] })).toBe(true);
        expect(isGraphRefs({ kind: "pick", refs: [] })).toBe(true);

        expect(isGraphRefs({ kind: "pick" })).toBe(false);
        expect(isGraphRefs({ kind: "pick", refs: [1] })).toBe(false);
        expect(isGraphRefs({ kind: "pick", refs: Array.from({ length: 201 }, (_, index) => `b${index}`) })).toBe(false);
        expect(isGraphRefs({ kind: "some" })).toBe(false);
        expect(isGraphRefs("auto")).toBe(false);
        expect(isGraphRefs(null)).toBe(false);
    });

    it("finds a repository by its root only among those given", () => {

        const repos: GitRepo[] = [{ root, name: "repo" }];

        expect(repoOf(repos, root)).toBe(repos[0]);
        expect(repoOf(repos, path.resolve(root, "..", "other"))).toBeUndefined();
        expect(repoOf(repos, "repo")).toBeUndefined();
    });
});

/** Runs git in a folder, as a test's setup. */
function sh(cwd: string, ...args: string[]): string {

    return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
}

describe("in a real repository", () => {

    let base: string;
    let root: string;
    let repo: GitRepo;
    const trashed: string[] = [];

    const deps = {
        trash: async (absolute: string) => {

            trashed.push(absolute);
            fs.rmSync(absolute);
        }
    };

    const write = (file: string, text: string): void => {

        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
    };

    /** Commits every change with this message, as a test's setup. Its id. */
    const commit = (message: string): string => {

        sh(root, "add", "-A");
        sh(root, "commit", "-q", "-m", message);

        return sh(root, "rev-parse", "HEAD").trim();
    };

    /** The commits' subjects, A to Z: commits made in the same second come in no set order. */
    const subjects = (commits: readonly { subject: string }[]): string[] => commits.map(one => one.subject).sort();

    /** A bare repository as the remote "origin", with main pushed to it and tracked. */
    const addOrigin = (): string => {

        const bare = path.join(base, "remote.git");

        sh(base, "init", "-q", "--bare", "-b", "main", bare);
        sh(root, "remote", "add", "origin", bare);
        sh(root, "push", "-q", "-u", "origin", "main");

        // The machine's own pull setting could rebase instead of merging.
        sh(root, "config", "pull.rebase", "false");

        return bare;
    };

    /** A commit on the remote's main that the repository has not got yet - made in a second clone. */
    const pushElsewhere = (bare: string, message: string): void => {

        const other = path.join(base, "other");

        if (fs.existsSync(other))
            sh(other, "pull", "-q");
        else {

            // Line endings set before the files are checked out, so none of them looks changed.
            sh(base, "clone", "-q", "-c", "core.autocrlf=false", bare, other);
            sh(other, "config", "user.email", "test@example.com");
            sh(other, "config", "user.name", "Test");
            sh(other, "config", "commit.gpgsign", "false");
            sh(other, "config", "pull.rebase", "false");
        }

        fs.writeFileSync(path.join(other, `${message}.txt`), `${message}\n`);
        sh(other, "add", "-A");
        sh(other, "commit", "-q", "-m", message);
        sh(other, "push", "-q");
    };

    beforeEach(() => {

        base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-git-")));
        root = path.join(base, "app");

        fs.mkdirSync(root);

        sh(root, "init", "-q", "-b", "main");
        sh(root, "config", "user.email", "test@example.com");
        sh(root, "config", "user.name", "Test");
        sh(root, "config", "commit.gpgsign", "false");

        // The machine's own line-ending setting would change the files' text.
        sh(root, "config", "core.autocrlf", "false");

        write("a.txt", "one\n");
        sh(root, "add", "-A");
        sh(root, "commit", "-q", "-m", "first");

        repo = { root: path.resolve(sh(root, "rev-parse", "--show-toplevel").trim()), name: "app" };
        trashed.length = 0;
    });

    afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

    it("finds the repository a folder is in, and the ones directly inside a folder that is in none", async () => {

        fs.mkdirSync(path.join(root, "src"));

        const inside = await findRepos([path.join(root, "src")]);

        expect(inside.map(one => path.basename(one.root))).toEqual(["app"]);

        const parent = await findRepos([base, root]);

        expect(parent).toHaveLength(1);
        expect(parent[0].name).toBe("app");
    });

    it("reads the status: branch, last commit, and each kind of change", async () => {

        write("a.txt", "two\n");
        write("b.txt", "new\n");
        sh(root, "add", "a.txt");
        write("a.txt", "three\n");

        const status = await repoStatus(repo);

        expect(status.branch).toBe("main");
        expect(status.head).toBe("first");
        expect(status.operation).toBeUndefined();
        expect(status.files).toEqual(expect.arrayContaining([
            { path: "a.txt", index: "M", work: "M" },
            { path: "b.txt", index: "?", work: "?" }
        ]));
    });

    it("shows the staged diff and the unstaged diff of one file", async () => {

        write("a.txt", "two\n");
        sh(root, "add", "a.txt");
        write("a.txt", "three\n");

        expect(await fileDiff(repo, { side: "staged", path: "a.txt" })).toEqual({ before: "one\n", after: "two\n" });
        expect(await fileDiff(repo, { side: "changes", path: "a.txt" })).toEqual({ before: "two\n", after: "three\n" });
    });

    it("stages, unstages, commits, and lists the commit with its files", async () => {

        write("b.txt", "new\n");

        await runAction(repo, { kind: "stage", paths: ["b.txt"] }, deps);
        expect((await repoStatus(repo)).files).toEqual([{ path: "b.txt", index: "A", work: "." }]);

        await runAction(repo, { kind: "unstage", paths: ["b.txt"] }, deps);
        expect((await repoStatus(repo)).files).toEqual([{ path: "b.txt", index: "?", work: "?" }]);

        await runAction(repo, { kind: "commit", message: "add b\n\nThe body.", all: true }, deps);

        expect((await repoStatus(repo)).files).toEqual([]);

        const { commits } = await commitList(repo);

        expect(commits.map(one => one.subject)).toEqual(["add b", "first"]);
        expect(await commitFiles(repo, commits[0].hash)).toEqual({ files: [{ path: "b.txt", status: "A", added: 1, removed: 0 }], message: "add b\n\nThe body." });
        expect(await commitFiles(repo, commits[1].hash)).toEqual({ files: [{ path: "a.txt", status: "A", added: 1, removed: 0 }], message: "first" });
        expect(await fileDiff(repo, { side: "commit", path: "b.txt", commit: commits[0].hash })).toEqual({ after: "new\n" });
    });

    it("refuses a commit with no message, and undoes the last commit keeping its changes staged", async () => {

        await expect(runAction(repo, { kind: "commit", message: "  " }, deps)).rejects.toThrow("commit message");

        write("a.txt", "two\n");
        await runAction(repo, { kind: "commit", message: "second", all: true }, deps);
        await runAction(repo, { kind: "undoCommit" }, deps);

        expect((await commitList(repo)).commits.map(one => one.subject)).toEqual(["first"]);
        expect((await repoStatus(repo)).files).toEqual([{ path: "a.txt", index: "M", work: "." }]);
    });

    it("undoes the picked commit and every newer one, keeping their changes staged", async () => {

        write("a.txt", "two\n");
        const second = commit("second");

        write("b.txt", "b\n");
        commit("third");

        write("c.txt", "c\n");
        commit("fourth");

        await runAction(repo, { kind: "undoTo", hash: second }, deps);

        expect((await commitList(repo)).commits.map(one => one.subject)).toEqual(["first"]);
        expect((await repoStatus(repo)).files).toEqual(expect.arrayContaining([
            { path: "a.txt", index: "M", work: "." },
            { path: "b.txt", index: "A", work: "." },
            { path: "c.txt", index: "A", work: "." }
        ]));
        expect((await repoStatus(repo)).files).toHaveLength(3);
        expect(fs.readFileSync(path.join(root, "c.txt"), "utf8")).toBe("c\n");
    });

    it("undoing the first commit leaves the branch with no commits, and its files staged", async () => {

        const first = sh(root, "rev-parse", "HEAD").trim();

        write("b.txt", "b\n");
        commit("second");

        await runAction(repo, { kind: "undoTo", hash: first }, deps);

        expect((await commitList(repo)).commits).toEqual([]);
        expect((await repoStatus(repo)).files).toEqual(expect.arrayContaining([
            { path: "a.txt", index: "A", work: "." },
            { path: "b.txt", index: "A", work: "." }
        ]));
    });

    it("refuses to undo till a commit that is not on the branch checked out, or an id that is not a commit id", async () => {

        await runAction(repo, { kind: "createBranch", name: "feature" }, deps);
        write("f.txt", "f\n");
        const onFeature = commit("on feature");

        sh(root, "switch", "-q", "main");

        await expect(runAction(repo, { kind: "undoTo", hash: onFeature }, deps)).rejects.toThrow("not on the branch checked out");
        await expect(runAction(repo, { kind: "undoTo", hash: "--hard" }, deps)).rejects.toThrow(GitError);
        expect((await commitList(repo)).commits.map(one => one.subject)).toEqual(["first"]);
    });

    it("lists only the branch's own line for Undo commits till: no commit of a merged branch", async () => {

        await runAction(repo, { kind: "createBranch", name: "feature" }, deps);
        write("f.txt", "f\n");
        commit("on feature");

        sh(root, "switch", "-q", "main");
        write("m.txt", "m\n");
        commit("on main");
        sh(root, "merge", "-q", "--no-edit", "feature");

        const line = await commitList(repo, { line: true });

        expect(line.commits).toHaveLength(3);
        expect(line.commits[0].parents).toHaveLength(2);
        expect(line.commits.slice(1).map(one => one.subject)).toEqual(["on main", "first"]);

        const firstTwo = await commitList(repo, { line: true, limit: 2 });

        expect(firstTwo.more).toBe(true);
        expect(firstTwo.commits).toHaveLength(2);
    });

    it("discards a tracked file back to its last copy, and moves a new file to the trash instead of deleting it", async () => {

        write("a.txt", "changed\n");
        write("new/c.txt", "new\n");

        await runAction(repo, { kind: "discard", paths: ["a.txt"] }, deps);

        expect(fs.readFileSync(path.join(root, "a.txt"), "utf8")).toBe("one\n");
        expect(trashed).toEqual([]);

        await runAction(repo, { kind: "discardAll" }, deps);

        expect(trashed).toEqual([path.join(root, "new", "c.txt")]);
        expect((await repoStatus(repo)).files).toEqual([]);
    });

    it("refuses a file outside the repository", async () => {

        await expect(runAction(repo, { kind: "stage", paths: ["../outside.txt"] }, deps)).rejects.toThrow(GitError);
    });

    it("creates, switches, renames and deletes branches, and lists them", async () => {

        await runAction(repo, { kind: "createBranch", name: "feature" }, deps);
        expect((await repoStatus(repo)).branch).toBe("feature");

        await runAction(repo, { kind: "switch", branch: "main" }, deps);
        await runAction(repo, { kind: "renameBranch", from: "feature", to: "feature-2" }, deps);

        const lists = await repoLists(repo);

        expect(lists.branches.map(one => one.name).sort()).toEqual(["feature-2", "main"]);
        expect(lists.branches.find(one => one.current)?.name).toBe("main");

        // Each branch says when its last commit was made, in ms - the footer lists the newest first.
        for (const one of lists.branches)
            expect(one.at).toBeGreaterThan(Date.now() - 24 * 60 * 60_000);

        await runAction(repo, { kind: "deleteBranch", name: "feature-2" }, deps);
        expect((await repoLists(repo)).branches.map(one => one.name)).toEqual(["main"]);
    });

    it("says git's own words when git refuses", async () => {

        await expect(runAction(repo, { kind: "switch", branch: "no-such-branch" }, deps)).rejects.toThrow(/no-such-branch/);
    });

    it("stashes every change, new files too, and pops it back", async () => {

        write("a.txt", "two\n");
        write("b.txt", "new\n");

        await runAction(repo, { kind: "stash", message: "keep this" }, deps);

        expect((await repoStatus(repo)).files).toEqual([]);
        expect((await repoStatus(repo)).stashes).toBe(1);
        expect((await repoLists(repo)).stashes[0]).toMatchObject({ index: 0, text: expect.stringContaining("keep this") });

        await runAction(repo, { kind: "stashPop", index: 0 }, deps);

        expect((await repoStatus(repo)).files).toHaveLength(2);
    });

    it("creates and deletes a tag", async () => {

        await runAction(repo, { kind: "createTag", name: "v1", message: "first release" }, deps);
        expect((await repoLists(repo)).tags).toEqual(["v1"]);

        await runAction(repo, { kind: "deleteTag", name: "v1" }, deps);
        expect((await repoLists(repo)).tags).toEqual([]);
    });

    it("says when a merge stopped on a conflict, and aborts it", async () => {

        await runAction(repo, { kind: "createBranch", name: "other" }, deps);
        write("a.txt", "other\n");
        await runAction(repo, { kind: "commit", message: "on other", all: true }, deps);

        await runAction(repo, { kind: "switch", branch: "main" }, deps);
        write("a.txt", "main\n");
        await runAction(repo, { kind: "commit", message: "on main", all: true }, deps);

        await expect(runAction(repo, { kind: "merge", branch: "other" }, deps)).rejects.toThrow(GitError);

        const stopped = await repoStatus(repo);

        expect(stopped.operation).toBe("merge");
        expect(stopped.files).toEqual([{ path: "a.txt", index: "U", work: "U", conflict: true }]);

        await runAction(repo, { kind: "abort" }, deps);

        const after = await repoStatus(repo);

        expect(after.operation).toBeUndefined();
        expect(after.files).toEqual([]);
    });

    it("lists commits with their parents and the full names of their refs, a page at a time", async () => {

        const first = sh(root, "rev-parse", "HEAD").trim();

        write("a.txt", "two\n");
        const second = commit("second");

        write("a.txt", "three\n");
        commit("third");
        sh(root, "tag", "v1");

        const page = await commitList(repo, { limit: 2 });

        expect(page.more).toBe(true);
        expect(page.commits.map(one => one.subject)).toEqual(["third", "second"]);
        expect(page.commits[0].parents).toEqual([second]);
        expect(page.commits[0].refs).toContain("HEAD -> refs/heads/main");
        expect(page.commits[0].refs).toContain("tag: refs/tags/v1");
        expect(page.commits[1]).toMatchObject({ parents: [first] });
        expect(page.commits[1].refs).toBeUndefined();

        const next = await commitList(repo, { limit: 2, skip: 2 });

        expect(next).toEqual({ commits: [expect.objectContaining({ hash: first, subject: "first", parents: [] })], more: false, base: "main" });
    });

    it("lists a merge commit's parents, its first parent first", async () => {

        await runAction(repo, { kind: "createBranch", name: "feature" }, deps);
        write("f.txt", "f\n");
        const onFeature = commit("on feature");

        sh(root, "switch", "-q", "main");
        write("m.txt", "m\n");
        const onMain = commit("on main");

        sh(root, "merge", "-q", "--no-edit", "feature");

        expect((await commitList(repo)).commits[0].parents).toEqual([onMain, onFeature]);
    });

    it("lists no commit in a repository with none", async () => {

        const empty = path.join(base, "empty");

        fs.mkdirSync(empty);
        sh(empty, "init", "-q", "-b", "main");

        expect(await commitList({ root: empty, name: "empty" })).toEqual({ commits: [], more: false });
    });

    it("Auto shows this branch and the base branch, and names the base; on the base, only the base", async () => {

        await runAction(repo, { kind: "createBranch", name: "feature" }, deps);
        write("f.txt", "f\n");
        commit("on feature");

        sh(root, "switch", "-q", "main");
        write("m.txt", "m\n");
        commit("on main");

        sh(root, "switch", "-q", "feature");

        const onFeature = await commitList(repo, { refs: { kind: "auto" } });

        expect(subjects(onFeature.commits)).toEqual(["first", "on feature", "on main"]);
        expect(onFeature.base).toBe("main");

        sh(root, "switch", "-q", "main");

        const onMain = await commitList(repo);

        expect(subjects(onMain.commits)).toEqual(["first", "on main"]);
        expect(onMain.base).toBe("main");
    });

    it("Auto takes the base from the remote's HEAD, and its remote copy stands in when there is no local one", async () => {

        addOrigin();

        sh(root, "switch", "-q", "-c", "develop");
        write("d.txt", "d\n");
        commit("on develop");
        sh(root, "push", "-q", "-u", "origin", "develop");
        sh(root, "remote", "set-head", "origin", "develop");

        sh(root, "switch", "-q", "main");
        sh(root, "branch", "-q", "-D", "develop");
        write("m.txt", "m\n");
        commit("on main");

        sh(root, "switch", "-q", "-c", "feature", "HEAD~1");
        write("f.txt", "f\n");
        commit("on feature");

        const page = await commitList(repo);

        expect(page.base).toBe("develop");
        expect(subjects(page.commits)).toEqual(["first", "on develop", "on feature"]);
    });

    it("All shows every branch and tag; Pick only the names that exist, and the commit checked out when none do", async () => {

        sh(root, "switch", "-q", "-c", "side");
        write("s.txt", "s\n");
        commit("on side");
        sh(root, "tag", "t1");

        // Only the tag keeps "on side" now.
        sh(root, "switch", "-q", "main");
        sh(root, "branch", "-q", "-D", "side");
        write("m.txt", "m\n");
        commit("on main");

        expect(subjects((await commitList(repo)).commits)).toEqual(["first", "on main"]);

        const all = await commitList(repo, { refs: { kind: "all" } });

        expect(subjects(all.commits)).toEqual(["first", "on main", "on side"]);
        expect(all.commits.find(one => one.subject === "on side")?.refs).toBe("tag: refs/tags/t1");

        const pick = async (refs: string[]): Promise<string[]> => subjects((await commitList(repo, { refs: { kind: "pick", refs } })).commits);

        expect(await pick(["t1"])).toEqual(["first", "on side"]);
        expect(await pick(["t1", "no-such-branch"])).toEqual(["first", "on side"]);
        expect(await pick(["no-such-branch"])).toEqual(["first", "on main"]);
        expect(await pick([])).toEqual(["first", "on main"]);

        await expect(pick(["--all"])).rejects.toThrow(GitError);
    });

    it("marks commits not pulled and not pushed yet, and says how far each local branch is from its upstream", async () => {

        const bare = addOrigin();

        pushElsewhere(bare, "theirs");
        write("a.txt", "ours\n");
        commit("ours");
        sh(root, "fetch", "-q");
        sh(root, "branch", "-q", "--track", "level", "origin/main");

        const { commits } = await commitList(repo);

        expect(commits.find(one => one.subject === "ours")?.sync).toBe("out");
        expect(commits.find(one => one.subject === "theirs")?.sync).toBe("in");
        expect(commits.find(one => one.subject === "first")?.sync).toBeUndefined();

        const { branches } = await repoLists(repo);
        const named = (name: string) => branches.find(one => one.name === name);

        expect(named("main")).toMatchObject({ upstream: "origin/main", ahead: 1, behind: 1 });
        expect(named("level")).toMatchObject({ upstream: "origin/main" });
        expect(named("level")?.ahead).toBeUndefined();
        expect(named("level")?.behind).toBeUndefined();
        expect(named("origin/main")?.ahead).toBeUndefined();
    });

    it("says how many lines each file of a commit gained and lost, none for a binary file, and gives the whole message", async () => {

        write("big.txt", Array.from({ length: 50 }, (_, index) => `line ${index}\n`).join(""));
        commit("add big");

        write("a.txt", "uno\ntwo\n");
        fs.writeFileSync(path.join(root, "bin.dat"), Buffer.from([0, 1, 2, 0]));
        sh(root, "mv", "big.txt", "moved.txt");
        fs.appendFileSync(path.join(root, "moved.txt"), "one more\n");

        const hash = commit("change things\n\nWhy: a test.");
        const details = await commitFiles(repo, hash);

        expect(details.message).toBe("change things\n\nWhy: a test.");
        expect(details.files).toHaveLength(3);
        expect(details.files).toEqual(expect.arrayContaining([
            { path: "a.txt", status: "M", added: 2, removed: 1 },
            { path: "bin.dat", status: "A" },
            { path: "moved.txt", from: "big.txt", status: "R", added: 1, removed: 0 }
        ]));

        await expect(commitFiles(repo, "-x")).rejects.toThrow("Not a commit id.");
    });

    it("adds paths to the top .gitignore: makes it, keeps its last line whole, never writes a line twice", async () => {

        const file = path.join(root, ".gitignore");

        await runAction(repo, { kind: "ignore", paths: ["b.txt", "logs/x.log", "b.txt"] }, deps);
        expect(fs.readFileSync(file, "utf8")).toBe("b.txt\nlogs/x.log\n");

        fs.writeFileSync(file, "dist");
        await runAction(repo, { kind: "ignore", paths: ["dist", "b.txt"] }, deps);
        expect(fs.readFileSync(file, "utf8")).toBe("dist\nb.txt\n");

        await runAction(repo, { kind: "ignore", paths: ["b.txt"] }, deps);
        expect(fs.readFileSync(file, "utf8")).toBe("dist\nb.txt\n");

        // The file's own line ends are kept; a name starting with # stays a name, not a comment.
        fs.writeFileSync(file, "dist\r\n");
        await runAction(repo, { kind: "ignore", paths: ["#notes.md"] }, deps);
        expect(fs.readFileSync(file, "utf8")).toBe("dist\r\n\\#notes.md\r\n");

        write("#notes.md", "notes\n");
        expect((await repoStatus(repo)).ignored).toContain("#notes.md");

        await expect(runAction(repo, { kind: "ignore", paths: ["../outside.txt"] }, deps)).rejects.toThrow(GitError);
    });

    it("pushes after a commit, publishing a new branch, and pulls then pushes after a commit with sync", async () => {

        const bare = addOrigin();
        const onRemote = (branch: string): string => sh(bare, "rev-parse", `refs/heads/${branch}`).trim();

        await runAction(repo, { kind: "createBranch", name: "feature" }, deps);
        write("f.txt", "f\n");
        await runAction(repo, { kind: "commit", message: "on feature", all: true, then: "push" }, deps);

        expect(onRemote("feature")).toBe(sh(root, "rev-parse", "HEAD").trim());
        expect(sh(root, "rev-parse", "--abbrev-ref", "feature@{u}").trim()).toBe("origin/feature");

        await runAction(repo, { kind: "switch", branch: "main" }, deps);
        pushElsewhere(bare, "theirs");
        write("a.txt", "ours\n");
        await runAction(repo, { kind: "commit", message: "ours", all: true, then: "sync" }, deps);

        expect(onRemote("main")).toBe(sh(root, "rev-parse", "HEAD").trim());
        expect(sh(root, "log", "--format=%s").split(/\r?\n/)).toEqual(expect.arrayContaining(["ours", "theirs"]));
    });

    it("tells which files clash when a pull stops on a conflict", async () => {

        const bare = addOrigin();

        // Both sides add the same file with other text.
        write("theirs.txt", "ours\n");
        commit("ours");
        pushElsewhere(bare, "theirs");

        await expect(runAction(repo, { kind: "pull" }, deps)).rejects.toThrow(/CONFLICT.*theirs\.txt/);
    });

    it("says the commit is made when the push after it fails, and refuses any other step after a commit", async () => {

        write("a.txt", "two\n");

        await expect(runAction(repo, { kind: "commit", message: "second", all: true, then: "push" }, deps))
            .rejects.toThrow(/The commit is made, but the push after it failed/);
        expect(sh(root, "log", "-1", "--format=%s").trim()).toBe("second");

        write("a.txt", "three\n");

        await expect(runAction(repo, { kind: "commit", message: "third", all: true, then: "reset" as never }, deps)).rejects.toThrow(GitError);
        expect(sh(root, "log", "-1", "--format=%s").trim()).toBe("second");
    });

    it("puts a tag on a commit that is not the one checked out, and starts a branch from a commit id", async () => {

        const first = sh(root, "rev-parse", "HEAD").trim();

        write("a.txt", "two\n");
        commit("second");

        await runAction(repo, { kind: "createTag", name: "v0", at: first }, deps);
        await runAction(repo, { kind: "createTag", name: "v0-notes", message: "the old one", at: first.slice(0, 10) }, deps);

        expect(sh(root, "rev-parse", "v0^{commit}").trim()).toBe(first);
        expect(sh(root, "rev-parse", "v0-notes^{commit}").trim()).toBe(first);
        expect(sh(root, "cat-file", "-t", "v0-notes").trim()).toBe("tag");

        await expect(runAction(repo, { kind: "createTag", name: "bad", at: "HEAD~1" }, deps)).rejects.toThrow("Not a commit id.");

        await runAction(repo, { kind: "createBranch", name: "from-first", from: first }, deps);

        const status = await repoStatus(repo);

        expect(status.branch).toBe("from-first");
        expect(status.commit).toBe(first);
    });

    describe("part of a file: stage, unstage and revert a block or some lines", () => {

        // Two blocks: line 2 and line 8 changed.
        const committed = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
        const onDisk = "1\nTWO\n3\n4\n5\n6\n7\nEIGHT\n9\n";

        /** The fingerprint of the diff the page would draw now. */
        const drawn = async (side: "changes" | "staged", file = "a.txt"): Promise<string> => {

            const diff = await fileDiff(repo, { side, path: file });

            return diffStamp(diff.before, diff.after);
        };

        const staged = (file = "a.txt"): string => sh(root, "show", `:${file}`);
        const disk = (file = "a.txt"): string => fs.readFileSync(path.join(root, file), "utf8");

        beforeEach(() => {

            write("a.txt", committed);
            commit("nine lines");
            write("a.txt", onDisk);
        });

        it("stages one block of two and leaves the other unstaged", async () => {

            await runAction(repo, { kind: "stagePart", path: "a.txt", picked: { removed: [2], added: [2] }, stamp: await drawn("changes") }, deps);

            expect(staged()).toBe("1\nTWO\n3\n4\n5\n6\n7\n8\n9\n");
            expect(disk()).toBe(onDisk);
            expect(await fileDiff(repo, { side: "changes", path: "a.txt" })).toEqual({ before: staged(), after: onDisk });
        });

        it("stages only the picked lines of a block", async () => {

            write("a.txt", "1\nTWO\nTHREE\n4\n5\n6\n7\n8\n9\n");

            // Line 3's change only: old line 3 goes, new line 3 comes in.
            await runAction(repo, { kind: "stagePart", path: "a.txt", picked: { removed: [3], added: [3] }, stamp: await drawn("changes") }, deps);

            expect(staged()).toBe("1\n2\nTHREE\n4\n5\n6\n7\n8\n9\n");
        });

        it("unstages one block of a staged file", async () => {

            sh(root, "add", "a.txt");

            await runAction(repo, { kind: "unstagePart", path: "a.txt", picked: { removed: [8], added: [8] }, stamp: await drawn("staged") }, deps);

            expect(staged()).toBe("1\nTWO\n3\n4\n5\n6\n7\n8\n9\n");
            expect(disk()).toBe(onDisk);
        });

        it("reverts one block on disk and leaves the staged copy alone", async () => {

            await runAction(repo, { kind: "revertPart", path: "a.txt", picked: { removed: [8], added: [8] }, stamp: await drawn("changes") }, deps);

            expect(disk()).toBe("1\nTWO\n3\n4\n5\n6\n7\n8\n9\n");
            expect(staged()).toBe(committed);
        });

        it("refuses when the file changed after the diff was drawn, and changes nothing", async () => {

            const stamp = await drawn("changes");

            write("a.txt", `${onDisk}10\n`);

            await expect(runAction(repo, { kind: "stagePart", path: "a.txt", picked: { removed: [2], added: [2] }, stamp }, deps))
                .rejects.toThrow("The file changed after the diff was drawn. Look at it again.");
            expect(staged()).toBe(committed);
        });

        it("refuses picked lines that are not lines of the diff, and values that are not what the page should send", async () => {

            const stamp = await drawn("changes");
            const part = (extra: Record<string, unknown>) => ({ kind: "stagePart", path: "a.txt", picked: { removed: [2], added: [2] }, stamp, ...extra }) as GitAction;

            await expect(runAction(repo, part({ picked: { removed: [1], added: [] } }), deps)).rejects.toThrow("The picked lines are not in this diff.");

            for (const bad of [
                { picked: { removed: [], added: [] } },
                { picked: { removed: [0], added: [] } },
                { picked: { removed: ["2"], added: [] } },
                { picked: undefined },
                { ignoreSpace: "yes" },
                { stamp: "x".repeat(41) },
                { stamp: 5 },
                { path: "../outside.txt" }
            ])
                await expect(runAction(repo, part(bad), deps)).rejects.toThrow(GitError);

            expect(staged()).toBe(committed);
        });

        it("stages part of a new file, then unstages it: with nothing left, the file leaves the staged list", async () => {

            write("n.txt", "x\ny\n");

            await runAction(repo, { kind: "stagePart", path: "n.txt", picked: { removed: [], added: [1] }, stamp: await drawn("changes", "n.txt") }, deps);

            expect(staged("n.txt")).toBe("x\n");
            expect((await repoStatus(repo)).files).toEqual(expect.arrayContaining([{ path: "n.txt", index: "A", work: "M" }]));

            await runAction(repo, { kind: "unstagePart", path: "n.txt", picked: { removed: [], added: [1] }, stamp: await drawn("staged", "n.txt") }, deps);

            expect((await repoStatus(repo)).files).toEqual(expect.arrayContaining([{ path: "n.txt", index: "?", work: "?" }]));
            expect(disk("n.txt")).toBe("x\ny\n");
        });
    });

    describe("conflicts of one file", () => {

        /** A merge that stops with two conflicts in a.txt. The file's text. */
        const conflicted = async (): Promise<string> => {

            write("a.txt", "a\nb\nc\nd\ne\nf\ng\n");
            commit("seven lines");

            sh(root, "switch", "-q", "-c", "other");
            write("a.txt", "A-other\nb\nc\nd\ne\nf\nG-other\n");
            commit("on other");

            sh(root, "switch", "-q", "main");
            write("a.txt", "A-main\nb\nc\nd\ne\nf\nG-main\n");
            commit("on main");

            await expect(runAction(repo, { kind: "merge", branch: "other" }, deps)).rejects.toThrow(GitError);

            return fs.readFileSync(path.join(root, "a.txt"), "utf8");
        };

        it("settles the picked conflicts and keeps the marks of the others, without staging", async () => {

            const text = await conflicted();

            expect(parseConflicts(text)?.count).toBe(2);

            await runAction(repo, { kind: "resolveConflicts", path: "a.txt", picks: ["current", null], stamp: diffStamp(undefined, text) }, deps);

            const left = fs.readFileSync(path.join(root, "a.txt"), "utf8");

            expect(left.startsWith("A-main\nb\n")).toBe(true);
            expect(parseConflicts(left)?.count).toBe(1);
            expect((await repoStatus(repo)).files).toEqual([{ path: "a.txt", index: "U", work: "U", conflict: true }]);
        });

        it("Complete merge: every conflict needs a pick, then the file is settled and staged", async () => {

            const text = await conflicted();
            const stamp = diffStamp(undefined, text);

            await expect(runAction(repo, { kind: "resolveConflicts", path: "a.txt", picks: ["both", null], stage: true, stamp }, deps))
                .rejects.toThrow("Pick a side for every conflict first.");
            await expect(runAction(repo, { kind: "resolveConflicts", path: "a.txt", picks: ["both"], stage: true, stamp }, deps))
                .rejects.toThrow("send one pick for each");
            await expect(runAction(repo, { kind: "resolveConflicts", path: "a.txt", picks: ["both", "incoming"], stage: true, stamp: diffStamp(undefined, "old") }, deps))
                .rejects.toThrow("The file changed after the diff was drawn.");
            await expect(runAction(repo, { kind: "resolveConflicts", path: "a.txt", picks: ["left" as never, "incoming"], stage: true, stamp }, deps))
                .rejects.toThrow(GitError);

            expect(fs.readFileSync(path.join(root, "a.txt"), "utf8")).toBe(text);

            await runAction(repo, { kind: "resolveConflicts", path: "a.txt", picks: ["both", "incoming"], stage: true, stamp }, deps);

            expect(fs.readFileSync(path.join(root, "a.txt"), "utf8")).toBe("A-main\nA-other\nb\nc\nd\ne\nf\nG-other\n");
            expect((await repoStatus(repo)).files).toEqual([{ path: "a.txt", index: "M", work: "." }]);
        });

        it("refuses a file with no conflict marks", async () => {

            await expect(runAction(repo, { kind: "resolveConflicts", path: "a.txt", picks: [], stamp: diffStamp(undefined, "one\n") }, deps))
                .rejects.toThrow("This file has no conflict marks.");
        });
    });

    describe("who changed each line", () => {

        it("names the commit of each committed line, and none for a line not committed yet", async () => {

            const first = sh(root, "rev-parse", "HEAD").trim();

            write("a.txt", "one\ntwo\n");

            const answer = await blame(repo, "a.txt");

            expect(answer.lines).toEqual([first, ""]);
            expect(Object.keys(answer.commits)).toEqual([first]);
            expect(answer.commits[first]).toMatchObject({ hash: first, short: first.slice(0, 7), author: "Test", subject: "first" });
            expect(answer.commits[first].at).toBeGreaterThan(Date.now() - 24 * 60 * 60_000);
        });

        it("gives an untracked file no commit on any line, and refuses a binary file or one outside the repository", async () => {

            write("u.txt", "x\ny\n");

            expect(await blame(repo, "u.txt")).toEqual({ lines: ["", ""], commits: {} });

            fs.writeFileSync(path.join(root, "bin.dat"), Buffer.from([0, 1, 2, 0]));

            await expect(blame(repo, "bin.dat")).rejects.toThrow("Not a text file.");
            await expect(blame(repo, "../outside.txt")).rejects.toThrow(GitError);
        });
    });
});
