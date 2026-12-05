import { describe, expect, it } from "vitest";

import type { GitBlame, GitStatus } from "../../server/protocol";
import { parseConflicts } from "../../view/diff/conflicts";
import { diffLines } from "../../view/diff/lineDiff";
import {
    blameWhen, blameWords, changeAtLine, changeCountText, changesFiles, changesHeadText, commitFacts, commitFiles, conflictLines, conflictsLeftText, fileChanges,
    listedName, mergeNotes, mergeParts, peekLine, peekNote, peekSections, repoOf, spaceOnlyText, stepChange, tabNames
} from "../diffTabs";

/*
 * What the diff tabs work out before the library draws them: the "1 of 3"
 * words, which change a mark belongs to, the small diff under a line, the
 * merge editor's pieces, who changed a line, and the All changes tab's
 * files and names.
 */

describe("the change arrows", () => {

    it("say how many changes, then which one is picked", () => {

        expect(changeCountText(undefined, 0)).toBe("");
        expect(changeCountText(undefined, 1)).toBe("1 change");
        expect(changeCountText(undefined, 3)).toBe("3 changes");
        expect(changeCountText(1, 3)).toBe("2 of 3");

        // A pick past the end (the diff has fewer changes now) counts as none.
        expect(changeCountText(5, 3)).toBe("3 changes");
    });

    it("go to the first or the last change first, then go round at the ends", () => {

        expect(stepChange(undefined, 3, 1)).toBe(0);
        expect(stepChange(undefined, 3, -1)).toBe(2);
        expect(stepChange(1, 3, 1)).toBe(2);
        expect(stepChange(2, 3, 1)).toBe(0);
        expect(stepChange(0, 3, -1)).toBe(2);
        expect(stepChange(undefined, 0, 1)).toBeUndefined();
    });

    it("say how many space-only lines are hidden", () => {

        expect(spaceOnlyText(1)).toBe("1 space-only line hidden");
        expect(spaceOnlyText(4)).toBe("4 space-only lines hidden");
    });
});

describe("a file tab's changes", () => {

    // Line 2 changed, line 4 deleted, line 5 added at the end.
    const lines = diffLines("a\nb\nc\nd\ne\n", "a\nB\nc\ne\nf\n");
    const changes = fileChanges(lines);

    it("are the runs of removed and added lines, each with the kept line above it", () => {

        expect(changes.map(({ index, removed, added, above }) => ({ index, removed, added, above }))).toEqual([
            { index: 0, removed: [2], added: [2], above: 1 },
            { index: 1, removed: [4], added: [], above: 3 },
            { index: 2, removed: [], added: [5], above: 4 }
        ]);
    });

    it("are found from a mark: the change that holds the line, or the lines deleted right after it", () => {

        expect(changeAtLine(changes, 2)).toBe(0);
        expect(changeAtLine(changes, 3)).toBe(1);
        expect(changeAtLine(changes, 5)).toBe(2);
        expect(changeAtLine(changes, 1)).toBeUndefined();
    });

    it("open under their first new line, or under the line above lines only deleted", () => {

        expect(peekLine(changes[0])).toBe(2);
        expect(peekLine(changes[1])).toBe(3);
        expect(peekNote(changes[0])).toBe("line 2");
        expect(peekNote(changes[1])).toBe("1 line deleted after line 3");
    });

    it("say which lines they are", () => {

        const added = fileChanges(diffLines("a\n", "a\nb\nc\n"));

        expect(peekNote(added[0])).toBe("lines 2–3");

        const top = fileChanges(diffLines("x\ny\na\n", "a\n"));

        expect(peekLine(top[0])).toBe(0);
        expect(peekNote(top[0])).toBe("2 lines deleted before line 1");
        expect(changeAtLine(top, 0)).toBe(0);
    });

    it("show in the small diff with the kept lines around them", () => {

        const sections = peekSections(lines, changes[1], 1);

        expect(sections).toHaveLength(1);
        expect(sections[0].kind).toBe("lines");
        expect(sections[0].lines.map(line => [line.kind, line.text])).toEqual([["same", "c"], ["removed", "d"], ["same", "e"]]);
    });
});

