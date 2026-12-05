import { IMPLEMENT, instructionsFile, IDEA, NativeTool, quoted, Stage } from "../../model/style";
import type { StageOverride } from "./stages";
import { firstDuplicate, required, stringList } from "../parseStyle";

/*
 * Every stage made complete, the gate a spec type implies, the stage order, and spec types read from the file.
 */

/**
 * Every stage this style has, complete. The defaults land here, once,
 * so nothing downstream ever meets a half-declared stage.
 */
export function materialize(
    pool: Map<string, StageOverride>,
    order: string[],
    styleId: string,
    native: NativeTool | undefined
): Stage[] {

    const orphans = [...pool.keys()].filter(id => !order.includes(id));

    if (orphans.length)
        throw new Error(
            `Style '${styleId}' declares ${quoted(orphans)}, which no spec type visits. `
            + `Add ${orphans.length === 1 ? "it" : "them"} to a spec type's 'stages:' list, or remove `
            + `${orphans.length === 1 ? "it" : "them"}.`);

    return order.map(id => {

        const written = pool.get(id);

        return {
            id,

            label: written?.label ?? id,

            // No default: undefined means the style has no opinion, and
            // the document declares its own ids the grammar's own way.
            prefix: written?.prefix,

            produces: written?.produces ?? (id === IMPLEMENT ? [] : [`${id}.md`]),

            // Neither gate gets a default. Nothing runs the input gate,
            // and the output gate's prompt depends on the stage before
            // it, which is a fact about a spec type, so `pipeline`
            // derives it. A native stage runs its command, not a file.
            instructions: written?.instructions
                ?? (native || id === IDEA || id === IMPLEMENT
                    ? undefined
                    : { root: "style", path: instructionsFile(id) }),

            // No default for any of these: undefined means the style has
            // no opinion - settings are in charge of `ai`, and the
            // built-in sentences of `presets`.
            attachments: written?.attachments,
            ai: written?.ai,
            presets: written?.presets,

            // Only ever true - false is the same as unsaid.
            actionable: written?.actionable ? true : undefined,

            // Native styles only - refused on any other by `parseOverride`.
            ...(written?.command ? { command: written.command } : {}),
            ...(written?.revise ? { revise: written.revise } : {})
        };
    });
}

/**
 * The output gate a spec type never wrote, added after its actionable
 * last stage - the way `idea` is added in front of every pipeline.
 *
 * A stage marked `actionable` is where the implementation is started
 * from, so a spec type ending in it ends in code, and the gate that
 * runs that code is implied. Listing `implement` as well is refused:
 * the two are one thing said twice, and the second would draw a phase
 * the first exists to remove. An actionable stage anywhere but last is
 * refused too - the gate after it would make the rest unreachable.
 */
export function withImpliedGate(shapes: SpecTypeShape[], pool: Map<string, StageOverride>, styleId: string): SpecTypeShape[] {

    return shapes.map(shape => {

        const named = `Spec type '${shape.id}' of style '${styleId}'`;

        const actionable = shape.stages.filter(id => pool.get(id)?.actionable);

        if (!actionable.length)
            return shape;

        if (actionable.length > 1)
            throw new Error(
                `${named} visits ${quoted(actionable)}, which are all 'actionable'. One stage per pipeline `
                + "starts the implementation; the rest are plain documents.");

        const [stage] = actionable;

        if (shape.stages.includes(IMPLEMENT))
            throw new Error(
                `${named} lists '${IMPLEMENT}' and visits '${stage}', which is 'actionable'. An actionable stage `
                + "runs the implementation itself, so the output gate is implied - list one or the other.");

        if (shape.stages[shape.stages.length - 1] !== stage)
            throw new Error(
                `${named} visits '${stage}' before the end, and it is 'actionable'. The implementation is started `
                + "from it, so it is the last drafting phase - move it last, or drop the key.");

        return { ...shape, stages: [...shape.stages, IMPLEMENT] };
    });
}

/**
 * The order every stage is materialized in: `idea`, the middles in
 * the order the spec types first name them, then `implement` - only if
 * some spec type actually visits it, by listing it or by ending in an
 * actionable stage. A style no spec type ends in code gets no
 * `implement` stage in its pool at all. A native style gets no `idea`.
 */
export function stageOrder(specTypes: SpecTypeShape[], native: NativeTool | undefined): string[] {

    const middles: string[] = [];
    let implemented = false;

    for (const specType of specTypes)
        for (const id of specType.stages)
            if (id === IMPLEMENT)
                implemented = true;
            else if (!middles.includes(id))
                middles.push(id);

    const opening = native ? [] : [IDEA];

    return implemented ? [...opening, ...middles, IMPLEMENT] : [...opening, ...middles];
}

/** What a spec type says in the file: an id, a label, and the middle of its pipeline. */
export interface SpecTypeShape {

    id: string;

    label: string;

    stages: string[];
}

export function parseSpecTypeShapes(source: unknown, styleId: string): SpecTypeShape[] {

    if (!Array.isArray(source) || source.length === 0)
        throw new Error(
            `Style '${styleId}' has no 'specTypes:' - a style offers at least one kind of spec, and the list `
            + "is what ＋ New Spec shows.");

    const specTypes = source.map((entry, index) => parseSpecTypeShape(entry, styleId, index));

    const duplicate = firstDuplicate(specTypes.map(specType => specType.id));

    if (duplicate)
        throw new Error(`Style '${styleId}' declares spec type '${duplicate}' twice.`);

    return specTypes;
}

export function parseSpecTypeShape(source: any, styleId: string, index: number): SpecTypeShape {

    const where = `Style '${styleId}' spec type ${index + 1}`;

    if (!source || typeof source !== "object")
        throw new Error(`${where} is not a mapping.`);

    const id = required(source.id, "id", where);
    const named = `Spec type '${id}' of style '${styleId}'`;
    const ids = stringList(source.stages, named, "stages");

    if (ids.length === 0)
        throw new Error(
            `${named} lists no stages - the list is the drafting phases between the gates, so an empty one `
            + "is a process that takes the ask in and hands it straight back out.");

    // `idea` is added by the parser. Listing it could only go wrong: a
    // second one.
    if (ids.includes(IDEA))
        throw new Error(
            `${named} lists '${IDEA}'. The input gate opens every pipeline on its own - `
            + "list only the drafting phases (and 'implement' last, if this process ends in code).");

    // `implement` is not added by the parser - a spec type opts in by
    // naming it itself. But it is still terminal: listed anywhere but
    // last, the stages after it could never be reached.
    const implementAt = ids.indexOf(IMPLEMENT);

    if (implementAt >= 0 && implementAt !== ids.length - 1)
        throw new Error(
            `${named} lists '${IMPLEMENT}' before the end. The output gate is terminal - a spec type `
            + "visits it last, or not at all.");

    const duplicate = firstDuplicate(ids);

    if (duplicate)
        throw new Error(
            `${named} visits '${duplicate}' twice - a stage is satisfied by its artifacts, so it cannot `
            + "run again in one pipeline.");

    return { id, label: required(source.label, "label", where), stages: ids };
}
