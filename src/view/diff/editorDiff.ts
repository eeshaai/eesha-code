import { useMemo } from "react";
import type { CodeDiffSection, EditorDiffText } from "../ui";
import { diffLines, diffSections, lineCounts, markWords } from "./lineDiff";

/** The two sides of a file diff as the server sends them. */
export interface FileDiffSides {

    /** Not set: the file is new. */
    before?: string;

    after: string;

    binary?: boolean;

    tooLarge?: boolean;
}

/** Kept lines shown around each change. The rest fold away. */
const CONTEXT = 3;

/**
 * The diff of two texts as sections, with the changed words of each
 * changed line marked. A missing `before` reads as an empty file.
 * `ignoreSpace`: lines that differ only in spaces at their start or end
 * count as kept.
 */
export function codeDiffSections(before: string | undefined, after: string, options: { context?: number; ignoreSpace?: boolean } = {}): CodeDiffSection[] {

    return diffSections(markWords(diffLines(before ?? "", after, { ignoreSpace: options.ignoreSpace })), options.context ?? CONTEXT);
}

/** How many lines were added and removed between two texts. */
export function diffLineCounts(before: string | undefined, after: string): { added: number; removed: number } {

    return lineCounts(diffLines(before ?? "", after));
}

/** What the editor's diff view draws for a file's two sides. `ignoreSpace` as in `codeDiffSections`. */
export function editorDiffText(diff: FileDiffSides, options: { ignoreSpace?: boolean } = {}): EditorDiffText {

    if (diff.binary || diff.tooLarge)
        return { sections: [], binary: diff.binary, tooLarge: diff.tooLarge };

    return {
        sections: codeDiffSections(diff.before, diff.after, { ignoreSpace: options.ignoreSpace }),
        beforeText: diff.before,
        afterText: diff.after,
        isNew: diff.before === undefined
    };
}

/** `editorDiffText`, kept until the diff or `ignoreSpace` changes. Nothing in, nothing out. */
export function useEditorDiffText(diff: FileDiffSides | undefined, options: { ignoreSpace?: boolean } = {}): EditorDiffText | undefined {

    const ignoreSpace = options.ignoreSpace === true;

    return useMemo(() => diff ? editorDiffText(diff, { ignoreSpace }) : undefined, [diff, ignoreSpace]);
}

/** The +/- counts of a diff, kept until the diff changes. Nothing for a binary or too large file. */
export function useDiffCounts(diff: FileDiffSides | undefined): { added: number; removed: number } | undefined {

    return useMemo(
        () => diff && !diff.binary && !diff.tooLarge ? diffLineCounts(diff.before, diff.after) : undefined,
        [diff]);
}