describe("the merge editor", () => {

    const file = parseConflicts("top\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> feature\nend\n")!;

    it("gets the plain lines and each conflict's two sides", () => {

        expect(mergeParts(file)).toEqual([
            { kind: "text", lines: ["top"] },
            { kind: "conflict", index: 0, current: ["mine"], incoming: ["theirs"] },
            { kind: "text", lines: ["end"] }
        ]);
    });

    it("names the branches the marks name, yours being the current one", () => {

        expect(mergeNotes(file)).toEqual({ incoming: "feature", current: "HEAD · yours" });

        const bare = parseConflicts("<<<<<<<\nmine\n=======\ntheirs\n>>>>>>>\n")!;

        expect(mergeNotes(bare)).toEqual({ current: "yours" });
    });

    it("finds the line of each conflict's start mark, counting a base part's lines too", () => {

        expect(conflictLines(file)).toEqual([2]);

        const two = parseConflicts("<<<<<<< a\nx\n=======\ny\n>>>>>>> b\nmid\n<<<<<<< a\np\n||||||| base\nq\n=======\nr\n>>>>>>> b\n")!;

        expect(conflictLines(two)).toEqual([1, 7]);
    });

    it("says how many conflicts have no pick yet", () => {

        expect(conflictsLeftText(1, 2)).toBe("1 conflict left of 2");
        expect(conflictsLeftText(0, 2)).toBe("0 conflicts left of 2");
    });
});

describe("blame", () => {

    const now = Date.UTC(2026, 11, 5, 12, 0);
    const blame: GitBlame = {
        lines: ["h1", "", "", "h2"],
        commits: { h1: { hash: "h1", short: "h1", author: "Asha", at: now - 2 * 60 * 60_000, subject: "Fix the login" } }
    };

    it("says who committed a line, how long ago and the commit's first line", () => {

        const words = blameWords(blame, 1, undefined, now);

        expect(words?.text).toBe("Asha, 2 h ago · Fix the login");
        expect(words?.commit?.hash).toBe("h1");
    });

    it("says a line not committed yet is the agent's when its AI diff added it, else yours", () => {

        expect(blameWords(blame, 2, new Set([2]), now)).toEqual({ text: "✦ The agent, this session · not committed", tone: "ai" });
        expect(blameWords(blame, 3, new Set([2]), now)).toEqual({ text: "You · not committed" });
        expect(blameWords(blame, 3, undefined, now)).toEqual({ text: "You · not committed" });
    });

    it("says nothing past the lines git knows, or for a commit it did not name", () => {

        expect(blameWords(blame, 4, undefined, now)).toBeUndefined();
        expect(blameWords(blame, 5, undefined, now)).toBeUndefined();
    });

    it("gives the commit's date and time in this computer's time", () => {

        expect(blameWhen(new Date(2026, 10, 14, 18, 42).getTime())).toBe("14 Nov 2026, 18:42");
        expect(blameWhen(new Date(2026, 0, 3, 7, 5).getTime())).toBe("3 Jan 2026, 07:05");
    });

    it("gives a commit card the rest of the message and the line counts", () => {

        const files = [{ path: "a.ts", status: "M", added: 3, removed: 1 }, { path: "b.png", status: "A" }];

        expect(commitFacts({ message: "Subject\n\nBody line\r\nmore\n", files })).toEqual({ body: "Body line\nmore", files: 2, added: 3, removed: 1 });
        expect(commitFacts({ message: "Subject only", files: [] })).toEqual({ files: 0, added: 0, removed: 0 });
    });
});

