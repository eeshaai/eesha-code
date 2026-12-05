import * as fs from "fs";
import * as path from "path";
import { DiscoveredSpec } from "../../discovery/discover";
import { isIdea, isTerminal, lockOf, NativeTool, Preset, Stage, StageFile, Style } from "../../model/style";
import { presetsFor } from "../../phase/presets";
import { hasContent } from "../../../core/loader/hasContent";
import { STYLES_DIR } from "../../registry/NodeStyleFiles";
import { SddCore, WORKFLOWS_DIR } from "../../SddCore";
import { revisableStages } from "../../state/pipelineState";
import { SpecStage, StageAi } from "../../../shared/runMessages";
import { sessionToContinue } from "../../../core/events/runEvents";
import { aiSourcesFor, StyleOrigin } from "../../config/sddConfig";
import { Scopes } from "../../registry/styleFiles";
import { unansweredIn, type SddController } from "../SddController";
import { freshCore, heldPick } from "./phaseChats";

/*
 * The stepper's chips, where a phase's instructions come from, and the workflows a plan row may run.
 */

/**
 * The stepper's chips.
 *
 * `artifact` and `prompt` are absolute, because the view hands both
 * straight to the host - a document to open, a prompt to read
 * before running the phase behind it.
 *
 * An implement stage carries no artifact, which is what makes the view
 * treat it as an execution phase and give it the implement lens
 * over the last document before it.
 *
 * @param stylePresets The style's own `presets:`, merged ahead of
 * each stage's. Absent when the style declares none, or when the
 * caller only wants the artifact paths.
 * @param styleAi The style's own top-level `ai:`, one rung of the
 * ladder the picker reports. Absent for the same reasons.
 * @param styleFrom Where the style's folder was found, which decides
 * where that rung sits against the two settings files.
 */
export async function stages(controller: SddController, 
        core: SddCore,
        spec: DiscoveredSpec,
        blockOnOpenQuestions: boolean,
        stylePresets?: Preset[],
        styleAi?: Record<string, unknown>,
        styleFrom?: StyleOrigin,
        native?: NativeTool): Promise<SpecStage[]> {

    // Kiro's runtime and mode, which beat the compose box's pick -
    // so the picker shows what the phase really runs on.
    const lock = (stage: Stage) => native
        ? lockOf({ native, ai: styleAi } as Style, stage)
        : undefined;

    if (!spec.state || !spec.detection.style)
        return [];

    const styleId = spec.detection.style;
    const specDir = spec.folder;
    const specType = spec.state.specType;

    // Read once for the whole list rather than per stage: this is a
    // file read, and there are as many stages as the style declares.
    const history = controller.events.read();

    // A started phase shows the runtime its conversation is on, not
    // what the files say now - see `heldPick`.
    const heldCores = new Map<string, SddCore>();

    for (const stage of spec.state.stages) {

        if (isIdea(stage.stage))
            continue;

        const now = aiSourcesFor(core.config, styleAi, stage.stage.ai, styleFrom, lock(stage.stage)).provider;
        const held = heldPick(controller, stage.stage.id, now, history);

        if (held)
            heldCores.set(stage.stage.id, await freshCore(controller, held));
    }

    // Learned here rather than hardcoded at the one place that reads
    // it: a style is free to call its terminal stage whatever it
    // likes, and the log bucket has to match what the chips are.
    //
    // The output gate, asked as a question rather than matched on a
    // stage id - a style is free to call it whatever it likes.
    controller.implementStage =
        spec.state.stages.find(stage => isTerminal(stage.stage))?.stage.id ?? controller.implementStage;

    // The phases Revise is offered on, decided in SDD core - the
    // rule is about the style's pipeline, and `hasContent` is the
    // same test the chips tick on, so the two cannot disagree.
    const revisable = new Set(revisableStages(
        spec.state.stages, artifact => hasContent(path.join(specDir, artifact)))
        .map(stage => stage.id));

    return spec.state.stages.map((stage, index, all) => {

        const artifact = stage.stage.produces[0]
            ? path.join(specDir, stage.stage.produces[0])
            : undefined;

        // The output gate after an actionable stage is not a phase
        // anyone visits: the plan's own page starts the work. Still
        // sent - it is where the chats are filed - but marked, so
        // the rail leaves it out.
        const hidden = isTerminal(stage.stage) && all[index - 1]?.stage.actionable === true;

        return {
            name: stage.stage.id,

            ...(stage.stage.actionable ? { actionable: true } : {}),

            ...(hidden ? { hidden: true } : {}),

            // Only when it differs. A label equal to the id is a
            // field on every chip saying nothing.
            label: stage.stage.label === stage.stage.id ? undefined : stage.stage.label,
            prefix: stage.stage.prefix,
            artifact,
            // `hasContent`, not `existsSync`: an empty document is
            // an unwritten one - the chip must offer Start, not tick.
            exists: artifact ? hasContent(artifact) : undefined,
            // The input gate has none - nothing runs it, so there is
            // no instructions file for the panel to point at.
            prompt: stage.stage.instructions
                ? instructionPath(controller, core, styleId, stage.stage.instructions)
                : undefined,

            revisable: revisable.has(stage.stage.id) ? true : undefined,
            sessionId: sessionToContinue(history, stage.stage.id, undefined),

            // The input gate is exempt: nothing runs it, so its
            // document has no questions of its own. Everything else
            // that wrote a document is read - see
            // `documents/openQuestions.ts`.
            openQuestions: blockOnOpenQuestions && artifact && !isIdea(stage.stage)
                ? unansweredIn(artifact)
                : undefined,

            // Only where a revise can happen - neither gate. The
            // facts are the same ones `SddCore.phase` hands
            // `assemble`, so `${{ spec.dir }}` in a preset reads
            // the way it does in an attachment.
            presets: !isIdea(stage.stage) && !isTerminal(stage.stage)
                ? presetsFor(
                    { presets: stylePresets },
                    stage.stage,
                    {
                        specDir: spec.path,
                        specPath: spec.folder,
                        specType,
                        stageId: stage.stage.id
                    },
                    `Style '${styleId}' stage '${stage.stage.id}' presets`)
                : undefined,

            // What this phase would run on if started now, and who
            // said so - the picker's label. Not on the input gate,
            // which runs nothing.
            ai: !isIdea(stage.stage)
                ? aiSourcesFor((heldCores.get(stage.stage.id) ?? core).config, styleAi, stage.stage.ai, styleFrom, lock(stage.stage)) satisfies StageAi
                : undefined
        };
    });
}

