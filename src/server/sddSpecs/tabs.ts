import { SddController } from "../../sdd/panel/SddController";
import type { ToPanel } from "../../shared/sddMessages";
import { readShown } from "../ServerChatHost";
import { openIfFolder } from "../serverChatHost/files";
import { serverSddHost, type SddPlace } from "../ServerSddHost";
import { isInside } from "../folders";
import { eeshaHome } from "../paths";
import type { PhaseOwner } from "../../chat/chatHost";
import type { ChatSpecLink } from "../../shared/chatMessages";
import { folderKey } from "../protocol";
import { coreOf, cutOffKey, pendingKey, placeRoots, type SddSpecs, type SpecEntry } from "../sddSpecs";

/*
 * Specs shown in tabs: opening one, its messages, a tab going away, and the controller behind each spec.
 */

/**
 * The tab with this view id shows this spec from now on. A tab that
 * showed it before is told it moved. The controller draws it once the
 * page says it is ready.
 */
export async function open(sddSpecs: SddSpecs, view: string, place: SddPlace, spec: string): Promise<{ ok: true } | { problem: string }> {

    const core = await coreOf(sddSpecs.server, place);

    if (!(await core.specs()).some(one => one.name === spec))
        return { problem: `There is no spec '${spec}' in ${place.mainFolder}.` };

    // What this tab showed before is let go first.
    tabGone(sddSpecs, view);

    let found = find(sddSpecs, place, spec);

    if (found?.view) {

        const before = found.view;

        found.view = undefined;
        found.controller.detach();
        sddSpecs.server.toTab(before, { type: "eesha.specMoved", workspace: found.place.key, spec: found.spec, ...(found.folder ? { folder: found.folder } : {}) });

        // An idle spec lets go of itself when its tab goes.
        if (found.released)
            found = undefined;
    }

    // A phase that was running when Eesha Code last stopped (closed,
    // or killed) never ended: say so once, so the spec does not just
    // look idle with a half-written phase. Read before the spec is
    // drawn: drawing posts "not busy", which clears it.
    const cutOff = found ? undefined : sddSpecs.server.store.get<string>(cutOffKey(place, spec));

    const entry = found ?? make(sddSpecs, place, spec);

    entry.view = view;

    entry.controller.attach({
        post: message => sddSpecs.posted(entry, message),
        reveal: () => undefined
    });

    await entry.controller.refresh();

    // A Kiro spec New spec just made: its first phase starts now,
    // with the description, as Kiro's own `/spec new` would.
    const start = sddSpecs.pendingStarts.get(pendingKey(place, spec));

    if (start) {

        sddSpecs.pendingStarts.delete(pendingKey(place, spec));
        entry.controller.receive({ type: "run", stageId: start.stageId, note: start.note });
    }

    if (cutOff)
        sddSpecs.server.toTab(view, { type: "eesha.note", text: `The phase '${entry.phaseNames?.get(cutOff) ?? cutOff}' was cut off when Eesha Code stopped while it ran. Its document may be half written - run it again.` });

    return { ok: true };
}

/** A message from the SDD editor of the tab with this view id. */
export function receive(sddSpecs: SddSpecs, view: string, message: ToPanel): boolean {

    const entry = [...sddSpecs.entries].find(one => one.view === view);

    if (!entry)
        return false;

    entry.controller.receive(message);

    return true;
}

/**
 * The tab is gone or shows something else now. A spec with a phase
 * running keeps it running and lets go when it ends - see
 * `SddController.detach`.
 */
export function tabGone(sddSpecs: SddSpecs, view: string): void {

    for (const entry of [...sddSpecs.entries]) {

        if (entry.view !== view)
            continue;

        entry.view = undefined;
        entry.controller.detach();

        if (entry.released)
            sddSpecs.entries.delete(entry);
    }
}

/**
 * SDD's side of a phase chat - see `PhaseOwner`. The spec's own
 * controller answers, made with no tab when no tab shows the spec.
 * Nothing when the spec's workspace or folder is gone.
 */
export function ownerOf(sddSpecs: SddSpecs, chatId: string, workspace: string, link: ChatSpecLink): PhaseOwner | undefined {

    const place = sddSpecs.placeAt(workspace, link.folder);

    if (!place)
        return undefined;

    const entry = find(sddSpecs, place, link.spec) ?? make(sddSpecs, place, link.spec);

    return entry.controller.phaseOwner(chatId, link.phase);
}

export function find(sddSpecs: SddSpecs, place: SddPlace, spec: string): SpecEntry | undefined {

    return [...sddSpecs.entries].find(one => !one.released && one.place.key === place.key && one.place.mainFolder === place.mainFolder && one.spec === spec);
}

export function make(sddSpecs: SddSpecs, place: SddPlace, spec: string): SpecEntry {

    const id = `sdd-${++sddSpecs.made}-${spec}`;

    // Made below, once its controller is. The host's calls below only
    // come later, from the controller, so they always find it.
    let entry: SpecEntry;

    // The folder a phase chat's link names: the spec's own, when it is
    // not the workspace's main folder - see `ChatSpecLink.folder`.
    const main = sddSpecs.placeAt(place.key)?.mainFolder;
    const folder = main !== undefined && folderKey(main) !== folderKey(place.mainFolder) ? place.mainFolder : undefined;

    const host = serverSddHost(sddSpecs.server, place, id, {

        note: text => entry.view
            ? sddSpecs.server.toTab(entry.view, { type: "eesha.note", text })
            : sddSpecs.server.toAll({ type: "eesha.sddNote", workspace: place.key, text }),

        ask: prompt => entry.view ? sddSpecs.server.askTab(entry.view, prompt) : Promise.resolve(undefined),

        openFile: file => {

            if (!entry.view)
                return;

            // A folder opens in Explorer or Finder.
            if (openIfFolder(file))
                return;

            // Outside the workspace: its tab asks the person first.
            if (!isInside(eeshaHome(), file) && !placeRoots(place).some(folder => isInside(folder, file)))
                return sddSpecs.server.toTab(entry.view, { type: "eesha.file", path: file, asks: true });

            const read = readShown(file);

            sddSpecs.server.toTab(entry.view, "text" in read ? { type: "eesha.file", path: file, text: read.text }
                : read.large || read.unshown ? { type: "eesha.file", path: file, asks: true }
                    : { type: "eesha.file", path: file, problem: read.problem });
        },

        asked: where => {

            set(sddSpecs, entry, { waiting: true });
            sddSpecs.server.toAll({ type: "eesha.sddNote", workspace: place.key, text: `The agent in ${where} is waiting for an answer.` });
        },

        released: () => {

            entry.released = true;
            clearTimeout(entry.rowTimer);
            sddSpecs.entries.delete(entry);

            // Let go only when nothing runs - a phase that ended with
            // no tab never told `posted` it ended.
            void sddSpecs.server.store.update(cutOffKey(place, spec), undefined);
            sddSpecs.server.toAll({ type: "eesha.specsChanged" });
        }
    }, { name: spec, ...(folder ? { folder } : {}) });

    entry = { place, spec, ...(folder ? { folder } : {}), id, controller: new SddController(host, place.mainFolder, spec), working: false, waiting: false, released: false };

    sddSpecs.entries.add(entry);

    return entry;
}

export function set(sddSpecs: SddSpecs, entry: SpecEntry, change: Partial<Pick<SpecEntry, "working" | "waiting">>): void {

    const before = `${entry.working}${entry.waiting}`;

    Object.assign(entry, change);

    if (`${entry.working}${entry.waiting}` !== before)
        sddSpecs.server.toAll({ type: "eesha.specsChanged" });
}
