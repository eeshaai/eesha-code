import * as fs from "fs";
import * as path from "path";
import { Defaults, Sources } from "../../sdd/config/sddConfig";
import { ejectedText, ejectPreview, ejectStyle, styleIds } from "../../sdd/panel/ejectStyle";
import { createNativeFolder, createSpec, nativeOffers, pointerFor, sourceLabel, specNameProblem, specTypeOffers, takenSpecNames, type Pointer } from "../../sdd/panel/newSpec";
import { WRITE_FROM, writeStyleMessage } from "../../sdd/panel/writeStyle";
import { pipeline, type Stage, type Style } from "../../sdd/model/style";
import { GRAMMAR_FILE } from "../../sdd/phase/grammar";
import { STYLE_FILE } from "../../sdd/registry/StyleRegistry";
import { SddCore } from "../../sdd/SddCore";
import { type SddPlace } from "../ServerSddHost";
import { type CopyStyleAsk, type CopyStyleOffers, type NewSpecAnswer, type NewSpecAsk, type NewSpecOffers, type StyleCheck, type WriteStyleAnswer, type WriteStyleAsk } from "../protocol";
import { editSettingsJson } from "../settingsPage";
import { coreOf, pendingKey, placeProblem, stylesFoldersOf, tagSpec, type SddSpecs } from "../sddSpecs";

/*
 * New spec and styles: what the windows offer, writing a new spec, and copying, writing, checking and offering a style.
 */

/** What the New spec window offers in this workspace. */
export async function offers(sddSpecs: SddSpecs, place: SddPlace): Promise<NewSpecOffers> {

    const core = await coreOf(sddSpecs.server, place);
    const { styles, offers, broken } = await specTypeOffers(core);

    return {
        types: offers.map(one => ({ label: one.label, ...one.id })),
        broken,
        sources: Sources.map(id => ({ id, label: sourceLabel(id) })),
        ...(core.config.source ? { source: core.config.source } : {}),
        roots: Object.fromEntries(styles.map(style => [style.id, core.specRootOf(style)])),
        taken: [...await takenSpecNames(core)],
        native: (await nativeOffers(core)).map(({ style, problem }) => ({
            id: style.id,
            label: style.name,
            types: style.specTypes.map(type => ({
                id: type.id,
                label: type.label,
                detail: style.native === "kiro"
                    ? `Makes the spec folder and starts ${firstPhase(style, type.id).label} in Kiro with your description. A new Kiro chat for each phase after.`
                    : "Opens a chat with /speckit.specify and your description in the box. Press Send there - Spec Kit names the folder and the branch."
            })),
            root: core.specRootOf(style),
            ...(problem ? { problem } : {})
        }))
    };
}

/** The phase a spec of this kind starts with. */
function firstPhase(style: Style, specTypeId: string): Stage {

    return pipeline(style, specTypeId)[0]!;
}

/**
 * Writes a new spec's folder and idea.md, with no AI - New Spec.
 * Answers its name, or why not.
 */
export async function create(sddSpecs: SddSpecs, ask: Partial<NewSpecAsk>): Promise<NewSpecAnswer> {

    const place = sddSpecs.placeAt(ask.workspace, ask.folder);

    if (!place)
        return { problem: placeProblem(ask.folder) };

    const core = await coreOf(sddSpecs.server, place);

    const native = (await nativeOffers(core)).find(one => one.style.id === ask.styleId);

    if (native)
        return createNative(sddSpecs, place, core, native, ask);

    const { styles } = await specTypeOffers(core);

    const style = styles.find(one => one.id === ask.styleId);
    const specType = style?.specTypes.find(one => one.id === ask.specTypeId);

    if (!style || !specType)
        return { problem: "Pick what kind of spec this is." };

    const source = core.config.source ?? ask.source;

    if (typeof source !== "string" || !(Sources as readonly string[]).includes(source))
        return { problem: "Pick where the spec starts from." };

    const name = typeof ask.name === "string" ? ask.name.trim() : "";
    const problem = specNameProblem(name, await takenSpecNames(core));

    if (problem)
        return { problem };

    const pointer = pointerOf(source, ask);

    if ("problem" in pointer)
        return pointer;

    await createSpec(core, style, { name, specTypeId: specType.id, source, pointer });
    await tagSpec(sddSpecs.server.store, place, name);

    sddSpecs.server.toAll({ type: "eesha.specsChanged" });

    return { name };
}

