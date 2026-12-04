import { type FileSelection, languageOf } from "../view/ui";

/**
 * Lines picked in a file, for a message: where they are, then the lines
 * in a code block. The fence is longer than any run of backticks in the
 * lines, so a Markdown file's own fences stay inside. Used by a session's
 * Add to chat and by File explorer's Ask about these lines.
 */
export function linesForMessage(where: string, picked: FileSelection): string {

    const longest = Math.max(2, ...(picked.text.match(/`+/g) ?? []).map(run => run.length));
    const fence = "`".repeat(longest + 1);
    const lines = picked.start === picked.end ? `line ${picked.start}` : `lines ${picked.start}-${picked.end}`;

    return `${where} ${lines}:\n${fence}${languageOf(where) ?? ""}\n${picked.text}\n${fence}`;
}
