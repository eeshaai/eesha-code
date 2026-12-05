import { AiSettings, aiFor, SddConfig } from "../config/sddConfig";
import { workspacePath } from "../model/repoPath";
import { isIdea, isTerminal, pipeline, quoted, Stage, StageFile, Style } from "../model/style";
import { ResolvedFile, StyleRegistry } from "../registry/StyleRegistry";
import { contextFor } from "../state/pipelineState";
import { grammarSection } from "./grammar";
import { resolveSpecVars, specExpressionsIn } from "./specVars";
import type { TaskRun } from "../../shared/taskRun";
import { nativeRequest } from "./assemble/native";
import { join, require_, stem, text } from "./assemble/promptText";
import { instructionFiles, onDisk, requireAttachments, specAttachments, type Attachment, type Named } from "./assemble/attachments";



/**
 * Turning "this stage is next" into the request that runs it.
 *
 * A phase's inputs come from five things it does not own: the style says
 * which prompt and which contracts, the registry says whose copy of each
 * won, the config says what it runs on, the folder says which documents
 * exist, and the spec's own `spec.json` says which reference files this
 * one spec was given. No stage declares its own documents.
 *
 * The prompt is the ask. Everything else - the phase's own
 * instructions, whatever the style declared, and the spec's documents -
 * is attached as a file, never pasted in. The grammar is not attached:
 * the prompt names its path and says when to open it.
 *
 * The few paths that do reach the model are repository-relative with
 * forward slashes: the agent works in the repository, and a
 * spec-relative `design.md` is ambiguous the moment two specs are open.
 */

export interface PhaseRequest {

    stage: Stage;

    /** The whole text handed to the model. */
    prompt: string;

    /** Documents this phase must write, repository-relative. */
    targets: string[];

    /**
     * Whether the first target is the plan the implement phase reads -
     * the stage marked actionable, else the last drafting stage before
     * the output gate. The session writing it gets the `check_plan`
     * tool. False for every other document.
     */
    writesPlan: boolean;


    /** Documents to read, repository-relative - every prior stage's output that exists. */
    context: string[];

    /**
     * Every file the phase reads: its own instructions,
     * the spec documents it works from, whatever the style declared,
     * then whatever this spec's own `spec.json` declared.
     *
     * Absolute paths, because the instruction files ship with the
     * app and are nowhere near the repository the agent works in.
     */
    attachments: { path: string; name: string }[];


    /**
     * The spec documents, named and repository-relative - the same set
     * as the document half of {@link attachments}, kept for surfaces
     * that show what a phase reads without caring how it reaches the
     * model. The panel is the one that wants it.
     *
     * Keyed by the document's stem, so `requirements.md` arrives as
     * `requirements` and the prompts' own wording resolves. `current`
     * is the existing target on a redraft.
     */
    documents: Record<string, string>;

    ai: AiSettings;

    /**
     * Whose copy of the phase's instructions won - a scope, or the
     * repository when the stage named its own `instructions:`. Carried so the
     * panel can say "design prompt: yours (override)".
     */
    sources: { prompt: ResolvedFile };

    /**
     * Send {@link prompt} exactly as built - no `## Target` paragraph
     * after it. Set for a native style, whose message is the tool's own
     * command: a slash command reads everything after it as its input.
     */
    verbatim?: boolean;

    /**
     * Files this phase's session may not write, repository-relative -
     * the documents of the spec's other phases. Set for a native style:
     * Kiro's spec mode goes on to the next document by itself, and this
     * is what stops it there. Refused at the permission check, so the
     * agent is told no and the turn goes on.
     */
    refuseWrites?: string[];
}

export interface PhaseInput {

    style: Style;

    config: SddConfig;

    /** The spec folder, repository-relative. */
    specDir: string;

    specType: string;

    stageId: string;

    /**
     * Run this stage again over the document it already wrote. The phase
     * is the same; what changes is that `current` is now the point of
     * the exercise rather than an accident of the folder, and that
     * `note` carries whatever the person typed.
     */
    revise?: boolean;

    /**
     * What the human asked for on this pass: typed when Revise was
     * pressed, or typed in the spec's box when it started the phase - a
     * first pass then runs `first-note.md`.
     *
     * It does not replace the phase's own prompt, so a revise keeps the
     * discipline that file carries: keep the numbering, fold the answers
     * in, leave the rest alone.
     *
     * Quoted rather than pasted in. It is somebody typing into a box, so
     * it can hold a `##` heading or a `---` of its own, and pasted flat
     * those become the prompt's structure instead of the note's content.
     *
     * Empty or absent is the ordinary case - the edits in the document
     * say what to change. Recorded in the spec's history with the rest
     * of the prompt, like every other turn.
     */
    note?: string;

    /**
     * What is in the spec folder, spec-relative.
     *
     * The list rather than a predicate, because context is derived from
     * the folder rather than from declarations - a phase is handed the
     * files that are there, and the only thing a style still says about
     * them is which stage writes which.
     */
    contents: string[];