/**
 * New spec for Kiro or Spec Kit. Kiro: the folder, and the first phase
 * of the kind picked - Requirements, or Bug analysis for a bug fix -
 * started with the description once the spec's page opens. Spec
 * Kit: a chat with `/speckit.specify` and the description in the
 * box - its script picks the folder name and makes the branch.
 */
export async function createNative(sddSpecs: SddSpecs, 
        place: SddPlace,
        core: SddCore,
        native: Awaited<ReturnType<typeof nativeOffers>>[number],
        ask: Partial<NewSpecAsk>): Promise<NewSpecAnswer> {

    if (native.problem)
        return { problem: native.problem };

    const description = typeof ask.text === "string" ? ask.text.trim() : "";

    if (!description)
        return { problem: "Say what the spec is about - it is sent with the first command." };

    if (native.style.native === "speckit")
        return { chat: { folder: place.mainFolder, workspace: place.key, text: `/speckit.specify ${description}` } };

    // No kind sent means the first one.
    const specType = ask.specTypeId
        ? native.style.specTypes.find(one => one.id === ask.specTypeId)
        : native.style.specTypes[0];

    if (!specType)
        return { problem: "Pick what kind of spec this is." };

    const name = typeof ask.name === "string" ? ask.name.trim() : "";
    const problem = specNameProblem(name, await takenSpecNames(core));

    if (problem)
        return { problem };

    await createNativeFolder(core, native.style, name, specType.id);
    await tagSpec(sddSpecs.server.store, place, name);

    sddSpecs.pendingStarts.set(pendingKey(place, name), { stageId: firstPhase(native.style, specType.id).id, note: description });

    sddSpecs.server.toAll({ type: "eesha.specsChanged" });

    return { name };
}

/** What the Copy a style window offers in this workspace. */
export async function copyOffers(sddSpecs: SddSpecs, place: SddPlace): Promise<CopyStyleOffers> {

    const folders = stylesFoldersOf(sddSpecs.server, place);

    const styles = await Promise.all((await styleIds(folders.builtin)).map(async id => ({ id, ...await ejectPreview(folders, id) })));

    return {
        styles,
        // The workspace first, so the copy goes into git with the
        // specs and the team gets it.
        places: [
            { id: "workspace", label: "This workspace", folder: folders.workspace!, detail: "Lives beside the specs, so it goes into git and the team gets it." },
            { id: "profile", label: "My profile", folder: folders.profile, detail: "On this machine only, for every workspace." }
        ]
    };
}

/** Copies a built-in style as a new style. Answers what was done, or why not. */
export async function copyStyle(sddSpecs: SddSpecs, ask: Partial<CopyStyleAsk>): Promise<{ text: string } | { problem: string }> {

    const place = sddSpecs.placeAt(ask.workspace);

    if (!place)
        return { problem: "That workspace is not here any more. Reload the page." };

    const folders = stylesFoldersOf(sddSpecs.server, place);

    if (typeof ask.styleId !== "string" || !(await styleIds(folders.builtin)).includes(ask.styleId))
        return { problem: "Pick the built-in style to copy." };

    if (ask.place !== "workspace" && ask.place !== "profile")
        return { problem: "Pick where the copy goes." };

    try {

        const done = await ejectStyle(folders, ask.styleId, ask.place === "workspace" ? folders.workspace! : folders.profile, typeof ask.name === "string" ? ask.name : "");

        sddSpecs.server.toAll({ type: "eesha.specsChanged" });

        return { text: ejectedText(done) };

    } catch (error) {

        return { problem: (error as Error).message };
    }
}

/**
 * Write a style with AI: copies the built-in Custom style under the
 * name typed, then answers the chat that changes it - its folder, the
 * message for its box, the files to attach - and the style it writes.
 * Nothing is sent: the person reads the message and presses Send.
 */
