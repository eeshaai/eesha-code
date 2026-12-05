import * as path from "path";
import { isTerminal, Stage, StageFile } from "../../model/style";
import { ResolvedFile, StyleRegistry } from "../../registry/StyleRegistry";
import { BUILT_IN, modeFor, promptFile, render } from "../phasePrompt";
import type { HandedTask, PhaseInput } from "../assemble";
import type { Attachment } from "./attachments";

/*
 * The prompt's text: the frame, attachment rows, handed tasks, the note and the phase's instructions.
 */

/**
 * The prompt, written from the frame this pass runs.
 *
 * There is no assembly here beyond substitution. Which sentences appear,
 * in what order and under which headings is the frame file's business
 * and nothing else's - see `phasePrompt.ts`. What this builds is what a file
 * cannot know: which pass this is, what the phase writes, which of the
 * spec's documents it was handed, and which reference files came with
 * them.
 *
 * The style's own frame wins where it has one, resolved through the same
 * scopes as its prompts, so a repository can reword the wrapper for one
 * style without touching the others.
 *
 * `## Target` is appended after all of it by the plugin
 * ({@link withTarget} in `ai@1`), naming the full path and the working
 * directory it is relative to. A frame names the file and nothing about
 * where it lives: a third spelling of the location would be one more
 * thing that can disagree with the two that matter.
 */
export async function text(
    input: PhaseInput,
    stage: Stage,
    registry: StyleRegistry,
    documents: Attachment[],
    references: Attachment[]
): Promise<string> {

    const mode = modeFor(rewriting(input, stage), input.note, isTerminal(stage));

    const file = promptFile(mode);

    // A style's own copy wherever it has one, this repository's
    // otherwise. The fallback is text rather than a file because a
    // style is free to carry no frames at all - most will.
    const own = await registry.file(input.style.id, file);

    const template = own?.text ?? BUILT_IN[mode];

    // A stage citing its items as `REQ-<n>` and a frame that never
    // says so is the silent half of a feature: the panel parses
    // citations by the prefix, and the model was never asked to write
    // any. Named here rather than discovered in a document.
    if (stage.prefix && !template.includes(`\${{ phase.prefix }}`))
        throw new Error(
            `Stage '${stage.id}' of style '${input.style.id}' declares 'prefix: ${stage.prefix}', but `
            + `'${file}' never writes '\${{ phase.prefix }}'. The prompt would not tell the phase which `
            + "prefix to cite, and the panel reads documents expecting it. Say it in the frame, or drop "
            + "the key.");

    return render(
        template,
        {
            specDir: input.specDir,
            specPath: input.specPath,
            specType: input.specType,
            stageId: stage.id
        },
        {
            target: named(stage),
            documents: documentRows(documents),
            references: referenceRows(references),
            existing: documents.length ? documents.map(one => path.basename(one.path)).join(", ") : "none",
            prefix: stage.prefix,

            // Absent rather than empty, so a frame writing the name on a
            // pass with no note is told about it rather than rendering a
            // paragraph about an instruction nobody gave.
            note: input.note?.trim() ? blockquote(input.note.trim()) : undefined,

            // Same rule: absent unless this run was handed any, so the
            // implement prompt is told when it has no tasks rather than
            // rendering a heading over nothing.
            tasks: input.tasks?.length ? taskRows(input.tasks) : undefined
        },
        own ? `${input.style.id}'s own ${file}` : file,
        input.config.variables);
}

/**
 * The spec's own documents as attachment rows.
 *
 * The clause is the document's name, because that is the whole of what
 * this layer knows - it is the requirements, or the design. Saying more
 * would be inventing meaning for a style's own filenames.
 */
export function documentRows(documents: Attachment[]): string {

    return rows(
        documents.map(one => `- **${one.name}** - the spec's ${one.name}.`),
        "no documents from an earlier phase.");
}

/**
 * The reference files as attachment rows.
 *
 * A spec's own `desc` wins outright: it is the only clause here written
 * by somebody who knows what the file holds. Nothing else here can say
 * what `api-contract.md` is for. What it can say is the one thing true
 * of all of them - it is here to be read, not to be written.
 */
export function referenceRows(references: Attachment[]): string {

    return rows(
        references.map(one =>
            `- **${one.name}** - ${one.desc ?? "reference for this phase. Read it; you do not write it."}`),
        "no reference files for this phase.");
}

