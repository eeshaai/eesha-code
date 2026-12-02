/*
 * Write a style with AI: the message a normal chat gets to change a
 * copied style. It only fills the chat's message box - the person reads
 * it, changes it if they want, and presses Send.
 *
 * The chat is told to ask its questions before it writes, and to write
 * only inside the style's folder. Eesha Code checks the style after each
 * turn that changes a file in that folder; the chat itself checks nothing.
 */

/** The built-in style a written style starts from. */
export const WRITE_FROM = "custom";

/**
 * The message for the chat's box.
 *
 * @param folder The style's folder, as the chat sees it: relative to the
 * chat's folder, forward slashes, ending in `/`.
 * @param want What the style should do, in the person's words.
 * @param rules The style rules file was copied beside the style, so the
 * chat can be told to read it.
 */
export function writeStyleMessage(folder: string, want: string, rules: boolean): string {

    const read = rules
        ? "style.yml in that folder, the style rules in sdd-style.schema.json, grammar.md"
        : "style.yml in that folder, grammar.md";

    return [
        `Change the SDD style in ${folder} so it does this:`,
        "",
        want.trim(),
        "",
        `Read these first: ${read}, and every file under instructions/ and prompts/ in that folder.`,
        "",
        "Ask me your questions first, as a numbered list. Write nothing until I answer.",
        `Write only inside ${folder}. Keep the folder's name and the id: line in style.yml the same.`
    ].join("\n");
}
