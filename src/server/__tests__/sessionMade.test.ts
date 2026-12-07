// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { madeBy } from "../connectors/made";
import { readMade, recordMade, removeMade } from "../sessionMade";

/*
 * The session's list of what its connector writes made: which writes
 * add to it, which mark an entry changed, and which leave it alone.
 */

describe("what a connector write made", () => {

    it("a new pull request: its title from the input, its link from the result", () => {

        expect(madeBy("gh_create_pull_request", { title: "Fix login" }, { created: true, number: 12, link: "https://github.com/o/r/pull/12" }))
            .toEqual({ made: { kind: "pull", title: "Fix login", link: "https://github.com/o/r/pull/12" } });
    });

    it("a new work item and a build run: named from the result", () => {

        expect(madeBy("ado_create_work_item", { type: "Bug", title: "x" }, { created: true, item: { id: 7, type: "Bug", title: "Crash on save" }, link: "https://ado/7" }))
            .toEqual({ made: { kind: "workItem", title: "Bug 7: Crash on save", link: "https://ado/7" } });

        expect(madeBy("ado_start_build_run", { pipelineId: 3 }, { action: "started", id: 99, number: "20261207.1", pipeline: "CI", link: "https://ado/b/99" }))
            .toEqual({ made: { kind: "build", title: "CI 20261207.1", link: "https://ado/b/99" } });
    });

    it("an update to an issue or a work item: only its link, to mark it changed", () => {

        expect(madeBy("gh_update_issue", { number: 4 }, { changed: true, link: "https://github.com/o/r/issues/4" })).toEqual({ changed: "https://github.com/o/r/issues/4" });
        expect(madeBy("ado_update_work_item", { id: 7 }, { updated: true, link: "https://ado/7" })).toEqual({ changed: "https://ado/7" });
    });

    it("comments, votes and re-runs make nothing new; nor does a result with no link", () => {

        expect(madeBy("gh_comment_pull_request", {}, { added: true, link: "https://github.com/o/r/pull/1#c" })).toBeUndefined();
        expect(madeBy("ado_vote_pull_request", {}, { voted: true, link: "https://ado/pr/1" })).toBeUndefined();
        expect(madeBy("gh_rerun_workflow_run", {}, { started: true, run: 5 })).toBeUndefined();
        expect(madeBy("gh_create_issue", { title: "x" }, { created: true })).toBeUndefined();
    });
});

describe("the session's saved list", () => {

    const pull = { made: { kind: "pull" as const, title: "Fix login", link: "https://github.com/o/r/pull/12" } };

    it("keeps each new item once, oldest first", () => {

        expect(recordMade("made-a", pull, 1000)).toBe(true);
        expect(recordMade("made-a", { made: { kind: "issue", title: "Bug", link: "https://github.com/o/r/issues/4" } }, 2000)).toBe(true);

        // The same link again is the same item.
        expect(recordMade("made-a", pull, 3000)).toBe(false);

        expect(readMade("made-a")).toEqual([
            { kind: "pull", title: "Fix login", link: "https://github.com/o/r/pull/12", at: 1000 },
            { kind: "issue", title: "Bug", link: "https://github.com/o/r/issues/4", at: 2000 }
        ]);
    });

    it("marks an item it made as changed, and ignores a change to one it did not make", () => {

        recordMade("made-b", { made: { kind: "issue", title: "Bug", link: "https://github.com/o/r/issues/4" } }, 1000);

        expect(recordMade("made-b", { changed: "https://github.com/o/r/issues/4" }, 5000)).toBe(true);
        expect(recordMade("made-b", { changed: "https://github.com/o/r/issues/99" }, 6000)).toBe(false);

        expect(readMade("made-b")).toEqual([{ kind: "issue", title: "Bug", link: "https://github.com/o/r/issues/4", at: 1000, changed: 5000 }]);
    });

    it("a change in a session that made nothing writes no list", () => {

        expect(recordMade("made-c", { changed: "https://ado/7" })).toBe(false);
        expect(readMade("made-c")).toEqual([]);
    });

    it("goes with its chat", () => {

        recordMade("made-d", pull);
        removeMade("made-d");

        expect(readMade("made-d")).toEqual([]);
    });

    it("refuses a chat id that is not safe in a file name", () => {

        expect(recordMade("../x", pull)).toBe(false);
        expect(readMade("../x")).toEqual([]);
    });
});
