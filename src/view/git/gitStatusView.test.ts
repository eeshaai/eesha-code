import { describe, expect, it } from "vitest";

import {
    branchLabel, commitRefs, groupsOf, laneColorOf, letterText, operationText, panelCommitInfo, panelCommits, panelLists, panelRepo, partsByWho, pathTree,
    shortAgo, splitPath, syncLabel, syncTitle, type GitPanelFile, type GitRepoStatus
} from "./gitStatusView";

/*
 * What the Git panel shows for a repository's files and branch.
 */

describe("groupsOf", () => {

    it("puts each file in its list, in path order: a file staged and changed again is in both", () => {

        const files: GitPanelFile[] = [
            { path: "z.ts", index: "M", work: "M" },
            { path: "new.ts", index: "?", work: "?" },
            { path: "both.ts", index: "U", work: "U", conflict: true },
            { path: "a.ts", index: ".", work: "D" },
            { path: "moved.ts", from: "old.ts", index: "R", work: "." }
        ];

        const groups = groupsOf(files);

        expect(groups.conflicts.map(row => [row.file.path, row.letter])).toEqual([["both.ts", "!"]]);
        expect(groups.staged.map(row => [row.file.path, row.letter])).toEqual([
            ["moved.ts", "R"],
            ["z.ts", "M"]
        ]);
        expect(groups.changes.map(row => [row.file.path, row.letter])).toEqual([
            ["a.ts", "D"],
            ["new.ts", "U"],
            ["z.ts", "M"]
        ]);
    });

    it("gives each row its name, folder, letter text and the agent mark", () => {

        const groups = groupsOf([{ path: "src/a.ts", index: ".", work: "M" }], path => path === "src/a.ts");

        expect(groups.changes[0]).toMatchObject({ name: "a.ts", folder: "src", letterTitle: "Changed", byAgent: true });
    });
});

describe("labels", () => {

    it("names the branch, or the short commit with no branch, or no commit yet", () => {

        expect(branchLabel({ branch: "main", commit: "abc" })).toBe("main");
        expect(branchLabel({ commit: "1234567890" })).toBe("12345678 (no branch)");
        expect(branchLabel({})).toBe("No commit yet");
    });

    it("says what Sync will do: pull and push counts, Publish with no upstream, nothing with no branch", () => {

        expect(syncLabel({ branch: "main", upstream: "origin/main", ahead: 2, behind: 1 })).toBe("1↓ 2↑");
        expect(syncLabel({ branch: "main", upstream: "origin/main", ahead: 0, behind: 0 })).toBe("Sync");
        expect(syncLabel({ branch: "main", ahead: 0, behind: 0 })).toBe("Publish");
        expect(syncLabel({ ahead: 0, behind: 0 })).toBe("");
    });

    it("says in words what Sync does", () => {

        expect(syncTitle({ branch: "main", upstream: "origin/main", ahead: 1, behind: 0 })).toBe("Pull, then push (origin/main) - 1 commit to push");
        expect(syncTitle({ branch: "main", ahead: 0, behind: 0 })).toBe("Push this branch and set it to track the remote branch of the same name");
    });

    it("splits a path into the file name and its folder", () => {

        expect(splitPath("src/web/a.ts")).toEqual({ name: "a.ts", folder: "src/web" });
        expect(splitPath("a.ts")).toEqual({ name: "a.ts", folder: "" });
    });

    it("says what a letter and a stopped operation mean", () => {

        expect(letterText("U")).toBe("New file, not tracked by git yet");
        expect(letterText("X")).toBe("X");
        expect(operationText("rebase")).toMatch(/^A rebase stopped part way\. Fix the conflicts/);
    });

    it("says how long ago a commit was", () => {

        const now = 10 * 24 * 60 * 60_000;

        expect(shortAgo(now - 30_000, now)).toBe("just now");
        expect(shortAgo(now - 5 * 60_000, now)).toBe("5 min ago");
        expect(shortAgo(now - 3 * 60 * 60_000, now)).toBe("3 h ago");
        expect(shortAgo(now - 30 * 60 * 60_000, now)).toBe("yesterday");
    });
});

