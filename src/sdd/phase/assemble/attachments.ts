import * as path from "path";
import { logger } from "../../../core/logging/logger";
import { parseSpecJson, SPEC_FILE } from "../../config/specJson";
import { StageFile } from "../../model/style";
import { StyleRegistry } from "../../registry/StyleRegistry";
import type { PhaseInput } from "../assemble";
import { join, stem } from "./promptText";

/*
 * The files a phase hands the model: spec documents, reference files and instruction files, and checking they are on disk.
 */

/**
 * A spec document as a place on disk - what an attachment needs.
 *
 * Absolute wherever the caller knows where the spec folder is, which is
 * every caller that has a disk behind it: `SddCore` passes `specPath` on
 * every phase it assembles.
 *
 * Repository-relative when it does not, rather than dropped. A caller
 * with no disk is a test or an in-memory registry, and those paths still
 * resolve against the working directory, which is the repository.
 */
export function onDisk(input: PhaseInput, specDir: string, file: string): string {

    return input.specPath ? path.join(input.specPath, file) : join(specDir, file);
}

/**
 * The reference files this one spec declared, as attachments.
 *
 * A bare name is a file in the spec folder; anything else is relative to
 * the workspace root, so a document the repository already owns is
 * pointed at rather than copied into every spec that reads it.
 *
 * A file that is not there is skipped and logged, not thrown. A spec
 * that names a file it does not have yet is a spec in progress, and
 * stopping the phase over it would make `spec.json` a thing to be afraid
 * of. The log line is how the person finds out, because the alternative
 * is a phase that quietly ran without the contract it was pointed at.
 *
 * The names are the file stems, and the clause each carries is the
 * author's own `desc` - nothing here could say what `contract.md` is.
 */
export async function specAttachments(
    input: PhaseInput,
    registry: StyleRegistry
): Promise<Attachment[]> {

    if (!input.specJson?.trim())
        return [];

    const declared = parseSpecJson(input.specJson).attachments;

    const found: Attachment[] = [];

    for (const one of declared) {

        const missing = (why: string) =>
            logger.warning(
                `${SPEC_FILE} in '${input.specDir}' attaches '${one.file}', ${why}. `
                + `Stage '${input.stageId}' runs without it.`);

        // A bare name is the spec's own file, and `contents` already says
        // what the folder holds - no second look at the disk.
        if (!one.file.includes("/")) {

            if (!input.specPath)
                continue;

            if (!input.contents.includes(one.file)) {
                missing("which is not in the spec folder");
                continue;
            }

            found.push({ name: stem(one.file), path: path.join(input.specPath, one.file), desc: one.desc });
            continue;
        }

        const path_ = registry.templatePath(one.file);

        if (!path_ || await registry.template(one.file) === undefined) {
            missing("which is not in the workspace");
            continue;
        }

        found.push({ name: stem(one.file), path: path_, desc: one.desc });
    }

    return found;
}

/**
 * The phase's instruction files, as attachments.
 *
 * A style's own prompt is resolved through the registry so an overriding
 * copy wins the path as well as the text - attaching a built-in that a
 * workspace file shadows would run the phase on instructions nobody
 * could find. A repository's own is not the registry's to resolve by
 * precedence: there is one copy, and the stage named where it is.
 *
 * Skipped silently when the file access has no paths to give, which is
 * an in-memory registry in a test rather than anything a user meets.
 */
export async function instructionFiles(
    registry: StyleRegistry,
    styleId: string,
    named: Named[]
): Promise<{ name: string; path: string }[]> {

    const files: { name: string; path: string }[] = [];

    for (const [name, template] of named) {

        const resolved = !template
            ? undefined
            : template.root === "repo"
                ? registry.templatePath(template.path)
                : await registry.pathOf(styleId, template.path);

        if (resolved)
            files.push({ name, path: resolved });
    }

    return files;
}

/** An attachment as the stage declared it, under the name the prompt will call it. */
export type Named = [string, StageFile | undefined];

/**
 * One file on its way to the model, while the prompt is still being
 * built.
 *
 * `desc` is here and not on {@link PhaseRequest.attachments} because it
 * is wording: only `spec.json` can supply it, and only the prompt's
 * `## Attached` list reads it.
 */
export interface Attachment {

    name: string;

    path: string;

    desc?: string;
}

/**
 * Every file a phase attached - the stage's own and the style's - is on
 * disk, or the error naming the one that is not.
 *
 * Fatal, and deliberately unlike the silent skip above it. That skip
 * costs nothing, because a phase without its instruction file fails on
 * the next line anyway. A missing attachment fails nowhere: the phase
 * runs, writes a plausible document, and the team that pointed at their
 * API contract never learns the model was not shown it.
 *
 * `templatePath` builds a path without touching the disk, so existence
 * is a separate question and this is where it gets asked.
 */
export async function requireAttachments(
    registry: StyleRegistry,
    styleId: string,
    stageId: string,
    declared: StageFile[]
): Promise<void> {

    for (const one of declared)
        if (await registry.template(one.path) === undefined)
            throw new Error(
                `Stage '${stageId}' of style '${styleId}' attaches '${one.path}', which is not in the `
                + "repository. Add the file, or drop it from the stage's 'attachments:' or the style's own.");
}