describe("the repository that holds a file", () => {

    const repos = [{ root: "D:\\Work\\app" }, { root: "D:\\Work\\app\\lib" }];

    it("is the deepest one, with the file's path in it", () => {

        expect(repoOf(repos, "D:\\Work\\app\\lib\\src\\a.ts")).toEqual({ root: "D:\\Work\\app\\lib", path: "src/a.ts" });
        expect(repoOf(repos, "d:/work/app/README.md")).toEqual({ root: "D:\\Work\\app", path: "README.md" });
    });

    it("is none for a file outside them, even with a name that starts the same", () => {

        expect(repoOf(repos, "D:\\Work\\apple\\x.ts")).toBeUndefined();
        expect(repoOf([], "D:\\Work\\app\\x.ts")).toBeUndefined();
    });
});

describe("the All changes tab", () => {

    const status: GitStatus = {
        root: "D:\\Work\\app",
        name: "app",
        ahead: 0,
        behind: 0,
        stashes: 0,
        files: [
            { path: "x.ts", index: "U", work: "U", conflict: true },
            { path: "new.ts", index: "?", work: "?" },
            { path: "c.ts", from: "old.ts", index: "R", work: "." },
            { path: "b.ts", index: "M", work: "M" },
            { path: "a.ts", index: ".", work: "M" }
        ]
    };

    it("lists the files changed on disk and the new ones as Changes, in path order", () => {

        expect(changesFiles(status, "changes")).toEqual([
            { path: "a.ts", letter: "M" },
            { path: "b.ts", letter: "M" },
            { path: "new.ts", letter: "U" }
        ]);
    });

    it("lists the staged files as Staged Changes, a renamed one with its old path", () => {

        expect(changesFiles(status, "staged")).toEqual([
            { path: "b.ts", letter: "M" },
            { path: "c.ts", from: "old.ts", letter: "R" }
        ]);
    });

    it("lists nothing without a repository", () => {

        expect(changesFiles(undefined, "changes")).toEqual([]);
    });

    it("lists a commit's files in path order, with their line counts", () => {

        expect(commitFiles([
            { path: "z.ts", status: "M", added: 1, removed: 2 },
            { path: "a.png", status: "A" },
            { path: "b.ts", from: "old/b.ts", status: "R", added: 0, removed: 0 }
        ])).toEqual([
            { path: "a.png", letter: "A" },
            { path: "b.ts", from: "old/b.ts", letter: "R", added: 0, removed: 0 },
            { path: "z.ts", letter: "M", added: 1, removed: 2 }
        ]);
    });

    it("names a file and its folder", () => {

        expect(listedName({ path: "src/web/a.ts", letter: "M" })).toEqual({ name: "a.ts", folder: "src/web" });
        expect(listedName({ path: "a.ts", letter: "M" })).toEqual({ name: "a.ts" });
    });

    it("starts its head with the list, or the commit and its first line", () => {

        expect(changesHeadText("changes")).toBe("Changes");
        expect(changesHeadText("staged")).toBe("Staged Changes");
        expect(changesHeadText("commit", "7c03b51abcdef", "Close the session")).toBe("Commit 7c03b51 Close the session");
    });
});

describe("tab names", () => {

    it("name a file tab by the file", () => {

        expect(tabNames({ kind: "file", path: "D:\\Work\\app\\src\\App.tsx" })).toEqual({ title: "App.tsx", tip: "D:\\Work\\app\\src\\App.tsx" });
    });

    it("name an All changes tab by its list or commit, with the repository in the tip", () => {

        expect(tabNames({ kind: "changes", root: "D:\\Work\\app", list: "changes" })).toEqual({ title: "Changes", tip: "Changes in app" });
        expect(tabNames({ kind: "changes", root: "D:\\Work\\app", list: "staged" })).toEqual({ title: "Staged Changes", tip: "Staged Changes in app" });
        expect(tabNames({ kind: "changes", root: "D:\\Work\\app", list: "commit", commit: "7c03b51abcdef" })).toEqual({ title: "Commit 7c03b51", tip: "Commit 7c03b51 in app" });
    });

    it("name a merge editor tab by the file", () => {

        expect(tabNames({ kind: "merge", root: "D:\\Work\\app", path: "src/a.ts" })).toEqual({ title: "a.ts (Merging)", tip: "app: src/a.ts - the merge editor" });
    });
});
