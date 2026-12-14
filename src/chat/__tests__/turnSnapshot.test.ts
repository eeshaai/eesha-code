import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { changedBetween, contentAt, parseNameStatus, parseNumstat, repoRoot, snapshot, SNAPSHOT_INDEX, withLineCounts } from "../turnSnapshot";

describe("parseNameStatus", () => {

    it("reads added, modified and deleted rows, paths as written", () => {

        expect(parseNameStatus("A\0new file.ts\0M\0src/a\tb.ts\0D\0old.ts\0")).toEqual([
            { path: "new file.ts", status: "added" },
            { path: "src/a\tb.ts", status: "modified" },
            { path: "old.ts", status: "deleted" }
        ]);
    });

    it("reads nothing as nothing", () => {

        expect(parseNameStatus("")).toEqual([]);
    });
});

describe("parseNumstat", () => {

    it("reads each file's lines added and removed, paths as written, binary files left out", () => {

        const counts = parseNumstat("3\t0\tnew file.ts\x002\t5\tsrc/a\tb.ts\x00-\t-\tlogo.png\x00");

        expect([...counts]).toEqual([
            ["new file.ts", { added: 3, removed: 0 }],
            ["src/a\tb.ts", { added: 2, removed: 5 }]
        ]);
    });

    it("reads nothing as nothing", () => {

        expect(parseNumstat("").size).toBe(0);
    });
});

/** A real repository in a temp folder - the point is what git itself does. */
describe("snapshots of a real repository", () => {

    let root: string;

    const run = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

    beforeEach(() => {

        root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-snap-")));

        run("init", "-q");
        run("config", "user.email", "test@example.com");
        run("config", "user.name", "Test");
        run("config", "core.autocrlf", "false");

        fs.writeFileSync(path.join(root, "kept.txt"), "kept\n");
        fs.writeFileSync(path.join(root, "edited.txt"), "one\n");
        fs.writeFileSync(path.join(root, "removed.txt"), "gone soon\n");
        fs.writeFileSync(path.join(root, ".gitignore"), "ignored.txt\n");

        run("add", "-A");
        run("commit", "-q", "-m", "start");

        // Work the person had not committed, before the turn.
        fs.writeFileSync(path.join(root, "edited.txt"), "one, edited by hand\n");
        fs.writeFileSync(path.join(root, "scratch.txt"), "untracked\n");
    });

    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it("finds the repository's top folder, and nothing outside one", async () => {

        expect(await repoRoot(root)).toBe(path.resolve(root));
        expect(await repoRoot(os.tmpdir())).toBeUndefined();
    });

    it("lists what the turn changed, and keeps what was there before it", async () => {

        const statusBefore = run("status", "--porcelain");

        const before = await snapshot(root);

        // The turn.
        fs.writeFileSync(path.join(root, "edited.txt"), "two\n");
        fs.writeFileSync(path.join(root, "added.txt"), "new\n");
        fs.rmSync(path.join(root, "removed.txt"));
        fs.writeFileSync(path.join(root, "ignored.txt"), "not seen\n");

        const after = await snapshot(root);

        expect(await changedBetween(root, before, after)).toEqual([
            { path: "added.txt", status: "added" },
            { path: "edited.txt", status: "modified" },
            { path: "removed.txt", status: "deleted" }
        ]);

        // With the lines each file gained and lost.
        expect(await withLineCounts(root, before, after, await changedBetween(root, before, after))).toEqual([
            { path: "added.txt", status: "added", added: 1, removed: 0 },
            { path: "edited.txt", status: "modified", added: 1, removed: 1 },
            { path: "removed.txt", status: "deleted", added: 0, removed: 1 }
        ]);

        // A bad snapshot id gives the files back as they were.
        const files = await changedBetween(root, before, after);

        expect(await withLineCounts(root, before, "0".repeat(40), files)).toBe(files);

        // Before the turn is the person's uncommitted work, not the commit.
        expect((await contentAt(root, before, "edited.txt"))?.toString()).toBe("one, edited by hand\n");
        expect((await contentAt(root, before, "scratch.txt"))?.toString()).toBe("untracked\n");
        expect(await contentAt(root, before, "added.txt")).toBeUndefined();

        // The real index was never touched: git status reads the same
        // files the same way, the turn's changes aside.
        const statusAfter = run("status", "--porcelain");

        expect(statusAfter).toContain(" M edited.txt");
        expect(statusAfter).toContain(" D removed.txt");
        expect(statusAfter).toContain("?? added.txt");
        expect(statusBefore).toContain("?? scratch.txt");
        expect(statusAfter).toContain("?? scratch.txt");
    });

    it("lists nothing for a turn that changed nothing", async () => {

        const before = await snapshot(root);
        const after = await snapshot(root);

        expect(after).toBe(before);
        expect(await changedBetween(root, before, after)).toEqual([]);
    });

    it("keeps its own file list in the git folder for the next snapshot, and still sees every change", async () => {

        const realIndex = fs.readFileSync(path.join(root, ".git", "index"));

        const first = await snapshot(root);

        // Kept for next time, and no copy left beside it.
        expect(fs.readdirSync(path.join(root, ".git")).filter(name => name.startsWith(SNAPSHOT_INDEX))).toEqual([SNAPSHOT_INDEX]);

        // An untracked file the last snapshot saw, changed and then gone;
        // a tracked one deleted; a new one.
        fs.writeFileSync(path.join(root, "scratch.txt"), "untracked, changed\n");

        const second = await snapshot(root);

        fs.rmSync(path.join(root, "scratch.txt"));
        fs.rmSync(path.join(root, "kept.txt"));
        fs.writeFileSync(path.join(root, "new.txt"), "new\n");

        const third = await snapshot(root);

        expect(await changedBetween(root, first, second)).toEqual([{ path: "scratch.txt", status: "modified" }]);
        expect(await changedBetween(root, second, third)).toEqual([
            { path: "kept.txt", status: "deleted" },
            { path: "new.txt", status: "added" },
            { path: "scratch.txt", status: "deleted" }
        ]);

        // The real index is the same file it was.
        expect(fs.readFileSync(path.join(root, ".git", "index")).equals(realIndex)).toBe(true);
    });
});
