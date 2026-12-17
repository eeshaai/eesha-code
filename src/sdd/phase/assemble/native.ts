import { aiFor } from "../../config/sddConfig";
import { isTerminal, lockOf, quoted, Stage } from "../../model/style";
import { render } from "../phasePrompt";
import { withSpec, type PhaseInput, type PhaseRequest } from "../assemble";
import { documentRows, join, named, referenceRows, stem, taskRows } from "./promptText";

/*
 * A native style's phase: the stage's own command, or its revise.
 */

/**
 * A native style's phase: the stage's own `command:` (or `revise:`),
 * with whatever was typed after it, and nothing attached.
 *
 * Kiro's spec mode and Spec Kit's commands carry their own
 * instructions and know where their documents are, so the Eesha prompt
 * files, the instruction file and the grammar would only argue with
 * them. What stays the same: one new chat per phase, the documents the
 * phase must write, and the human between phases.
 *
 * A note is allowed on a first pass here, unlike an Eesha phase: it is
 * how New spec hands Kiro the description, the way `/spec new X` takes
 * its text. A note that starts with `/` is a slash command - Spec Kit's
 * `/speckit.clarify` from the revise box - and is sent alone.
 */
export async function nativeRequest(
    input: PhaseInput,
    found: Stage,
    stages: Stage[],
    planStage: Stage | undefined
): Promise<PhaseRequest> {

    const { style, config, specDir, stageId } = input;

    const stage = withSpec(found, input, undefined, style.id);

    // The phase's own document is the first it produces. Kiro's
    // design-first Requirements also touches design.md, which is there
    // before this phase has written anything.
    const own = stage.produces[0];
    const exists = input.contents.includes(own) ? own : undefined;

    if (input.revise && !exists)
        throw new Error(
            `Stage '${stageId}' of style '${style.id}' has not written ${quoted(stage.produces)} yet, so `
            + "there is nothing to revise. A first pass runs the phase itself.");

    const note = input.note?.trim();

    // Every stage's documents that are on disk, in pipeline order - what
    // Kiro's own command lists, and what the panel shows as read.
    const documents: string[] = [];

    for (const one of stages)
        for (const file of one.produces)
            if (input.contents.includes(file) && !documents.includes(file))
                documents.push(file);

    const reading = documents.filter(file => file !== own);

    const template = input.revise ? stage.revise ?? NATIVE_REVISE : stage.command!;

    const where = input.revise
        ? stage.revise ? `stage '${stageId}' revise: in style '${style.id}'` : "the built-in revise text"
        : `stage '${stageId}' command: in style '${style.id}'`;

    const rendered = render(
        template,
        { specDir, specPath: input.specPath, specType: input.specType, stageId },
        {
            target: named(stage),
            documents: documentRows([]),
            references: referenceRows([]),
            existing: documents.length ? documents.join(", ") : "none",
            prefix: stage.prefix,
            tasks: input.tasks?.length ? taskRows(input.tasks) : undefined
        },
        where,
        config.variables).trimEnd();

    const prompt = note?.startsWith("/")
        ? note
        : note ? `${rendered}

${note}` : rendered;

    const terminal = isTerminal(stage);

    // Every other phase's document. On the implement phase the plan is
    // left writable: Kiro ticks its own boxes. By file and not by phase,
    // since two phases may write the same one (Kiro's Quick spec).
    const writable = [...stage.produces, ...(terminal ? planStage?.produces ?? [] : [])];

    const refuse = stages
        .flatMap(one => one.produces)
        .filter(file => !writable.includes(file))
        .map(file => join(specDir, file));

    const context = reading.map(file => join(specDir, file));

    const documentMap: Record<string, string> = {};

    for (const file of context)
        documentMap[stem(file)] = file;

    if (exists)
        documentMap.current = join(specDir, exists);

    return {
        stage,
        prompt: `${prompt}
`,
        targets: stage.produces.map(file => join(specDir, file)),
        writesPlan: false,
        context,
        attachments: [],
        documents: documentMap,
        ai: aiFor(config, style.ai, stage.ai, style.from, lockOf(style, stage)),
        sources: { prompt: { text: template, scope: style.from ?? "builtin" } },
        verbatim: true,
        ...(refuse.length ? { refuseWrites: [...new Set(refuse)] } : {})
    };
}

/**
 * What a native revise sends when the stage wrote no `revise:` of its
 * own. The typed note goes after it.
 */
export const NATIVE_REVISE = 'Update ${{ phase.target }} of the "${{ spec.name }}" spec. Read it again as it is now - '
    + "I may have edited it by hand - and change only that document, as asked below. Do not write or change "
    + "any other document of this spec, and stop when it is done.";
