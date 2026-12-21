import * as fs from "fs";
import * as path from "path";
import { specEventsPath } from "../../core/events/eventFile";
import { parseEvents, sessionRuns } from "../../core/events/runEvents";
import { logger } from "../../core/logging/logger";
import { listSpecs, specRow } from "../../sdd/panel/specList";
import { aiSourcesFor } from "../../sdd/config/sddConfig";
import { IMPLEMENT, isIdea, isTerminal, lockOf, type Style } from "../../sdd/model/style";
import { pluginPages, type SddPlace } from "../ServerSddHost";
import { folderKey, mainFolderOf, type RecentSpecsView, type RecentSpecView, type SpecExplorerView, type SpecFolderView, type SpecOfFileView, type SpecListView, type SpecRowView, type SpecSessionView, type SpecSort, type SpecTreeRow, type SpecWidgetView, type Workspace, workFoldersOf, workspaceKey } from "../protocol";
import type { PlacedSpec } from "../sddPaths";
import { phasesOf, specWidget } from "../sddWidget";
import { readWorkspaces } from "../workspaces";
import { coreOf, inFolder, placeOf, specIsHere, type SddSpecs, works } from "../sddSpecs";
import { find } from "./tabs";

/*
 * Listing specs: the panel's list, the spec tree, recent specs, a spec's sessions, the phase chat widget and every spec in the folders.
 */

/**
 * The specs of a workspace, as the panel lists them: its own first,
 * then the ones made in other workspaces on its main folder. Each
 * group in the workspace's order - A to Z, or most recently changed.
 */
export async function list(sddSpecs: SddSpecs, place: SddPlace): Promise<SpecListView> {

    const sort = sddSpecs.sortOf(place);
    const core = await coreOf(sddSpecs.server, place);
    const { notes, specs } = await listSpecs(core, sort);
    const keys = new Set(readWorkspaces(sddSpecs.server.store).map(workspaceKey));

    const rows = specs.map((spec): SpecRowView => {

        const facts = specRow(spec);
        const live = find(sddSpecs, place, spec.name);

        return {
            name: spec.name,
            ...(spec.detection.style ? { style: spec.detection.style } : {}),
            ...(facts.phase ? { phase: facts.phase } : {}),
            ...(facts.progress ? { done: facts.progress.done, total: facts.progress.total } : {}),
            working: live !== undefined && works(live),
            waiting: live?.waiting === true,
            modified: spec.modified,
            ...(specIsHere(sddSpecs.server.store, place, spec.name, keys) ? {} : { elsewhere: true as const })
        };
    });

    // This workspace's own first; the sort keeps the order inside each.
    rows.sort((left, right) => Number(left.elsewhere === true) - Number(right.elsewhere === true));

    // An empty folder is the panel's own empty line, not a note.
    return { specs: rows, notes: notes.filter(note => note.kind !== "empty").map(note => note.text), sort };
}

/**
 * The spec list: every folder of the workspace, the main one
 * first, each with its specs (Eesha, Kiro and Spec Kit) and their
 * phases. A folder that cannot be read says why and the rest still
 * show.
 */
export async function explorer(sddSpecs: SddSpecs, place: SddPlace): Promise<SpecExplorerView> {

    const sort = sddSpecs.sortOf(place);
    const keys = new Set(readWorkspaces(sddSpecs.server.store).map(workspaceKey));

    const folders = await Promise.all(place.folders.map(async (folder): Promise<SpecFolderView> => {

        const main = folderKey(folder) === folderKey(place.mainFolder);

        try {

            return { folder, main, ...await tree(sddSpecs, main ? place : inFolder(place, folder), sort, keys, !main) };

        } catch (error) {

            return { folder, main, specs: [], notes: [], problem: (error as Error).message };
        }
    }));

    return { folders, sort };
}

/**
 * The start page's "Recent specs": the `count` specs most recently
 * changed, from every workspace that is not archived. Each spec is
 * listed once, under the workspace that made it - the same one whose
 * own page lists it. Many workspaces share folders (one per work
 * item), so each folder is read once. A folder that cannot be read is
 * left out: its workspace's own page says why.
 */