/**
 * Where a phase's instructions resolved to.
 *
 * A repository's own file is where the stage said it is - one copy,
 * no scope ladder. A style's own prompt is the highest scope
 * holding it, mirroring how the registry picks the text, so the
 * file the panel opens for editing is the file the phase will
 * actually be given rather than the built-in it shadows.
 *
 * Missing is undefined rather than an error: assembly refuses the
 * phase with the path in the message, which says more than a chip
 * that opens nothing.
 */
export function instructionPath(controller: SddController, core: SddCore, styleId: string, template: StageFile): string | undefined {

    if (template.root === "repo") {

        const owned = path.join(controller.workspace, ...template.path.split("/"));

        return fs.existsSync(owned) ? owned : undefined;
    }

    const roots: Record<string, string | undefined> = {
        builtin: path.join(core.paths.resources, STYLES_DIR),
        profile: core.paths.home ? path.join(core.paths.home, WORKFLOWS_DIR, STYLES_DIR) : undefined,
        workspace: path.join(controller.workspace, WORKFLOWS_DIR, STYLES_DIR)
    };

    for (const scope of [...Scopes].reverse()) {

        const root = roots[scope];
        const file = root && path.join(root, styleId, ...template.path.split("/"));

        if (file && fs.existsSync(file))
            return file;
    }

    return undefined;
}

/**
 * The names a plan row's `Run:` line may use: every `.yml`/`.yaml`
 * under `workflows/`, sub-folders included, as its path without the
 * extension - `story-start`, `ado/release`.
 */
export function workflowNames(controller: SddController): string[] {

    const names: string[] = [];

    const walk = (dir: string, prefix: string) => {

        let entries: fs.Dirent[];

        try {

            entries = fs.readdirSync(dir, { withFileTypes: true });

        } catch {

            return;
        }

        for (const entry of entries)
            if (entry.isDirectory())
                walk(path.join(dir, entry.name), `${prefix}${entry.name}/`);
            else if (/.ya?ml$/i.test(entry.name))
                names.push(prefix + entry.name.replace(/.ya?ml$/i, ""));
    };

    walk(controller.workflowsDir, "");

    return names.sort();
}

/** The file a `Run:` name resolves to, or nothing. */
export function workflowFile(controller: SddController, name: string): string | undefined {

    for (const extension of [".yml", ".yaml"]) {

        const candidate = path.join(controller.workflowsDir, ...name.split("/")) + extension;

        if (fs.existsSync(candidate))
            return candidate;
    }

    return undefined;
}