describe("pathTree", () => {

    it("puts folders first, then files, and joins a folder that only holds one folder onto the same row", () => {

        const tree = pathTree(["src/core/git/a.ts", "src/core/git/b.ts", "README.md", "docs/x.md", "docs/sub/y.md"], path => path);

        const show = (nodes: ReturnType<typeof pathTree<string>>): unknown[] =>
            nodes.map(node => node.kind === "file" ? node.name : { [node.name]: show(node.children), items: node.items.length });

        expect(show(tree)).toEqual([{ docs: [{ sub: ["y.md"], items: 1 }, "x.md"], items: 2 }, { "src/core/git": ["a.ts", "b.ts"], items: 2 }, "README.md"]);
        expect(tree[1]).toMatchObject({ kind: "folder", path: "src/core/git" });
    });
});

describe("what the panel is handed", () => {

    it("splits a commit's full ref names into branches, remote branches and tags", () => {

        expect(commitRefs("HEAD -> refs/heads/main, refs/remotes/origin/main, refs/remotes/origin/HEAD, tag: refs/tags/v1")).toEqual([
            { name: "main", kind: "branch" },
            { name: "origin/main", kind: "remote" },
            { name: "v1", kind: "tag" }
        ]);
        expect(commitRefs(undefined)).toEqual([]);

        // No branch checked out: git writes a bare HEAD.
        expect(commitRefs("HEAD, refs/heads/feat/a-b")).toEqual([{ name: "feat/a-b", kind: "branch" }]);
    });

    it("colours a lane by the refs on its commits: this branch, its upstream, the base", () => {

        const commit = (hash: string, refs?: string) => ({ hash, short: hash, author: "Maya", at: 0, subject: hash, parents: [], ...(refs ? { refs } : {}) });
        const colorOf = laneColorOf([
            commit("a", "HEAD -> refs/heads/feat"),
            commit("b", "refs/remotes/origin/feat"),
            commit("c", "refs/remotes/origin/main"),
            commit("d", "refs/heads/other"),
            commit("e")
        ], { branch: "feat", upstream: "origin/feat", base: "main" });

        expect(["a", "b", "c", "d", "e"].map(colorOf)).toEqual(["current", "upstream", "base", undefined, undefined]);
    });

    it("gives Graph's commits their refs, ago text, sync side and graph row", () => {

        const now = 10 * 24 * 60 * 60_000;
        const [first, second] = panelCommits([
            { hash: "b", short: "b1", author: "Maya", at: now - 5 * 60_000, subject: "Second", parents: ["a"], refs: "HEAD -> refs/heads/main", sync: "out" },
            { hash: "a", short: "a1", author: "Maya", at: now - 60 * 60_000, subject: "First", parents: [] }
        ], { branch: "main" }, "b", now);

        expect(first).toMatchObject({ refs: [{ name: "main", kind: "branch" }], ago: "5 min ago", sync: "out", graph: { lane: 0, dot: "head", color: "current" } });
        expect(second.graph).toMatchObject({ lane: 0, dot: "plain", color: "current" });
        expect(second).not.toHaveProperty("sync");
    });

    it("adds up a commit's lines and gives its files a tree", () => {

        const info = panelCommitInfo({
            message: "Subject\n\nBody",
            files: [{ path: "src/a.ts", status: "M", added: 3, removed: 1 }, { path: "logo.png", status: "A" }]
        });

        expect(info).toMatchObject({ message: "Subject\n\nBody", added: 3, removed: 1 });
        expect(info.files?.map(file => file.name)).toEqual(["a.ts", "logo.png"]);
        expect(info.tree?.map(node => node.name)).toEqual(["src", "logo.png"]);
    });

    it("lists branches with the one checked out first, remotes by name, and stashes with their age", () => {

        const now = 10 * 24 * 60 * 60_000;
        const day = 24 * 60 * 60_000;
        const lists = panelLists({
            branches: [
                { name: "old", remote: false, at: now - 5 * day },
                { name: "new", remote: false, at: now - day, ahead: 1 },
                { name: "feat", remote: false, current: true, at: now - 3 * day, ahead: 9 },
                { name: "origin-2/x", remote: true },
                { name: "origin/main", remote: true }
            ],
            tags: ["v2", "v1"],
            stashes: [{ index: 0, text: "WIP", at: now - 2 * 60 * 60_000 }],
            remotes: [{ name: "origin", url: "u" }, { name: "origin-2", url: "u2" }]
        }, { ahead: 2, behind: 1 }, now);

        expect(lists.branches.map(one => [one.name, one.syncLabel])).toEqual([["feat", "1↓ 2↑"], ["new", "1↑"], ["old", ""]]);
        expect(lists.branches[0].current).toBe(true);
        expect(lists.remotes.map(one => [one.name, one.branches.map(branch => branch.name)])).toEqual([["origin", ["origin/main"]], ["origin-2", ["origin-2/x"]]]);
        expect(lists.tags).toEqual(["v1", "v2"]);
        expect(lists.stashes).toEqual([{ index: 0, text: "WIP", ago: "2 h ago" }]);
    });

    it("gives a repository its lists, trees, labels and operation text", () => {

        const repo = panelRepo({
            root: "C:/code/app", name: "app", branch: "main", commit: "abc", upstream: "origin/main", ahead: 0, behind: 0, stashes: 0, operation: "merge",
            files: [{ path: "src/a.ts", index: "M", work: "." }]
        }, () => false);

        expect(repo).toMatchObject({ fileCount: 1, branchLabel: "main", syncLabel: "" });
        expect(repo.groups.staged).toHaveLength(1);
        expect(repo.trees.staged[0]).toMatchObject({ kind: "folder", name: "src" });
        expect(repo.operationText).toMatch(/^A merge stopped part way/);
    });
});