    /**
     * The spec folder as a place on disk, absolute.
     *
     * Every attachment drawn from the spec folder needs it, because an
     * attachment is a path the provider opens rather than a path the
     * agent resolves. `specDir` cannot serve, being repository-relative
     * whenever the spec root is inside the repository. See `onDisk`.
     *
     * Optional, and its absence is the same silent skip a missing file
     * gets: a caller with no disk behind it - a test, an in-memory
     * registry - assembles a phase without the spec folder's own files
     * rather than failing over them.
     */
    specPath?: string;

    /**
     * The spec's own `spec.json`, as text, when the folder has one.
     *
     * Read by the caller rather than here, because this function has no
     * disk of its own - the same reason `contents` is a list rather than
     * a predicate. Parsed and checked here, so a broken file fails where
     * the message can name the phase it stopped.
     */
    specJson?: string;

    /**
     * The tasks handed to an implement run - the rows the person
     * pressed Start on, each with the wave the plan put it in, when the
     * plan declared one.
     *
     * Only the output gate is handed any. They land in the prompt as
     * `${{ phase.tasks }}`, one row each, so the sentences around them
     * are the prompt file's and not this code's. A drafting phase has
     * none, and a prompt writing the name there is refused.
     */
    tasks?: HandedTask[];
}

/** One task handed to the implement phase, as the panel read it off the plan. */
export interface HandedTask {

    /** `1.1` - the id as the plan writes it. */
    id: string;

    text: string;

    /** The wave the plan's dependency graph put it in. Absent when the plan declared no graph. */
    wave?: number;

    /** The line the row sits on in the plan, 1-based - what the prompt cites so the agent can open it. */
    line?: number;

    /**
     * Everything written under the row in the plan - its `Files:`, its
     * citations, its notes - as the panel read it. Handed over so the
     * agent has the whole task in the prompt rather than only its title.
     */
    details?: string[];

    /**
     * The task's `- Run:` line, when it has one. Such a task is never
     * handed to an agent: the panel runs its command or workflow, or
     * waits for a person to tick it, in its place in the plan.
     */
    run?: TaskRun;

    /** The `## ` heading the task sits under - a story, a phase. Passed to a `Run:` workflow as `group`, as the row's own button does. */
    group?: string;
}

