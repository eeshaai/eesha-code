/*
 * The question Discard asks in the Git panel, and a changed file's full
 * path for "Open File" and "Reveal in Files view". The rest of what the
 * panel shows is worked out in view/git/gitStatusView.ts. It imports
 * nothing, so the server's type check does not pull in the UI library.
 */

/** A changed file's row, as the library's Git panel hands it back: only what the question needs. */
export interface DiscardRow {

    file: { path: string };

    /** U: a new file git does not track. */
    letter: string;
}

/** The question Discard asks: what goes, and that it cannot be undone. */
export function discardQuestion(rows: readonly DiscardRow[]): string {

    const untracked = rows.filter(row => row.letter === "U").length;
    const tracked = rows.length - untracked;

    const what = rows.length === 1
        ? `Discard the changes to ${rows[0].file.path}?`
        : `Discard the changes to ${rows.length} files?`;

    const parts = [
        tracked ? `${tracked === 1 && rows.length === 1 ? "The file goes" : `${tracked} file${tracked === 1 ? " goes" : "s go"}`} back to the staged copy, or the last commit - the edits on disk are lost.` : "",
        untracked ? `${untracked === 1 && rows.length === 1 ? "This new file is" : `${untracked} new file${untracked === 1 ? " is" : "s are"}`} moved to ~/.eesha/trash.` : ""
    ].filter(Boolean);

    return `${what} ${parts.join(" ")}`;
}

/**
 * A file's full path, written with the repository folder's own slashes -
 * the way the Files view and the file tabs write it, so both open the same tab.
 */
export function fullPath(root: string, path: string): string {

    const slash = root.includes("\\") ? "\\" : "/";

    return `${root.replace(/[\\/]+$/, "")}${slash}${path.split("/").join(slash)}`;
}

/**
 * A git step asked for outside the Git view - from the footer's branch
 * popup. The Git view runs it (GitPane.tsx), so its windows, checks and
 * messages are the same as for its own buttons.
 */
export type GitStep =
    | { kind: "pull" | "push" | "sync" | "fetch" | "newBranch" | "stash" | "allBranches" }
    | { kind: "switch"; branch: string };

/** A step sent to the Git view for one repository. `id` is new each time, so the same step can be asked twice. */
export interface GitAsk {

    id: number;

    root: string;

    step: GitStep;
}

/** A branch, as the server lists it: only what the footer needs. */
export interface ListedBranch {

    name: string;

    remote: boolean;

    current?: true;

    /** Its last commit, in ms. */
    at?: number;
}

/** The branches the footer offers to switch to: local ones but the current, the newest commit first, at most `count`. */
export function recentBranches(branches: readonly ListedBranch[], count: number): ListedBranch[] {

    return branches
        .filter(one => !one.remote && !one.current)
        .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
        .slice(0, count);
}