/**
 * A group of attachment rows, or one row saying there are none.
 *
 * Never nothing. A list that just stops where a group was expected reads
 * as a prompt that failed to render - a paste that did not take, a
 * variable nobody answered - and the model has no way to tell that from
 * a spec that genuinely has no references. Said outright, there is
 * nothing to wonder about.
 *
 * A row rather than a bare word, because this always lands where rows
 * go: a line of prose in the middle of a bullet list ends the list. And
 * it says which group is empty, because both groups render into one flat
 * list - a lone `- None` at the end of it reads as a fourth file with an
 * odd name.
 *
 * @param empty what there is none of, as the clause beside `None`.
 */
export function rows(lines: string[], empty: string): string {

    return lines.length ? lines.join("\n") : `- **None** - ${empty}`;
}

/**
 * What this phase writes, in backticks - the way the rest of the prompt
 * names a file. `quoted` is for error messages, and the two spellings
 * sitting a few lines apart in one prompt read as two different things.
 */
export function named(stage: Stage): string | undefined {

    const files = stage.produces.map(one => `\`${one}\``);

    // Absent rather than empty for the output gate, which writes no
    // document: a prompt writing `${{ phase.target }}` there would
    // render "Write ." and nobody would be told.
    if (files.length === 0)
        return undefined;

    return files.length === 1 ? files[0] : `${files.slice(0, -1).join(", ")} and ${files[files.length - 1]}`;
}

/**
 * The handed tasks as rows - `- 1.1 Title (wave 0) - plan line 12`,
 * each with its own detail lines indented under it.
 *
 * The wave goes on the row, not in a sentence: the prompt file says
 * once what a wave means, and a row either names one or does not. A
 * plan with no dependency graph hands rows with no wave, and the file's
 * own words cover that case too.
 *
 * The details are the plan's, verbatim - the `Files:` line, the
 * citations, any note - so the task the agent reads here is the whole
 * task, and the line number is where to look in the plan for anything
 * around it.
 */
export function taskRows(tasks: HandedTask[]): string {

    return tasks
        .map(task => {

            const head = `- ${task.id} ${task.text}`
                + (task.wave === undefined ? "" : ` (wave ${task.wave})`)
                + (task.line === undefined ? "" : ` - plan line ${task.line}`);

            const details = (task.details ?? [])
                .map(line => line.trim() ? `    ${line}` : "")
                .join("\n");

            return details ? `${head}\n${details}` : head;
        })
        .join("\n");
}

/** Whether the document this phase writes is already on disk. */
export function rewriting(input: PhaseInput, stage: Stage): boolean {

    return stage.produces.some(one => input.contents.includes(one));
}

/**
 * The note, quoted.
 *
 * Somebody typing into a box can type a `##` heading or a `---`, and
 * pasted flat those stop being the note's content and become the
 * prompt's structure - a rule that closes a section early, a heading
 * that reads as the frame's own.
 */
export function blockquote(note: string): string {

    return note.split(/\r?\n/).map(line => line.trim() ? `> ${line}` : ">").join("\n");
}

/**
 * The phase's instructions, wherever they were meant to come from.
 *
 * Fatal rather than skipped, either way: a phase missing its
 * instructions would still run, and would write a document from the
 * grammar alone. That is worse than not running, because the result
 * looks like output.
 *
 * The two messages differ because the fixes do. A missing style prompt
 * is a broken style; a missing `instructions:` file is a file this repository
 * said it owned and does not have.
 */
export async function require_(
    registry: StyleRegistry,
    styleId: string,
    named: StageFile,
    stageId: string
): Promise<ResolvedFile> {

    const where = `Stage '${stageId}' of style '${styleId}'`;

    if (named.root === "repo") {

        const owned = await registry.template(named.path);

        if (!owned)
            throw new Error(
                `${where} names 'instructions: ${named.path}', which is not in the repository. Add the `
                + "file, or remove the key to run the style's own instructions for this phase.");

        return owned;
    }

    const resolved = await registry.file(styleId, named.path);

    if (!resolved)
        throw new Error(
            `${where} names '${named.path}', which is not in the style folder or any scope above it.`);

    return resolved;
}

/** `specs/one/data-model.md` becomes `data-model` - the name the prompts use. */
export function stem(document: string): string {

    return document.split("/").pop()!.replace(/\.[^.]+$/, "");
}

/** Repository-relative, forward slashes - what a path reaching the model looks like. */
export function join(specDir: string, artifact: string): string {

    const dir = specDir.replace(/\\/g, "/").replace(/\/+$/, "");

    return dir ? `${dir}/${artifact}` : artifact;
}
