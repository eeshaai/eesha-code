// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { discardQuestion, type DiscardRow, fullPath, recentBranches } from "../../web/gitView";

/*
 * The question Discard asks in the Git panel, and the branches the
 * footer's branch popup offers. What the panel shows for a repository's
 * files and branch is tested in src/view/git/gitStatusView.test.ts.
 */

describe("discardQuestion", () => {

    const rows: DiscardRow[] = [
        { file: { path: "a.ts" }, letter: "M" },
        { file: { path: "new.ts" }, letter: "U" }
    ];

    it("names one file and says what happens to it", () => {

        expect(discardQuestion([rows[0]])).toBe("Discard the changes to a.ts? The file goes back to the staged copy, or the last commit - the edits on disk are lost.");
        expect(discardQuestion([rows[1]])).toBe("Discard the changes to new.ts? This new file is moved to ~/.eesha/trash.");
    });

    it("counts many files, saying which are lost and which go to the trash", () => {

        expect(discardQuestion(rows)).toBe("Discard the changes to 2 files? 1 file goes back to the staged copy, or the last commit - the edits on disk are lost. 1 new file is moved to ~/.eesha/trash.");
    });
});

describe("the branches the footer offers to switch to", () => {

    it("lists your other local branches, the newest commit first, no more than asked", () => {

        const branches = [
            { name: "main", remote: false, current: true as const, at: 500 },
            { name: "old", remote: false, at: 100 },
            { name: "origin/new", remote: true, at: 900 },
            { name: "fix", remote: false, at: 400 },
            { name: "no-date", remote: false },
            { name: "feature", remote: false, at: 300 }
        ];

        expect(recentBranches(branches, 3).map(one => one.name)).toEqual(["fix", "feature", "old"]);
        expect(recentBranches(branches, 10).map(one => one.name)).toEqual(["fix", "feature", "old", "no-date"]);
        expect(recentBranches([{ name: "main", remote: false, current: true as const }], 3)).toEqual([]);
    });
});

describe("a changed file's full path", () => {

    /** A Windows path, written here with forward slashes to keep it easy to read. */
    const win = (path: string): string => path.split("/").join("\\");

    it("writes the path with the repository folder's own slashes, so the Files view and the file tabs get the same path", () => {

        expect(fullPath(win("C:/work/app"), "src/lib/a.ts")).toBe(win("C:/work/app/src/lib/a.ts"));
        expect(fullPath("/home/me/app", "src/a.ts")).toBe("/home/me/app/src/a.ts");
    });

    it("does not double the slash when the folder ends in one", () => {

        expect(fullPath(win("C:/work/app/"), "a.ts")).toBe(win("C:/work/app/a.ts"));
        expect(fullPath("/home/me/app/", "a.ts")).toBe("/home/me/app/a.ts");
    });
});