export async function recent(sddSpecs: SddSpecs, count: number): Promise<RecentSpecsView> {

    const all = readWorkspaces(sddSpecs.server.store);
    const keys = new Set(all.map(workspaceKey));

    // Each folder, with the open workspaces that have it.
    const byFolder = new Map<string, { folder: string; owners: Workspace[] }>();

    for (const workspace of all.filter(one => !one.archived))
        for (const folder of workFoldersOf(workspace)) {

            const known = byFolder.get(folderKey(folder));

            if (known)
                known.owners.push(workspace);
            else
                byFolder.set(folderKey(folder), { folder, owners: [workspace] });
        }

    const lists = await Promise.all([...byFolder.values()].map(async ({ folder, owners }): Promise<RecentSpecView[]> => {

        try {

            const core = await coreOf(sddSpecs.server, { key: "", mainFolder: folder, folders: [folder] });
            const { specs } = await listSpecs(core, "alpha");

            return specs.flatMap((spec): RecentSpecView[] => {

                const owner = owners.find(one => specIsHere(sddSpecs.server.store, { key: workspaceKey(one), mainFolder: folder }, spec.name, keys));

                if (!owner)
                    return [];

                // The owner's own spelling, so a running phase is found.
                const own = workFoldersOf(owner).find(one => folderKey(one) === folderKey(folder)) ?? folder;
                const main = folderKey(own) === folderKey(mainFolderOf(owner));
                const place = main ? placeOf(owner) : inFolder(placeOf(owner), own);
                const facts = specRow(spec);
                const live = find(sddSpecs, place, spec.name);

                return [{
                    name: spec.name,
                    ...(spec.detection.style ? { style: spec.detection.style } : {}),
                    ...(facts.phase ? { phase: facts.phase } : {}),
                    ...(facts.progress ? { done: facts.progress.done, total: facts.progress.total } : {}),
                    working: live !== undefined && works(live),
                    waiting: live?.waiting === true,
                    modified: spec.modified,
                    workspace: workspaceKey(owner),
                    ...(main ? {} : { folder: own })
                }];
            });

        } catch (error) {

            logger.warning(`Eesha Code: could not read the specs in ${folder} for the start page. ${(error as Error).message}`);

            return [];
        }
    }));

    const specs = lists.flat();

    specs.sort((left, right) => (right.modified ?? 0) - (left.modified ?? 0) || left.name.localeCompare(right.name));

    return { specs: specs.slice(0, count) };
}

/** One folder's specs for the spec list, this workspace's own first. `added`: not its main folder. */
export async function tree(sddSpecs: SddSpecs, place: SddPlace, sort: SpecSort, keys: ReadonlySet<string>, added = false): Promise<Pick<SpecFolderView, "specs" | "notes">> {

    const core = await coreOf(sddSpecs.server, place);
    const { notes, specs } = await listSpecs(core, sort);
    const native = new Map((await core.listStyles()).map(style => [style.id, style.native]));

    const rows = specs.map((spec): SpecTreeRow => {

        const facts = specRow(spec);
        const live = find(sddSpecs, place, spec.name);
        const kind = spec.detection.style ? native.get(spec.detection.style) : undefined;

        return {
            name: spec.name,
            ...(spec.detection.style ? { style: spec.detection.style } : {}),
            ...(facts.phase ? { phase: facts.phase } : {}),
            ...(facts.progress ? { done: facts.progress.done, total: facts.progress.total } : {}),
            working: live !== undefined && works(live),
            waiting: live?.waiting === true,
            modified: spec.modified,
            ...(specIsHere(sddSpecs.server.store, place, spec.name, keys, added) ? {} : { elsewhere: true as const }),
            ...(kind ? { native: kind } : {}),
            root: path.relative(place.mainFolder, path.dirname(spec.folder)).split(path.sep).join("/") || ".",
            phases: phasesOf(spec)
        };
    });

    rows.sort((left, right) => Number(left.elsewhere === true) - Number(right.elsewhere === true));

    return { specs: rows, notes: notes.filter(note => note.kind !== "empty").map(note => note.text) };
}

/**
 * Every session a spec's phases have had, oldest first, read from
 * the spec's history file - the same list the spec's page offers.
 * The execution phase's own name holds only the page's notes, so
 * only its chats (`implement@...`) are listed.
 */