export async function assemble(input: PhaseInput, registry: StyleRegistry): Promise<PhaseRequest> {

    const { style, config, specDir, specType, stageId } = input;

    const stages = pipeline(style, specType);

    const found = stages.find(candidate => candidate.id === stageId);

    if (!found)
        throw new Error(`Stage '${stageId}' is not in the '${specType}' pipeline of style '${style.id}'.`);

    // The plan: the stage marked actionable, else the one the output
    // gate reads - directly before it.
    const planStage = stages.find(candidate => candidate.actionable)
        ?? (isTerminal(stages[stages.length - 1]) ? stages[stages.length - 2] : undefined);

    const writesPlan = planStage?.id === stageId;

    // A tool's own process: its own words, nothing attached.
    if (style.native)
        return nativeRequest(input, found, stages, planStage);

    // The style's own attachments, ahead of the stage's - general
    // reference before what this one phase asked for. Merged here rather
    // than carried alongside so everything below treats the two lists as
    // one and does not have to know a style-wide list exists at all.
    const merged = [...(style.attachments ?? []), ...(found.attachments ?? [])];
    const declared = merged.length ? { ...found, attachments: merged } : found;

    // The stage as this spec makes it. A style is parsed once and run
    // for every spec, so the three keys a phase reads may hold
    // `${{ spec.… }}` that nothing else could answer - see
    // `specVars`. Everything below works on the result, because a path
    // still holding an expression is a path to a file nobody has.
    const stage = withSpec(declared, input, registry.workspaceFolder, style.id);

    // The input gate has no prompt because nothing runs it - its
    // document is written by ＋ New Spec. Reaching here means a surface
    // offered to run it, which is a mistake worth naming rather than a
    // missing-prompt error three frames down.
    if (isIdea(stage) || !stage.instructions)
        throw new Error(
            `Stage '${stageId}' of style '${style.id}' is the input gate - it runs no model, so there is `
            + "nothing to assemble. Its document is written when the spec is created, and edited by hand after.");

    // A revise rewrites what the phase already wrote, so there has to be
    // something there. The panel offers it only where there is, which
    // makes reaching here a bug worth naming.
    if (input.revise && !stage.produces.some(one => input.contents.includes(one)))
        throw new Error(
            `Stage '${stageId}' of style '${style.id}' has not written ${quoted(stage.produces)} yet, so `
            + "there is nothing to revise. A first pass runs the phase itself.");

    // A note on a first pass is what the person typed in the spec's box
    // when it started the phase: it goes into `first-note.md`.

    const prompt = await require_(registry, style.id, stage.instructions, stageId);

    // What this one spec was given, on top of what the style gives every
    // spec. Resolved before the documents so a broken `spec.json` fails
    // before anything else is built.
    const given = await specAttachments(input, registry);

    // Spec-relative, which is what an attachment's path is built from.
    // A file the spec declared is taken out, so a knowledge file sitting
    // in the spec folder is not also listed as one of the pipeline's own
    // documents - the same file named twice in one prompt is two files
    // to a reader, under two different descriptions.
    const declaredHere = new Set(given.map(one => one.path));

    const reading = contextFor(style, specType, stageId, input.contents)
        .filter(one => !declaredHere.has(onDisk(input, specDir, one)));

    const context = reading.map(one => join(specDir, one));

    const targets = stage.produces.map(one => join(specDir, one));

    const documents: Record<string, string> = {};

    for (const document of context)
        documents[stem(document)] = document;

    // The document being rewritten, when there is one. Named `current`
    // because that is what the revise prompts call it, and it must be
    // the file as it stands - a human's edits since the last draft are
    // decisions, not drafts.
    const existing = stage.produces.find(one => input.contents.includes(one));

    if (existing)
        documents.current = join(specDir, existing);

    // Every attachment a stage or a style declared is on disk before
    // anything is built from it.
    await requireAttachments(registry, style.id, stageId, stage.attachments ?? []);

    // The spec's own documents, and the one being rewritten kept apart
    // from them. A frame names `current` on its own line - on a second
    // pass it is the subject rather than an input - so it is not one of
    // the rows `${{ documents }}` renders.
    const rewriting_ = existing
        ? [{ name: "current", path: onDisk(input, specDir, existing) }]
        : [];

    const specDocuments: Attachment[] = reading.map(one =>
        ({ name: stem(one), path: onDisk(input, specDir, one) }));

    // Reference material, in one list: the style's and the stage's
    // first, then whatever this spec declared for itself. General before
    // specific, and a spec's own `desc` is the only clause here written
    // by somebody who knows what the file holds.
    const references: Attachment[] = [
        ...await instructionFiles(registry, style.id,
            (stage.attachments ?? []).map(one => [stem(one.path), one] as Named)),
        ...given
    ];

    // Everything the phase reads, in one list and in reading order.
    //
    // `how`, the phase's own instructions, leads. Then
    // this spec's documents, `current` first where there is one.
    // Reference material comes last: read before the instruction it is a
    // file with no question attached to it.
    //
    // The order here is the order the provider is handed them. What the
    // prompt *says* about them is the frame's, and a frame that drops a
    // row does not drop the attachment.
    const attachments = [
        ...await instructionFiles(registry, style.id, [["how", stage.instructions]]),
        ...rewriting_,
        ...specDocuments,
        ...references
    ];

    return {
        stage,
        // The grammar is named under the prompt rather than attached -
        // see `grammarSection`.
        prompt: await text(input, stage, registry, specDocuments, references)
            + grammarSection(registry.grammarPath()),
        targets,
        writesPlan,
        context,

        // `desc` is the prompt's business and nobody else's. The plugin
        // is handed a path and a name; a third key would travel down to
        // a provider that has no field for it.
        attachments: attachments.map(({ name, path }) => ({ name, path })),
        documents,
        ai: aiFor(config, style.ai, stage.ai, style.from),
        sources: { prompt }
    };
}

/**
 * The stage with its `${{ spec.… }}` answered.
 *
 * Three keys, and only three - `instructions:`, `attachments:` and `ai:`.
 * They are the ones read from here, which is the first moment a spec
 * exists to have values; every other key was consumed before it. The
 * parser refuses an expression anywhere else (see `checkSpecPlacement`),
 * so this is the enforcement's other half rather than a second guess at
 * it.
 *
 * The repository rule is applied a second time, and has to be. The
 * parser held what was written to "inside this repository", but half of
 * `${{ spec.path }}/api.md` did not exist then - and a spec root
 * configured outside the workspace makes that path land outside it. The
 * same `workspacePath` runs again over the real path, which is also what
 * folds an absolute one back to the repository-relative form everything
 * downstream expects.
 *
 * Untouched, object and all, when the stage writes no expression. That
 * is the overwhelming case, and it must not depend on a workspace being
 * open or a spec folder being on disk.
 */
export function withSpec(
    stage: Stage,
    input: PhaseInput,
    workspaceFolder: string | undefined,
    styleId: string
): Stage {

    if (!specExpressionsIn([stage.instructions, stage.attachments, stage.ai]).length)
        return stage;

    const where = `Stage '${stage.id}' of style '${styleId}'`;

    const facts = {
        specDir: input.specDir,
        specPath: input.specPath,
        specType: input.specType,
        stageId: input.stageId
    };

    const file = (declared: StageFile, key: string): StageFile => {

        const resolved = resolveSpecVars(declared.path, facts, where);

        // Only the repository's own. A `style` root is relative to the
        // style folder, which is not the workspace and may not even be
        // in it - holding it to the repository rule would refuse a
        // shipped style's own prompt.
        return {
            ...declared,
            path: declared.root === "repo"
                ? workspacePath(resolved, where, key, workspaceFolder)
                : resolved
        };
    };

    return {
        ...stage,
        instructions: stage.instructions && file(stage.instructions, "instructions"),
        attachments: stage.attachments?.map(one => file(one, "attachments")),
        ai: stage.ai && resolveSpecVars(stage.ai, facts, where)
    };
}
