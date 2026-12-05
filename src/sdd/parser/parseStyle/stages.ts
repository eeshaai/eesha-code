import { workspacePath } from "../../model/repoPath";
import { IMPLEMENT, IDEA, NativeTool, Stage } from "../../model/style";
import { parseAi, parseAttachmentList, parsePresets, required, stringList } from "../parseStyle";

/*
 * The stage entries a style wrote, and each one read and checked.
 */

/** A stage entry as written: an id, plus only what differs from the default. */
export interface StageOverride extends Partial<Stage> {

    id: string;
}

/**
 * The stage entries a style wrote. `stages:` holds exceptions, not the
 * pipeline: a stage's id already says it writes `<id>.md` and runs
 * `instructions/<id>.md`, so this list is optional and usually absent.
 */
export function parsePool(
    source: unknown,
    styleId: string,
    workspaceFolder: string | undefined,
    native: NativeTool | undefined
): Map<string, StageOverride> {

    if (source === undefined || source === null)
        return new Map();

    if (!Array.isArray(source))
        throw new Error(
            `Style '${styleId}' has a 'stages:' that is not a list. It holds one entry per stage that `
            + "differs from the default, and may be left out entirely.");

    const pool = new Map<string, StageOverride>();

    source.forEach((entry, index) => {

        const stage = parseOverride(entry, styleId, index, workspaceFolder, native);

        if (pool.has(stage.id))
            throw new Error(
                `Style '${styleId}' declares stage '${stage.id}' twice. Stage ids name sessions and format `
                + "entries, so they must be unique.");

        pool.set(stage.id, stage);
    });

    return pool;
}

export function parseOverride(
    source: any,
    styleId: string,
    index: number,
    workspaceFolder: string | undefined,
    native: NativeTool | undefined
): StageOverride {

    const where = `Style '${styleId}' stage ${index + 1}`;

    if (!source || typeof source !== "object")
        throw new Error(`${where} is not a mapping.`);

    const id = required(source.id, "id", where);
    const named = `${where} ('${id}')`;

    const stage: StageOverride = { id };

    if (source.label !== undefined && source.label !== null)
        stage.label = required(source.label, "label", named);

    for (const key of ["command", "revise"] as const) {

        if (source[key] === undefined || source[key] === null)
            continue;

        // An Eesha phase sends a prompt file with the instructions
        // attached. A message of the stage's own would replace all of it.
        if (!native)
            throw new Error(
                `${named} declares '${key}:', which only a native style sends (one with 'native: kiro' or `
                + "'native: speckit'). An Eesha style's phases send its prompts/ files. Remove it.");

        stage[key] = required(source[key], key, named);
    }

    // A native phase sends its command and nothing else, so nothing
    // would ever read these.
    if (native)
        for (const key of ["instructions", "attachments"] as const)
            if (source[key] !== undefined && source[key] !== null)
                throw new Error(
                    `${named} declares '${key}:', but style '${styleId}' is 'native: ${native}'. A native `
                    + "phase sends only its 'command:', so nothing would open it. Remove it.");

    if (source.prefix !== undefined && source.prefix !== null) {

        // Neither gate writes a numbered document - the same reason
        // `produces` is refused on the output gate, and `instructions` is
        // refused on the input gate.
        if (id === IDEA || id === IMPLEMENT)
            throw new Error(
                `${named} is a gate and declares 'prefix:'. Gates write no numbered document, so there is `
                + "nothing for a citation prefix to name. Remove it.");

        const prefix = required(source.prefix, "prefix", named);

        if (!/^[A-Z][A-Za-z0-9]*$/.test(prefix))
            throw new Error(
                `${named} declares 'prefix: ${prefix}', which is not an uppercase letter followed by `
                + "letters and digits. It is written straight into an id with a hyphen and a number after "
                + "it - 'Req' becomes 'Req-3' - so anything else would read as a broken id.");

        // A single letter is legal in an id but tells a reader nothing -
        // `F-1` could be a feature, a finding or a fix.
        if (prefix.length < 2)
            throw new Error(
                `${named} declares 'prefix: ${prefix}', which is one character. Use at least two - `
                + "'FT' or 'Feat', not 'F' - so a citation like 'FT-1' says what it points at.");

        stage.prefix = prefix;
    }

    if (source.produces !== undefined && source.produces !== null) {

        // An output gate with an artifact would be satisfied the moment
        // the file appeared, and the pipeline would carry on past it.
        if (id === IMPLEMENT)
            throw new Error(
                `${named} is the output gate and declares 'produces' - it is terminal, so it produces `
                + "nothing. The work leaves the documents there and git is its record.");

        stage.produces = stringList(source.produces, named, "produces");

        if (stage.produces.length === 0)
            throw new Error(
                `${named} declares an empty 'produces'. A phase that writes no document can never complete, `
                + "so the walk would run it on every pass forever.");
    }

    if (source.instructions !== undefined && source.instructions !== null) {

        // Nothing runs the input gate, so instructions there would never
        // be read.
        if (id === IDEA)
            throw new Error(
                `${named} is the input gate and names instructions. It runs no model - ＋ New Spec writes its `
                + "document itself - so instructions there would never be read. Remove it.");

        stage.instructions = {
            root: "repo",
            path: workspacePath(
                required(source.instructions, "instructions", named), named, "instructions", workspaceFolder)
        };
    }

    if (source.attachments !== undefined && source.attachments !== null) {

        // Same reason as `instructions:`.
        if (id === IDEA)
            throw new Error(
                `${named} is the input gate and names attachments. It runs no model - ＋ New Spec writes `
                + "its document itself - so nothing would ever open them. Remove them.");

        stage.attachments = parseAttachmentList(source.attachments, named, workspaceFolder);
    }

    if (source.ai !== undefined && source.ai !== null) {

        // Same reason as `instructions:`.
        if (id === IDEA)
            throw new Error(
                `${named} is the input gate and declares 'ai:'. It runs no model - New Spec writes its `
                + "document itself - so there is nothing for these settings to apply to. Remove them.");

        stage.ai = parseAi(source.ai, named);
    }

    if (source.actionable !== undefined && source.actionable !== null) {

        if (id === IDEA || id === IMPLEMENT)
            throw new Error(
                `${named} is a gate and declares 'actionable:'. The key marks the drafting stage whose document `
                + "the implementation is started from - a gate has no document. Remove it.");

        if (source.actionable !== true && source.actionable !== false)
            throw new Error(`${named} has an 'actionable:' that is not true or false.`);

        stage.actionable = source.actionable;
    }

    if (source.presets !== undefined && source.presets !== null) {

        // Neither gate has a revise: nothing runs the input gate, and
        // the output gate writes no document to run again over.
        if (id === IDEA || id === IMPLEMENT)
            throw new Error(
                `${named} is a gate and declares 'presets:'. A preset is a starting sentence for revising `
                + "a document, and a gate writes none. Remove it.");

        stage.presets = parsePresets(source.presets, named);
    }

    return stage;
}