export function sessions(sddSpecs: SddSpecs, place: SddPlace, spec: string): SpecSessionView[] {

    let text = "";

    try {

        text = fs.readFileSync(specEventsPath(place.mainFolder, spec), "utf8");

    } catch {

        // No history yet: no sessions.
    }

    return sessionRuns(parseEvents(text))
        .filter(run => run.ownerId !== IMPLEMENT)
        .map(run => ({
            ownerId: run.ownerId,
            iteration: run.iteration,
            current: run.current,
            at: run.at,
            ...(run.model ? { model: run.model } : {}),
            ...(run.status ? { status: run.status } : {}),
            ...(run.note ? { note: run.note } : {}),
            ...(run.chatId ? { chatId: run.chatId } : {})
        }));
}

/**
 * What the widget over a phase chat shows about its spec - see
 * `sddWidget.ts`. Read from disk; no controller is made for it.
 * Nothing: the spec is not in the folder.
 *
 * @param phase the chat's own phase, whose document is counted.
 */
export async function widget(sddSpecs: SddSpecs, place: SddPlace, name: string, phase?: string): Promise<SpecWidgetView | undefined> {

    const core = await coreOf(sddSpecs.server, place);
    const spec = (await core.specs()).find(one => one.name === name);

    if (!spec)
        return undefined;

    const live = find(sddSpecs, place, name);
    const style = (await core.listStyles()).find(one => one.id === spec.detection.style);

    // As the spec's own page works it out - see stages.ts in src/sdd/panel.
    const runtimes = Object.fromEntries((spec.state?.stages ?? []).filter(one => !isIdea(one.stage)).map(({ stage }) => [
        stage.id,
        aiSourcesFor(core.config, style?.ai, stage.ai, style?.scope, style?.native ? lockOf({ native: style.native, ai: style.ai } as Style, stage) : undefined).provider
    ]));

    return specWidget(spec, place.mainFolder, {
        runtimes,
        working: live !== undefined && works(live),
        waiting: live?.waiting === true,

        // `!== false`, as the spec's page reads it: a style that did
        // not load must not drop the check.
        blockOnOpenQuestions: style?.blockOnOpenQuestions !== false,
        pages: pluginPages(sddSpecs.server, place.folders, core.config.ai.uses)
    }, phase);
}

/**
 * Every spec in the workspace's folders, the main folder's first -
 * what `>spec` in a message box lists. A spec name found in two
 * folders is the first one's. A folder that cannot be read is left
 * out. Nothing: no workspace has this key.
 */
export async function placed(sddSpecs: SddSpecs, key: string): Promise<PlacedSpec[] | undefined> {

    const place = sddSpecs.placeAt(key);

    if (!place)
        return undefined;

    const found: PlacedSpec[] = [];

    for (const folder of place.folders) {

        const main = folderKey(folder) === folderKey(place.mainFolder);
        const here = main ? place : inFolder(place, folder);

        try {

            for (const spec of await (await coreOf(sddSpecs.server, here)).specs())
                if (!found.some(one => one.spec.name === spec.name))
                    found.push({ place: here, spec, ...(main ? {} : { folder }) });

        } catch (error) {

            logger.warning(`Eesha Code: could not read the specs in ${folder}. ${(error as Error).message}`);
        }
    }

    return found;
}

/**
 * The spec and stage whose document `file` is, among the specs of the
 * workspace `key`: so a Markdown file that is a stage's document opens
 * with the spec's own view. Nothing: no spec of the workspace writes it.
 */
export async function specOfFile(sddSpecs: SddSpecs, key: string, file: string): Promise<SpecOfFileView> {

    const all = await placed(sddSpecs, key);
    const wanted = folderKey(path.resolve(file));

    for (const one of all ?? [])
        for (const { stage } of one.spec.state?.stages ?? []) {

            const artifact = isTerminal(stage) ? undefined : stage.produces[0];

            if (artifact && folderKey(path.join(one.spec.folder, artifact)) === wanted)
                return { spec: one.spec.name, ...(one.folder ? { folder: one.folder } : {}), phase: stage.id };
        }

    return {};
}
