import type { GitBlame, GitBlameCommit, GitCommitDetails, GitCommitFile, GitStatus } from "../server/protocol";
import type { ConflictFile } from "../view/diff/conflicts";
import { type DiffLine, type DiffSection, markWords } from "../view/diff/lineDiff";
import { groupsOf, shortAgo, splitPath } from "../view/git/gitStatusView";
import type { TabWhat } from "./editorTabs";
import { pathKey } from "./fileMarks";

/*
 * What the diff tabs, the All changes tab, the merge editor tab and a file
 * tab's marks work out before the library draws them: the "1 of 3" words,
 * which change a mark belongs to, the lines of the small diff under a
 * line, the merge editor's pieces, who changed a line, and which files an
 * All changes tab lists. No React here, so it can be tested alone.
 */

/** "2 of 5" once a change is picked, "5 changes" before. Nothing for a diff with no change. */
export function changeCountText(focused: number | undefined, count: number): string {

    if (!count)
        return "";

    if (focused !== undefined && focused < count)
        return `${focused + 1} of ${count}`;

    return count === 1 ? "1 change" : `${count} changes`;
}

/**
 * The change the arrows go to: the next or the one before, going round at
 * the ends. Before any is picked, the next is the first and the one
 * before is the last. Nothing when there is no change.
 */
export function stepChange(focused: number | undefined, count: number, by: 1 | -1): number | undefined {

    if (!count)
        return undefined;

    if (focused === undefined || focused >= count)
        return by === 1 ? 0 : count - 1;

    return (focused + by + count) % count;
}

/** The head's words when lines that differ only in spaces are hidden. */
export function spaceOnlyText(count: number): string {

    return count === 1 ? "1 space-only line hidden" : `${count} space-only lines hidden`;
}

/** One change of a file - a run of removed and added lines with no kept line between - as the File view's marks see it. */
export interface FileChange {

    /** Counts from 0 in the file's order, the same as the diff view counts. */
    index: number;

    /** Where its lines are in the diff's list of lines: from `start` up to, not with, `end`. */
    start: number;

    end: number;

    /** Its removed lines, by their number in the old text. */
    removed: number[];

    /** Its added lines, by their number in the new text. */
    added: number[];

    /** The new text's number of the kept line right above it. 0: it is at the top. */
    above: number;
}

/** The changes of a diff, in order. */
export function fileChanges(lines: readonly DiffLine[]): FileChange[] {

    const changes: FileChange[] = [];

    let above = 0;
    let at = 0;

    while (at < lines.length) {

        const line = lines[at];

        if (line.kind === "same") {

            above = line.after ?? above;
            at++;

            continue;
        }

        const change: FileChange = { index: changes.length, start: at, end: at, removed: [], added: [], above };

        while (at < lines.length && lines[at].kind !== "same") {

            const one = lines[at];

            if (one.kind === "removed" && one.before !== undefined)
                change.removed.push(one.before);

            if (one.kind === "added" && one.after !== undefined)
                change.added.push(one.after);

            at++;
        }

        change.end = at;
        changes.push(change);
    }

    return changes;
}

/**
 * The change a click on a mark beside line `line` asks for: the change
 * that holds that new line, or else the deleted lines right after it (0:
 * deleted before line 1). Nothing when no change is there.
 */
export function changeAtLine(changes: readonly FileChange[], line: number): number | undefined {

    const holds = changes.find(change => change.added.includes(line));

    if (holds)
        return holds.index;

    return changes.find(change => !change.added.length && change.above === line)?.index;
}

/** The line the small diff opens under: the change's first new line, or for lines only deleted, the line above them (0: above line 1). */
export function peekLine(change: FileChange): number {

    return change.added[0] ?? change.above;
}

/** The grey words after "Change 2 of 3": which lines it is. */
export function peekNote(change: FileChange): string {

    const first = change.added[0];
    const last = change.added[change.added.length - 1];

    if (first !== undefined)
        return first === last ? `line ${first}` : `lines ${first}–${last}`;

    const deleted = change.removed.length === 1 ? "1 line deleted" : `${change.removed.length} lines deleted`;

    return change.above ? `${deleted} after line ${change.above}` : `${deleted} before line 1`;
}

/** The lines of the small diff under a line: the change, `context` kept lines on each side, and the changed words marked. */
export function peekSections(lines: readonly DiffLine[], change: FileChange, context = 2): DiffSection[] {

    const from = Math.max(0, change.start - context);
    const to = Math.min(lines.length, change.end + context);

    return [{ kind: "lines", lines: markWords(lines.slice(from, to)) }];
}

/** A piece of a file with conflicts, as the merge editor draws it. */
export type MergePiece =
    | { kind: "text"; lines: string[] }
    | { kind: "conflict"; index: number; current: string[]; incoming: string[] };

/** The merge editor's pieces of a file with conflicts: the plain lines, and each conflict's two sides. */
export function mergeParts(file: ConflictFile): MergePiece[] {

    return file.parts.map(part => part.kind === "text"
        ? { kind: "text", lines: part.lines }
        : { kind: "conflict", index: part.index, current: part.current, incoming: part.incoming });
}

/** The grey words after the merge editor's pane names: the branches the marks name. */
export function mergeNotes(file: ConflictFile): { incoming?: string; current: string } {

    const first = file.parts.find(part => part.kind === "conflict");
    const incoming = first?.kind === "conflict" ? first.incomingLabel : "";
    const current = first?.kind === "conflict" ? first.currentLabel : "";

    return { ...(incoming ? { incoming } : {}), current: current ? `${current} · yours` : "yours" };
}

