import { describe, expect, it } from "vitest";

import { graphRows, type LaneCommit } from "./graphLanes";

import type { GitPanelGraphRow, GitPanelLaneColor } from "../../../SubModules/ui-lib/src/components/agent/GitPanel/GitPanel";

/*
 * Graph's branch lines: which lane each dot sits on, the lines of each row,
 * and their colours.
 */

/** A commit with these parents, first parent first. */
const commit = (hash: string, ...parents: string[]): LaneCommit => ({ hash, parents });

/** No commit carries a known ref. */
const noColors = (): GitPanelLaneColor | undefined => undefined;

/** Known refs: these commits give these colours. */
const colors = (known: Record<string, GitPanelLaneColor>) => (hash: string): GitPanelLaneColor | undefined => known[hash];

/**
 * A row in short words, so a test reads like the picture:
 * a line "top 1 > middle 0 upstream" runs from lane 1 at the row's top to the dot on lane 0, in the upstream colour.
 * A lane below "1 base" is lane 1, in the base colour.
 */
const show = (row: GitPanelGraphRow) => ({
    dot: `${row.lane} ${row.color} ${row.dot}`,
    lines: row.lines.map(line => `${line.fromAt} ${line.from} > ${line.toAt} ${line.to} ${line.color}`),
    below: row.below.map(lane => `${lane.lane} ${lane.color}`),
    width: row.width
});

/** Only where each dot sits and its colour, row by row. */
const dots = (rows: GitPanelGraphRow[]) => rows.map(row => `${row.lane} ${row.color}`);

