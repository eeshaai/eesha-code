import type { GitPanelGraphRow, GitPanelLaneColor, GitPanelLaneLine } from "../ui";

/*
 * Graph's branch lines: which lane each commit's dot sits on, and the lines
 * that join the dots, row by row. It works the way VS Code's graph does.
 * No React here, so it can be tested alone. The panel only draws what this
 * file hands it.
 */

/** A commit as the lanes need it. */
export interface LaneCommit {

    hash: string;

    /** Its parents' ids, first parent first. */
    parents: readonly string[];
}

/** The colours handed out in turn to lanes that no known ref gives a colour. */
const OTHER_COLORS: readonly GitPanelLaneColor[] = ["other1", "other2", "other3", "other4", "other5"];

/** A lane between two rows: the commit it waits for, and its colour. */
interface Lane {

    hash: string;

    color: GitPanelLaneColor;
}

/**
 * Each commit's part of the graph, newest first, as Graph draws it.
 * `commits` are in git's --date-order (a commit always comes before its parents).
 * `colorOf(hash)`: the colour a lane takes when a commit carrying a known ref (this branch, its upstream, the base) starts it or sits on it; nothing for other commits.
 * `head`: the id checked out.
 */
export function graphRows(commits: readonly LaneCommit[], colorOf: (hash: string) => GitPanelLaneColor | undefined, head: string | undefined): GitPanelGraphRow[] {

    const rows: GitPanelGraphRow[] = [];

    // The lanes open between the last row and the next one, left to right.
    let lanes: Lane[] = [];

    // How many "other" colours were handed out so far. The next lane gets the one after.
    let handedOut = 0;

    const nextOther = (): GitPanelLaneColor => OTHER_COLORS[handedOut++ % OTHER_COLORS.length];

    for (const commit of commits) {

        const top = lanes;
        const waiting = top.some(one => one.hash === commit.hash);

        // The dot sits on the first lane that waits for this commit.
        // Nobody waits for it (a branch tip): a new lane at the right end.
        const lane = waiting ? top.findIndex(one => one.hash === commit.hash) : top.length;
        const color = colorOf(commit.hash) ?? (waiting ? top[lane].color : nextOther());

        const [first, ...more] = commit.parents;
        const lines: GitPanelLaneLine[] = [];
        const bottom: Lane[] = [];

        // Where the first parent goes on below the dot. None: the dot's lane ends here.
        let firstAt = -1;

        for (const [at, one] of top.entries()) {

            // A lane waiting for this commit runs into its dot. Only the dot's
            // own lane goes on, with the first parent; the others end here.
            if (one.hash === commit.hash) {

                lines.push({ from: at, fromAt: "top", to: lane, toAt: "middle", color: one.color });

                if (at === lane && first !== undefined) {

                    firstAt = bottom.length;
                    bottom.push({ hash: first, color });
                }

                continue;
            }

            // A lane passing by goes on. It moves left when a lane on its left ended here.
            lines.push({ from: at, fromAt: "top", to: bottom.length, toAt: "bottom", color: one.color });
            bottom.push(one);
        }

        // A branch tip: its first parent starts the new lane at the right end.
        if (first !== undefined && firstAt < 0) {

            firstAt = bottom.length;
            bottom.push({ hash: first, color });
        }

        if (first !== undefined)
            lines.push({ from: lane, fromAt: "middle", to: firstAt, toAt: "bottom", color });

        // A merge's other parents: each joins a lane that already waits for
        // it, or starts a new lane at the right end.
        for (const parent of more) {

            let at = bottom.findIndex(one => one.hash === parent);

            if (at < 0) {

                at = bottom.length;
                bottom.push({ hash: parent, color: colorOf(parent) ?? nextOther() });
            }

            lines.push({ from: lane, fromAt: "middle", to: at, toAt: "bottom", color: bottom[at].color });
        }

        rows.push({
            lane,
            color,
            dot: commit.hash === head ? "head" : commit.parents.length > 1 ? "merge" : "plain",
            lines,
            below: bottom.map((one, at) => ({ lane: at, color: one.color })),
            // The most lanes at the row's top, at its dot, or at its bottom.
            width: Math.max(top.length, lane + 1, bottom.length)
        });

        // Parents not in the list (older, not read yet) stay in `bottom`,
        // so their lanes run on to the bottom of the last row.
        lanes = bottom;
    }

    return rows;
}