describe("split by who changed the files", () => {

    const status = (files: GitPanelFile[]): GitRepoStatus => ({
        root: "C:/code/app", name: "app", branch: "main", commit: "abc", ahead: 0, behind: 0, stashes: 0, files
    });

    /** What the panel shows of each part: its key and its files' paths. */
    const show = (parts: ReturnType<typeof partsByWho> | undefined) => parts?.map(part => [part.key, part.rows.map(row => row.file.path)]);

    it("puts the AI's files first, then every other file, each part with its own heading and tree", () => {

        const rows = groupsOf([
            { path: "src/a.ts", index: ".", work: "M" },
            { path: "src/core/b.ts", index: ".", work: "M" },
            { path: "README.md", index: "?", work: "?" }
        ], path => path === "src/core/b.ts").changes;

        const parts = partsByWho(rows);

        expect(show(parts)).toEqual([["ai", ["src/core/b.ts"]], ["you", ["README.md", "src/a.ts"]]]);
        expect(parts[0]).toMatchObject({ title: "Changed by the AI", icon: "sparkle", ai: true, filled: true });
        expect(parts[1]).toMatchObject({ title: "Changed by you" });
        expect(parts[1].icon).toBeUndefined();

        // Each part's tree holds only its own files: the AI's "src/core" folder is one row.
        expect(parts[0].tree).toMatchObject([{ kind: "folder", name: "src/core", items: [rows.find(row => row.file.path === "src/core/b.ts")] }]);
        expect(parts[1].tree.map(node => node.name)).toEqual(["src", "README.md"]);
    });

    it("leaves out a part with no files", () => {

        const rows = groupsOf([{ path: "a.ts", index: ".", work: "M" }], () => true).changes;

        expect(show(partsByWho(rows))).toEqual([["ai", ["a.ts"]]]);
        expect(partsByWho([])).toEqual([]);
    });

    it("splits every list of a repository - conflicts, staged, changes - when the agent changed any file", () => {

        const repo = panelRepo(status([
            { path: "both.ts", index: "U", work: "U", conflict: true },
            { path: "ai.ts", index: "M", work: "M" },
            { path: "mine.ts", index: ".", work: "M" }
        ]), path => path === "ai.ts");

        expect(show(repo.parts?.conflicts)).toEqual([["you", ["both.ts"]]]);
        expect(show(repo.parts?.staged)).toEqual([["ai", ["ai.ts"]]]);
        expect(show(repo.parts?.changes)).toEqual([["ai", ["ai.ts"]], ["you", ["mine.ts"]]]);

        // The lists themselves keep every file, so their counts and buttons stay the same.
        expect(repo.groups.changes.map(row => row.file.path)).toEqual(["ai.ts", "mine.ts"]);
    });

    it("does not split anything when the agent changed no file", () => {

        const repo = panelRepo(status([{ path: "mine.ts", index: ".", work: "M" }]), () => false);

        expect(repo.parts).toBeUndefined();
        expect("parts" in repo).toBe(false);
    });
});