export async function writeStyle(sddSpecs: SddSpecs, ask: Partial<WriteStyleAsk>): Promise<WriteStyleAnswer> {

    const place = sddSpecs.placeAt(ask.workspace);

    if (!place)
        return { problem: "That workspace is not here any more. Reload the page." };

    if (ask.place !== "workspace" && ask.place !== "profile")
        return { problem: "Pick where the style goes." };

    const want = typeof ask.text === "string" ? ask.text.trim() : "";

    if (!want)
        return { problem: "Say what the style should do." };

    const folders = stylesFoldersOf(sddSpecs.server, place);
    const stylesRoot = ask.place === "workspace" ? folders.workspace! : folders.profile;

    let done: Awaited<ReturnType<typeof ejectStyle>>;

    try {

        done = await ejectStyle(folders, WRITE_FROM, stylesRoot, typeof ask.name === "string" ? ask.name : "");

    } catch (error) {

        return { problem: (error as Error).message };
    }

    sddSpecs.server.toAll({ type: "eesha.specsChanged" });

    // A chat writes only inside its own folders. A workspace style is
    // inside the workspace, so its chat is a chat of the workspace. A
    // profile style is in no workspace, so its chat runs on the
    // profile's styles folder, which holds the grammar and the rules too.
    const inWorkspace = ask.place === "workspace";
    const chatFolder = inWorkspace ? place.mainFolder : stylesRoot;
    const grammar = path.join(stylesRoot, GRAMMAR_FILE);

    const files = [path.join(done.targetRoot, STYLE_FILE), done.schemaTo, fs.existsSync(grammar) ? grammar : undefined]
        .filter((one): one is string => one !== undefined);

    const seen = path.relative(chatFolder, done.targetRoot).split(path.sep).join("/") + "/";

    return {
        chat: {
            folder: chatFolder,
            ...(inWorkspace ? { workspace: place.key } : {}),
            text: writeStyleMessage(seen, want, done.schemaTo !== undefined),
            files
        },
        style: { id: done.newId, folder: done.targetRoot, workspace: place.key }
    };
}

/**
 * Loads one style the way New spec loads it, freshly from disk: each
 * kind of spec with its phases in order, and whether New spec offers
 * it - or why it does not load.
 */
export async function checkStyle(sddSpecs: SddSpecs, place: SddPlace, id: string): Promise<StyleCheck> {

    const core = await coreOf(sddSpecs.server, place);

    try {

        const style = await core.registry.load(id);

        const labelOf = (stage: string) => style.stages.find(one => one.id === stage)?.label ?? stage;

        return {
            loads: true,
            name: style.name,
            types: style.specTypes.map(type => ({ label: type.label, phases: type.stages.map(labelOf) })),
            offered: core.config.styles.includes(id)
        };

    } catch (error) {

        return { loads: false, problem: (error as Error).message };
    }
}

/**
 * Adds a style to `sdd.styles` in settings.json, so New spec offers
 * it. Only a style that loads: a broken one would only show New spec
 * an error. With no `sdd.styles` yet, the built-in default stays in
 * the list beside it.
 */
export async function offerStyle(sddSpecs: SddSpecs, place: SddPlace, id: string): Promise<{ ok: true } | { problem: string }> {

    const check = await checkStyle(sddSpecs, place, id);

    if (!check.loads)
        return { problem: `Style '${id}' does not load: ${check.problem}` };

    const done = await editSettingsJson(json => {

        const sdd = json.sdd ?? {};

        if (typeof sdd !== "object" || Array.isArray(sdd))
            return "'sdd' in settings.json is not an object. Fix settings.json first.";

        const styles = (sdd as Record<string, unknown>).styles ?? Defaults.styles;

        if (!Array.isArray(styles))
            return "'sdd.styles' in settings.json is not a list. Fix settings.json first.";

        if (!styles.includes(id))
            json.sdd = { ...sdd, styles: [...styles, id] };

        return undefined;
    });

    if ("problem" in done)
        return done;

    sddSpecs.server.toAll({ type: "eesha.specsChanged" });

    return { ok: true };
}

/** What the source needs pointing at, from the window's answers for New Spec. */
export function pointerOf(source: string, ask: Partial<NewSpecAsk>): Pointer | { problem: string } {

    const text = typeof ask.text === "string" ? ask.text.trim() : "";

    if (source === "ado" || source === "gh") {

        if (!text)
            return { problem: source === "ado" ? "Type the work item id, or paste its link." : "Type the issue number, or paste its link." };

        return pointerFor(text);
    }

    if (source === "file") {

        const files = Array.isArray(ask.files) ? ask.files.filter((one): one is string => typeof one === "string" && one.trim() !== "").map(one => one.trim()) : [];

        if (!files.length)
            return { problem: "Name at least one file with the ask, as a full path." };

        for (const file of files) {

            if (!path.isAbsolute(file))
                return { problem: `Not a full path: ${file}` };

            try {

                if (!fs.statSync(file).isFile())
                    return { problem: `Not a file: ${file}` };

            } catch {

                return { problem: `No such file: ${file}` };
            }
        }

        return { files };
    }

    // An empty line is allowed: idea.md then says nothing was recorded.
    return { description: text || undefined };
}