describe("graphRows", () => {

    it("gives nothing for no commits", () => {

        expect(graphRows([], noColors, undefined)).toEqual([]);
    });

    it("draws a straight line: one lane, each dot on it, the line through every dot", () => {

        const rows = graphRows([commit("c", "b"), commit("b", "a"), commit("a")], colors({ c: "current" }), undefined);

        // The full shape the panel gets, for the first row.
        expect(rows[0]).toEqual({
            lane: 0,
            color: "current",
            dot: "plain",
            lines: [{ from: 0, fromAt: "middle", to: 0, toAt: "bottom", color: "current" }],
            below: [{ lane: 0, color: "current" }],
            width: 1
        });

        expect(rows.map(show)).toEqual([
            { dot: "0 current plain", lines: ["middle 0 > bottom 0 current"], below: ["0 current"], width: 1 },
            { dot: "0 current plain", lines: ["top 0 > middle 0 current", "middle 0 > bottom 0 current"], below: ["0 current"], width: 1 },
            // The first commit: its lane ends at its dot.
            { dot: "0 current plain", lines: ["top 0 > middle 0 current"], below: [], width: 1 }
        ]);
    });

    it("keeps a lane open to the bottom of the last row when the parent is not read yet", () => {

        const rows = graphRows([commit("b", "a"), commit("a", "older")], noColors, undefined);

        expect(show(rows[1])).toEqual({ dot: "0 other1 plain", lines: ["top 0 > middle 0 other1", "middle 0 > bottom 0 other1"], below: ["0 other1"], width: 1 });
    });

    it("draws a branch and its merge: the second parent on a new lane, both lanes joining at the shared parent", () => {

        const rows = graphRows([commit("merge", "a", "b"), commit("a", "base"), commit("b", "base"), commit("base")], noColors, undefined);

        expect(rows.map(show)).toEqual([
            { dot: "0 other1 merge", lines: ["middle 0 > bottom 0 other1", "middle 0 > bottom 1 other2"], below: ["0 other1", "1 other2"], width: 2 },
            { dot: "0 other1 plain", lines: ["top 0 > middle 0 other1", "top 1 > bottom 1 other2", "middle 0 > bottom 0 other1"], below: ["0 other1", "1 other2"], width: 2 },
            { dot: "1 other2 plain", lines: ["top 0 > bottom 0 other1", "top 1 > middle 1 other2", "middle 1 > bottom 1 other2"], below: ["0 other1", "1 other2"], width: 2 },
            { dot: "0 other1 plain", lines: ["top 0 > middle 0 other1", "top 1 > middle 0 other2"], below: [], width: 2 }
        ]);
    });

    it("sends a merge's other parent into a lane that already waits for it, with no new lane", () => {

        const rows = graphRows([commit("side", "b"), commit("merge", "a", "b"), commit("a", "b"), commit("b")], noColors, undefined);

        expect(show(rows[1])).toEqual({
            dot: "1 other2 merge",
            lines: ["top 0 > bottom 0 other1", "middle 1 > bottom 1 other2", "middle 1 > bottom 0 other1"],
            below: ["0 other1", "1 other2"],
            width: 2
        });
        expect(show(rows[3])).toEqual({ dot: "0 other1 plain", lines: ["top 0 > middle 0 other1", "top 1 > middle 0 other2"], below: [], width: 2 });
    });

    it("draws the design's example: two local commits, an upstream commit joining their shared parent, a merge from main", () => {

        // Newest first, as git log --date-order gives them.
        const commits = [
            commit("refresh", "tests"),         // HEAD, this branch
            commit("tests", "raise"),
            commit("keepOld", "raise"),         // the upstream, not pulled yet
            commit("raise", "merge"),           // the shared parent
            commit("merge", "start", "eslint"), // "Merge branch 'main'"
            commit("eslint", "release"),        // main, origin/main
            commit("start", "release"),
            commit("release", "older")          // its parent is not read yet: Load more
        ];

        const rows = graphRows(commits, colors({ refresh: "current", keepOld: "upstream", eslint: "base" }), "refresh");

        expect(rows.map(show)).toEqual([
            { dot: "0 current head", lines: ["middle 0 > bottom 0 current"], below: ["0 current"], width: 1 },
            { dot: "0 current plain", lines: ["top 0 > middle 0 current", "middle 0 > bottom 0 current"], below: ["0 current"], width: 1 },
            // The upstream commit starts the second lane, in its own colour.
            { dot: "1 upstream plain", lines: ["top 0 > bottom 0 current", "middle 1 > bottom 1 upstream"], below: ["0 current", "1 upstream"], width: 2 },
            // Both lanes join at the shared parent. The upstream lane ends there.
            { dot: "0 current plain", lines: ["top 0 > middle 0 current", "top 1 > middle 0 upstream", "middle 0 > bottom 0 current"], below: ["0 current"], width: 2 },
            // The merge: main's commit takes the second lane, free again, in the base colour.
            { dot: "0 current merge", lines: ["top 0 > middle 0 current", "middle 0 > bottom 0 current", "middle 0 > bottom 1 base"], below: ["0 current", "1 base"], width: 2 },
            { dot: "1 base plain", lines: ["top 0 > bottom 0 current", "top 1 > middle 1 base", "middle 1 > bottom 1 base"], below: ["0 current", "1 base"], width: 2 },
            { dot: "0 current plain", lines: ["top 0 > middle 0 current", "top 1 > bottom 1 base", "middle 0 > bottom 0 current"], below: ["0 current", "1 base"], width: 2 },
            // Main's lane joins back. This branch's lane runs on to the bottom: older commits wait.
            { dot: "0 current plain", lines: ["top 0 > middle 0 current", "top 1 > middle 0 base", "middle 0 > bottom 0 current"], below: ["0 current"], width: 2 }
        ]);
    });

    it("puts main on a third lane when the merge comes while the upstream lane is still open", () => {

        const commits = [
            commit("refresh", "merge"),         // HEAD, this branch
            commit("keepOld", "raise"),         // the upstream
            commit("merge", "raise", "eslint"), // "Merge branch 'main'", one of the local commits
            commit("eslint", "start"),          // main
            commit("raise", "start"),           // the shared parent
            commit("start")
        ];

        const rows = graphRows(commits, colors({ refresh: "current", keepOld: "upstream", eslint: "base" }), "refresh");

        expect(dots(rows)).toEqual(["0 current", "1 upstream", "0 current", "2 base", "0 current", "0 current"]);
        expect(show(rows[2])).toEqual({
            dot: "0 current merge",
            lines: ["top 0 > middle 0 current", "top 1 > bottom 1 upstream", "middle 0 > bottom 0 current", "middle 0 > bottom 2 base"],
            below: ["0 current", "1 upstream", "2 base"],
            width: 3
        });

        // The upstream lane ends at the shared parent: main's lane moves left into its place.
        expect(show(rows[4])).toEqual({
            dot: "0 current plain",
            lines: ["top 0 > middle 0 current", "top 1 > middle 0 upstream", "top 2 > bottom 1 base", "middle 0 > bottom 0 current"],
            below: ["0 current", "1 base"],
            width: 3
        });
    });

    it("draws an octopus merge: each parent past the first on its own new lane", () => {

        const rows = graphRows([commit("octopus", "a", "b", "c"), commit("a", "root"), commit("b", "root"), commit("c", "root"), commit("root")], noColors, undefined);

        expect(show(rows[0])).toEqual({
            dot: "0 other1 merge",
            lines: ["middle 0 > bottom 0 other1", "middle 0 > bottom 1 other2", "middle 0 > bottom 2 other3"],
            below: ["0 other1", "1 other2", "2 other3"],
            width: 3
        });
        expect(dots(rows)).toEqual(["0 other1", "0 other1", "1 other2", "2 other3", "0 other1"]);
        expect(show(rows[4])).toEqual({ dot: "0 other1 plain", lines: ["top 0 > middle 0 other1", "top 1 > middle 0 other2", "top 2 > middle 0 other3"], below: [], width: 3 });
    });

    it("moves the lanes on the right of a lane that ends one place left", () => {

        const rows = graphRows([
            commit("t1", "p"), commit("t2", "p"), commit("t3", "q"), commit("p", "s"), commit("q", "s"), commit("s")
        ], noColors, undefined);

        // Lanes 0 and 1 both wait for p. Lane 1 ends at p's dot, so q's lane goes from 2 to 1.
        expect(show(rows[3])).toEqual({
            dot: "0 other1 plain",
            lines: ["top 0 > middle 0 other1", "top 1 > middle 0 other2", "top 2 > bottom 1 other3", "middle 0 > bottom 0 other1"],
            below: ["0 other1", "1 other3"],
            width: 3
        });
        expect(dots(rows)).toEqual(["0 other1", "1 other2", "2 other3", "0 other1", "1 other3", "0 other1"]);
    });

    it("moves the lanes on the right left when a first commit ends its own lane", () => {

        const rows = graphRows([commit("a", "r"), commit("b", "s"), commit("r"), commit("s")], noColors, undefined);

        expect(show(rows[2])).toEqual({ dot: "0 other1 plain", lines: ["top 0 > middle 0 other1", "top 1 > bottom 0 other2"], below: ["0 other2"], width: 2 });
        expect(show(rows[3])).toEqual({ dot: "0 other2 plain", lines: ["top 0 > middle 0 other2"], below: [], width: 1 });
    });

    it("gives a commit with a known ref its colour over the lane it sits on, and that colour goes on down its first parent", () => {

        // "feature" is not a known ref. Main's tip sits on the lane feature started.
        const rows = graphRows([commit("feature", "main"), commit("main", "old"), commit("old")], colors({ main: "base" }), undefined);

        expect(show(rows[1])).toEqual({ dot: "0 base plain", lines: ["top 0 > middle 0 other1", "middle 0 > bottom 0 base"], below: ["0 base"], width: 1 });
        expect(show(rows[2])).toEqual({ dot: "0 base plain", lines: ["top 0 > middle 0 base"], below: [], width: 1 });
    });

    it("gives a merge's other parent the colour of its known ref", () => {

        const rows = graphRows([commit("merge", "a", "main"), commit("main", "a"), commit("a")], colors({ main: "base" }), undefined);

        expect(show(rows[0]).lines).toEqual(["middle 0 > bottom 0 other1", "middle 0 > bottom 1 base"]);
        expect(dots(rows)).toEqual(["0 other1", "1 base", "0 other1"]);
    });

    it("hands out the other colours in turn, starting again after the fifth, and skips commits with a known ref", () => {

        const tips = ["t1", "t2", "t3", "mine", "t4", "t5", "t6"];
        const rows = graphRows([...tips.map(tip => commit(tip, "root")), commit("root")], colors({ mine: "current" }), undefined);

        expect(dots(rows)).toEqual([
            "0 other1", "1 other2", "2 other3", "3 current", "4 other4", "5 other5", "6 other1",
            // Every lane joins at the first commit, which sits on the leftmost lane.
            "0 other1"
        ]);
        expect(rows[7].width).toBe(7);
    });

    it("marks the commit checked out as head, even a merge, and other merges as merge", () => {

        const commits = [commit("merge", "a", "b"), commit("a", "b"), commit("b")];

        expect(graphRows(commits, noColors, "merge").map(row => row.dot)).toEqual(["head", "plain", "plain"]);
        expect(graphRows(commits, noColors, "a").map(row => row.dot)).toEqual(["merge", "head", "plain"]);
        expect(graphRows(commits, noColors, undefined).map(row => row.dot)).toEqual(["merge", "plain", "plain"]);
    });

    it("lists the lanes below each row, and counts the width at the top, the dot and the bottom", () => {

        // "lonely" has no parent and nobody waits for it: its dot alone makes the row two lanes wide.
        const rows = graphRows([commit("a", "z"), commit("lonely"), commit("z")], noColors, undefined);

        expect(show(rows[1])).toEqual({ dot: "1 other2 plain", lines: ["top 0 > bottom 0 other1"], below: ["0 other1"], width: 2 });

        // A new tip on the right: one lane at the top, two below.
        const tip = graphRows([commit("a", "z"), commit("b", "z"), commit("z")], noColors, undefined);

        expect(tip[1].below).toEqual([{ lane: 0, color: "other1" }, { lane: 1, color: "other2" }]);
        expect(tip[1].width).toBe(2);
    });
});