/** The line (from 1) of each conflict's start mark, in order - where its row of picks goes. */
export function conflictLines(file: ConflictFile): number[] {

    const starts: number[] = [];

    let line = 1;

    for (const part of file.parts) {

        if (part.kind === "text") {

            line += part.lines.length;

            continue;
        }

        starts.push(line);

        // The start mark, its lines, the base mark and lines (diff3 only), the split mark, the other lines, the end mark.
        line += 1 + part.current.length + (part.base !== undefined ? 1 + part.base.length : 0) + 1 + part.incoming.length + 1;
    }

    return starts;
}

/** "1 conflict left of 2" in the merge editor's head. */
export function conflictsLeftText(left: number, count: number): string {

    return `${left} ${left === 1 ? "conflict" : "conflicts"} left of ${count}`;
}

/** Who last changed a line, in the grey words at its end. `commit`: the commit, for its card. */
export interface BlameWords {

    text: string;

    tone?: "ai";

    commit?: GitBlameCommit;
}

/**
 * Who last changed line `line` (from 1): the commit's author, how long
 * ago, and its first line. A line not committed yet: the agent's when its
 * AI diff added that line (`agentAdded`), else yours. Nothing past the
 * lines git knows.
 */
export function blameWords(blame: GitBlame, line: number, agentAdded: ReadonlySet<number> | undefined, now: number): BlameWords | undefined {

    const hash = blame.lines[line - 1];

    if (hash === undefined)
        return undefined;

    if (hash === "")
        return agentAdded?.has(line)
            ? { text: "✦ The agent, this session · not committed", tone: "ai" }
            : { text: "You · not committed" };

    const commit = blame.commits[hash];

    if (!commit)
        return undefined;

    return { text: `${commit.author}, ${shortAgo(commit.at, now)} · ${commit.subject}`, commit };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When a commit was made, for its card: "14 Nov 2026, 18:42", in this computer's time. */
export function blameWhen(at: number): string {

    const date = new Date(at);
    const two = (value: number) => String(value).padStart(2, "0");

    return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** What a commit's card says besides its first line: the rest of its message, and how many lines and files it changed. */
export function commitFacts(details: GitCommitDetails): { body?: string; files: number; added: number; removed: number } {

    const body = details.message.split(/\r?\n/).slice(1).join("\n").trim();

    return {
        ...(body ? { body } : {}),
        files: details.files.length,
        added: details.files.reduce((sum, file) => sum + (file.added ?? 0), 0),
        removed: details.files.reduce((sum, file) => sum + (file.removed ?? 0), 0)
    };
}

/** The repository that holds a file - the deepest one, when one is inside another - and the file's path in it, with forward slashes. */
export function repoOf(repos: readonly { root: string }[], file: string): { root: string; path: string } | undefined {

    const key = pathKey(file);
    const holder = repos
        .filter(repo => key.startsWith(`${pathKey(repo.root)}/`))
        .sort((a, b) => b.root.length - a.root.length)[0];

    if (!holder)
        return undefined;

    const top = holder.root.replace(/\\/g, "/").replace(/\/+$/, "");

    return { root: holder.root, path: file.replace(/\\/g, "/").slice(top.length + 1) };
}

/** A file an All changes tab lists: its path in the repository, its old path when renamed, and git's letter. */
export interface ListedFile {

    path: string;

    from?: string;

    letter: string;

    /** Lines added and removed, when known before its diff is read (a commit's files). */
    added?: number;

    removed?: number;
}

/**
 * The files of a repository's Changes or Staged Changes, as the Git panel
 * lists them: Changes are the files changed on disk and the new ones git
 * does not track; Staged Changes the staged ones. Files in a conflict are
 * in neither.
 */
export function changesFiles(status: GitStatus | undefined, list: "changes" | "staged"): ListedFile[] {

    if (!status)
        return [];

    return groupsOf(status.files)[list].map(row => ({
        path: row.file.path,
        ...(row.file.from && list === "staged" ? { from: row.file.from } : {}),
        letter: row.letter
    }));
}

/** The files a commit changed, in path order, with their line counts. */
export function commitFiles(files: readonly GitCommitFile[]): ListedFile[] {

    return [...files]
        .sort((a, b) => a.path.localeCompare(b.path))
        .map(file => ({
            path: file.path,
            ...(file.from ? { from: file.from } : {}),
            letter: file.status,
            ...(file.added !== undefined ? { added: file.added } : {}),
            ...(file.removed !== undefined ? { removed: file.removed } : {})
        }));
}

/** A file's name and the folder it is in, for a file's head in the All changes tab. */
export function listedName(file: ListedFile): { name: string; folder?: string } {

    const { name, folder } = splitPath(file.path);

    return folder ? { name, folder } : { name };
}

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** The words an All changes tab's head starts with: "Changes", "Staged Changes", or "Commit 7c03b51 Close the session". */
export function changesHeadText(list: "changes" | "staged" | "commit", commit?: string, subject?: string): string {

    if (list === "changes")
        return "Changes";

    if (list === "staged")
        return "Staged Changes";

    return [`Commit ${commit?.slice(0, 7) ?? ""}`.trim(), subject].filter(Boolean).join(" ");
}

/** The name and hover text of a file tab, an All changes tab or a merge editor tab. */
export function tabNames(what: Extract<TabWhat, { kind: "file" | "changes" | "merge" }>): { title: string; tip: string } {

    switch (what.kind) {

        case "file":
            return { title: lastPart(what.path), tip: what.path };

        case "changes": {

            const title = what.list === "commit" ? `Commit ${what.commit?.slice(0, 7) ?? ""}`.trim() : changesHeadText(what.list);

            return { title, tip: `${title} in ${lastPart(what.root)}` };
        }

        case "merge":
            return { title: `${lastPart(what.path)} (Merging)`, tip: `${lastPart(what.root)}: ${what.path} - the merge editor` };
    }
}
