import * as os from "os";
import * as path from "path";
import { profileDirectory } from "../core/loader/profilePaths";
import { logger } from "../core/logging/logger";
import { SddController } from "../sdd/panel/SddController";
import { type StylesFolders } from "../sdd/panel/ejectStyle";
import { clearHistory } from "../sdd/panel/reviewStore";
import { specRow } from "../sdd/panel/specList";
import { STYLES_DIR } from "../sdd/registry/NodeStyleFiles";
import { SddCore, WORKFLOWS_DIR } from "../sdd/SddCore";
import type { ToPanel, ToSddView } from "../shared/sddMessages";
import { type SddHostServer, type SddPlace, sddStorePrefix, stopPlanCommands } from "./ServerSddHost";
import type { SessionPlace } from "./connectors/base/connector";
import type { ChatStore } from "../chat/chatStore";
import type { PhaseOwner } from "../chat/chatHost";
import type { ChatSpecLink } from "../shared/chatMessages";
import { type CopyStyleAsk, type CopyStyleOffers, folderKey, type NewSpecAnswer, type NewSpecAsk, type NewSpecOffers, type PromptRequest, mainFolderOf, type RecentSpecsView, type SpecExplorerView, type SpecListView, type SpecOfFileView, type SpecSessionView, type SpecSort, type SpecWidgetView, type StyleCheck, type ToPage, type Workspace, workFoldersOf, workspaceKey, type WriteStyleAnswer, type WriteStyleAsk } from "./protocol";
import type { PlacedSpec } from "./sddPaths";
import { readWorkspaces } from "./workspaces";
import { find, make, open, ownerOf, receive, set, tabGone } from "./sddSpecs/tabs";
import { explorer, list, placed, recent, sessions, specOfFile, widget } from "./sddSpecs/listing";
import { checkStyle, copyOffers, copyStyle, create, offerStyle, offers, writeStyle } from "./sddSpecs/newSpec";



/*
 * The SDD module on the server. One `SddController` per open spec. A spec is shown in one browser tab at a
 * time, like a chat; its messages go to that tab as `eesha.sdd` events.
 *
 * SDD always runs in a workspace: a spec is found by the
 * workspace's key and its name, in the workspace's main folder.
 * Its phase sessions are never chats: they are not in the chat list, and
 * SDD's saved values sit under their own keys (4.4).
 */

/** What the specs need from the server: the tabs. */
export interface SddServer extends SddHostServer {

    /** One message to the tab with this view id. Dropped when it is gone. */
    toTab(view: string, message: ToPage): void;

    toAll(message: ToPage): void;

    /** Asks the tab with this view id. Nothing when it is gone, or the person backs out. */
    askTab(view: string, prompt: PromptRequest): Promise<string | undefined>;
}

/** One spec the server holds. */
export interface SpecEntry {

    place: SddPlace;

    spec: string;

    /** The spec's folder when it is not the workspace's main one - as a page's address names it. */
    folder?: string;

    /**
     * What the spec is called to the connector tools' server - `eesha
     * mcp --chat <id>`. Not a chat id: unique among the specs this server
     * holds, so a write question finds this spec's tab.
     */
    id: string;

    controller: SddController;

    /** The tab showing it. */
    view?: string;

    /** A phase or a wave runs - from the `busy` messages it posts. */
    working: boolean;

    /** The agent asked something and nobody answered yet. */
    waiting: boolean;

    /** The controller let go of itself. */
    released: boolean;

    /** The spec's list row as last read - see `SddSpecs.rowMayHaveMoved`. */
    row?: string;

    /** Waits for a burst of redraws to settle before the row is read. */
    rowTimer?: ReturnType<typeof setTimeout>;

    /** What each phase is called on screen, by id - from the spec as last drawn. */
    phaseNames?: Map<string, string>;
}

/**
 * Which workspace each spec was made in, kept in Eesha Code's own store
 * (nothing is written into the spec folder): `<main folder key>|<spec
 * name>` → the workspace's key. Several workspaces can share a main
 * folder, one per work item, and so share its specs; the list shows a
 * workspace's own specs first.
 */
export const SPEC_WORKSPACES_KEY = "eesha.specWorkspaces";

/** One spec in one workspace, as `SddSpecs.pendingStarts` keys it. */
export function pendingKey(place: Pick<SddPlace, "key" | "mainFolder">, spec: string): string {

    return `${place.key}|${folderKey(place.mainFolder)}|${spec}`;
}

function specTag(mainFolder: string, spec: string): string {

    return `${folderKey(mainFolder)}|${spec}`;
}

/** Notes that this spec was made in this workspace. */
export async function tagSpec(store: ChatStore, place: Pick<SddPlace, "key" | "mainFolder">, spec: string): Promise<void> {

    const saved = store.get<Record<string, string>>(SPEC_WORKSPACES_KEY);

    await store.update(SPEC_WORKSPACES_KEY, { ...(saved && typeof saved === "object" ? saved : {}), [specTag(place.mainFolder, spec)]: place.key });
}

/**
 * Whether a spec belongs to this workspace: the one it was made in, while
 * that workspace is still in the list. A spec with no such workspace -
 * made by someone else, or in a workspace since removed - belongs to the
 * folder's first workspace, the one keyed by the folder itself. With no
 * such workspace in the list it belongs to every workspace on the folder,
 * so it is never hidden from all of them.
 *
 * `added`: the folder is one the workspace has besides its main one. A
 * spec there that no workspace in the list made is always this one's too.
 */
export function specIsHere(store: ChatStore, place: Pick<SddPlace, "key" | "mainFolder">, spec: string, keys: ReadonlySet<string>, added = false): boolean {

    const saved = store.get<Record<string, unknown>>(SPEC_WORKSPACES_KEY);
    const tag = saved && typeof saved === "object" ? saved[specTag(place.mainFolder, spec)] : undefined;

    return typeof tag === "string" && keys.has(tag)
        ? tag === place.key
        : added || place.key === folderKey(place.mainFolder) || !keys.has(folderKey(place.mainFolder));
}

/** The saved spec order of a workspace - the key the Specs view uses. */
const SORT_KEY = "specSort";

/** How long a burst of redraws has to be quiet before the spec's row is read again. */
const ROW_SETTLE_MS = 300;

/**
 * Where SDD keeps a workspace's specs, and its folders. The specs sit in
 * the main folder, as in any repository: there is no separate SDD
 * folder.
 */
export function placeOf(workspace: Workspace): SddPlace {

    return {
        key: workspaceKey(workspace),
        mainFolder: mainFolderOf(workspace),
        folders: workFoldersOf(workspace)
    };
}

/** Why a request names no place: the workspace is gone, or the folder is not one of its folders. */
export function placeProblem(folder: unknown): string {

    return folder
        ? "That folder is not in this workspace any more. Reload the page."
        : "That workspace is not here any more. Reload the page.";
}

/**
 * The same workspace with `folder` standing in for its main folder - for
 * a spec kept in another of its folders. That folder goes first, as the
 * main one does.
 */
export function inFolder(place: SddPlace, folder: string): SddPlace {

    return {
        key: place.key,
        mainFolder: folder,
        folders: [folder, ...place.folders.filter(one => folderKey(one) !== folderKey(folder))]
    };
}

/** The workspace's folders - where a spec's files may be shown from. */
export function placeRoots(place: SddPlace): string[] {

    return [...place.folders];
}

/**
 * A phase or a wave of the spec runs now. With no tab nothing is posted,
 * so the controller itself is asked. Having no tab says nothing: a
 * session of the spec opened with its file closed has none either, and
 * nothing runs.
 */
export function works(entry: Pick<SpecEntry, "working" | "view" | "released" | "controller">): boolean {

    return entry.view ? entry.working : !entry.released && entry.controller.busy;
}

/** Core over one workspace for New Spec and the Specs view. */
export function coreOf(server: SddHostServer, place: SddPlace): Promise<SddCore> {

    return SddCore.create({
        workspace: place.mainFolder,
        resources: server.resources,
        home: os.homedir(),
        profile: profileDirectory()
    });
}

/**
 * The three styles folders for a workspace: the shipped styles, the
 * profile's (Eesha Code's own profile, `~/.eesha/styles`) and the main
 * folder's - the same folders `SddCore` reads styles from.
 */
export function stylesFoldersOf(server: SddHostServer, place: SddPlace): StylesFolders {

    return {
        builtin: path.join(server.resources, STYLES_DIR),
        profile: path.join(profileDirectory(), STYLES_DIR),
        workspace: path.join(place.mainFolder, WORKFLOWS_DIR, STYLES_DIR)
    };
}

export class SddSpecs {

    readonly entries = new Set<SpecEntry>();

    /** Counts the specs made, for each one's `id`. */
    made = 0;

    /**
     * A Kiro spec New spec just made, and its first phase with the
     * description typed there. The phase starts right after the spec is
     * made (`startFirst`). Kept until it did start, so a start that was
     * refused still has the description the next time. In memory only.
     */
    readonly pendingStarts = new Map<string, { stageId: string; note: string }>();

    constructor(readonly server: SddServer) {}

    /**
     * The workspace with this key. With `folder`, one of its other
     * folders stands in for the main one: that folder's specs are meant,
     * and their phases run there. A folder that is not the workspace's
     * is no place.
     */
    placeAt(key: unknown, folder?: unknown): SddPlace | undefined {

        if (typeof key !== "string")
            return undefined;

        const workspace = readWorkspaces(this.server.store).find(one => workspaceKey(one) === key);

        if (!workspace)
            return undefined;

        const place = placeOf(workspace);

        if (folder === undefined || folder === null || folder === "")
            return place;

        const picked = typeof folder === "string" ? place.folders.find(one => folderKey(one) === folderKey(folder)) : undefined;

        return picked ? inFolder(place, picked) : undefined;
    }

    /** The spec the tab with this view id shows. */
    shownIn(view: string): { place: SddPlace; spec: string } | undefined {

        const entry = [...this.entries].find(one => one.view === view);

        return entry ? { place: entry.place, spec: entry.spec } : undefined;
    }

    /**
     * The tab showing the spec the connector tools know by this id - where
     * a write is asked. Nothing: not a spec's id, or no tab shows it.
     */
    viewOf(id: string): string | undefined {

        return [...this.entries].find(one => one.id === id && !one.released)?.view;
    }

    /**
     * What the memory tools reach for the spec known by this id: its
     * workspace and that workspace's folders. Nothing: not a spec's id.
     */
    memoryPlaceOf(id: string): SessionPlace | undefined {

        const place = [...this.entries].find(one => one.id === id && !one.released)?.place;

        if (!place)
            return undefined;

        const workspace = readWorkspaces(this.server.store).find(one => workspaceKey(one) === place.key);

        return { workspace: { key: place.key, name: workspace?.name ?? place.key }, folders: [...place.folders] };
    }

    /** The connector tools' id of a spec held now. For tests. */
    idOf(place: SddPlace, spec: string): string | undefined {

        return find(this, place, spec)?.id;
    }

    /** How many specs have a phase or wave running now - shown with the chats' count. */
    get working(): number {

        return [...this.entries].filter(works).length;
    }

    /** See list in sddSpecs/listing.ts. */
    list(place: SddPlace): Promise<SpecListView> {
        return list(this, place);
    }

    /** See explorer in sddSpecs/listing.ts. */
    explorer(place: SddPlace): Promise<SpecExplorerView> {
        return explorer(this, place);
    }

    /** See recent in sddSpecs/listing.ts. */
    recent(count: number): Promise<RecentSpecsView> {
        return recent(this, count);
    }

    /** See sessions in sddSpecs/listing.ts. */
    sessions(place: SddPlace, spec: string): SpecSessionView[] {
        return sessions(this, place, spec);
    }

    /** See widget in sddSpecs/listing.ts. */
    widget(place: SddPlace, name: string, phase?: string): Promise<SpecWidgetView | undefined> {
        return widget(this, place, name, phase);
    }

    /** See specOfFile in sddSpecs/listing.ts. */
    specOfFile(key: string, file: string): Promise<SpecOfFileView> {
        return specOfFile(this, key, file);
    }

    /** See placed in sddSpecs/listing.ts. */
    placed(key: string): Promise<PlacedSpec[] | undefined> {
        return placed(this, key);
    }

    /**
     * Stops the phase or wave of a spec that runs now, as Stop on the
     * spec's page does. False: nothing of it runs.
     */
    stop(place: SddPlace, spec: string): boolean {

        const entry = find(this, place, spec);

        if (!entry || !(entry.working || !entry.view))
            return false;

        entry.controller.receive({ type: "cancel" });

        return true;
    }

    /**
     * Starts a phase of a spec from outside the spec's own page - `>spec`
     * and the spec's box beside it. The spec's own controller runs it,
     * made with no tab when no tab shows the spec. `note`: text typed for
     * the phase's first pass. `revise`: the phase's document is written,
     * and `note` says what to change in it. Answers the phase chat it runs
     * in, or why it did not start.
     */
    async start(place: SddPlace, spec: string, stageId: string, note?: string, revise = false): Promise<{ chatId: string } | { problem: string }> {

        const core = await coreOf(this.server, place);

        if (!(await core.specs()).some(one => one.name === spec))
            return { problem: `There is no spec '${spec}' in ${place.mainFolder}.` };

        const entry = find(this, place, spec) ?? make(this, place, spec);
        const first = this.pendingStarts.get(pendingKey(place, spec));
        const answer = await entry.controller.startPhase(stageId, note ?? (first?.stageId === stageId ? first.note : undefined), revise);

        if ("chatId" in answer)
            this.pendingStarts.delete(pendingKey(place, spec));

        // A spec with no tab shows as working while its phase runs.
        this.server.toAll({ type: "eesha.specsChanged" });

        return answer;
    }

    /**
     * Starts the first phase of a Kiro spec New spec just made, with its
     * description, as Kiro's own `/spec new` would. Nothing: the spec has
     * no such start waiting - every other style's phases start by hand.
     */
    async startFirst(place: SddPlace, spec: string): Promise<{ chatId: string } | { problem: string } | undefined> {

        const first = this.pendingStarts.get(pendingKey(place, spec));

        return first ? this.start(place, spec, first.stageId) : undefined;
    }

    /** The workspace's spec order: most recent first until A to Z is picked. Kept under the key `specSort`. */
    sortOf(place: SddPlace): SpecSort {

        return this.server.store.get<SpecSort>(sddStorePrefix(place.key) + SORT_KEY) === "alpha" ? "alpha" : "recent";
    }

    /** Keeps the workspace's spec order, and every tab reads its list again. */
    async setSort(place: SddPlace, sort: SpecSort): Promise<void> {

        await this.server.store.update(sddStorePrefix(place.key) + SORT_KEY, sort);

        this.server.toAll({ type: "eesha.specsChanged" });
    }

    /**
     * Throws away the old copies of spec documents that "What changed"
     * compares against, for every spec on the workspace's main folder -
     * Clear Spec History. Answers how many files went.
     */
    clearHistory(place: SddPlace): number {

        return clearHistory(place.mainFolder);
    }

    /** See offers in sddSpecs/newSpec.ts. */
    offers(place: SddPlace): Promise<NewSpecOffers> {
        return offers(this, place);
    }

    /** See create in sddSpecs/newSpec.ts. */
    create(ask: Partial<NewSpecAsk>): Promise<NewSpecAnswer> {
        return create(this, ask);
    }

    /** See copyOffers in sddSpecs/newSpec.ts. */
    copyOffers(place: SddPlace): Promise<CopyStyleOffers> {
        return copyOffers(this, place);
    }

    /** See copyStyle in sddSpecs/newSpec.ts. */
    copyStyle(ask: Partial<CopyStyleAsk>): Promise<{ text: string } | { problem: string }> {
        return copyStyle(this, ask);
    }

    /** See writeStyle in sddSpecs/newSpec.ts. */
    writeStyle(ask: Partial<WriteStyleAsk>): Promise<WriteStyleAnswer> {
        return writeStyle(this, ask);
    }

    /** See checkStyle in sddSpecs/newSpec.ts. */
    checkStyle(place: SddPlace, id: string): Promise<StyleCheck> {
        return checkStyle(this, place, id);
    }

    /** See offerStyle in sddSpecs/newSpec.ts. */
    offerStyle(place: SddPlace, id: string): Promise<{ ok: true } | { problem: string }> {
        return offerStyle(this, place, id);
    }

    /** See open in sddSpecs/tabs.ts. */
    open(view: string, place: SddPlace, spec: string): Promise<{ ok: true } | { problem: string }> {
        return open(this, view, place, spec);
    }

    /** See receive in sddSpecs/tabs.ts. */
    receive(view: string, message: ToPanel): boolean {
        return receive(this, view, message);
    }

    /** See tabGone in sddSpecs/tabs.ts. */
    tabGone(view: string): void {
        return tabGone(this, view);
    }

    /**
     * Stops listening to every spec, and ends the plan commands still
     * running. A phase still running is left to end with the process; the
     * next open of its spec says it was cut off (see `cutOffKey`).
     */
    close(): void {

        for (const view of new Set([...this.entries].flatMap(entry => entry.view ? [entry.view] : [])))
            tabGone(this, view);

        stopPlanCommands();
    }

    /** See ownerOf in sddSpecs/tabs.ts. */
    ownerOf(chatId: string, workspace: string, link: ChatSpecLink): PhaseOwner | undefined {
        return ownerOf(this, chatId, workspace, link);
    }

    /** A message from the controller to its tab, and what it says about working and waiting. */
    posted(entry: SpecEntry, message: ToSddView): void {

        if (message.type === "busy") {

            set(this, entry, message.stageId ? { working: true } : { working: false, waiting: false });
            void this.server.store.update(cutOffKey(entry.place, entry.spec), message.stageId || undefined);
        }

        else if (message.type === "log" && message.meta?.kind === "ask")
            set(this, entry, { waiting: true });

        else if (message.type === "log" && message.meta?.kind === "answer")
            set(this, entry, { waiting: false });

        // The spec was drawn again - after any Markdown save in its
        // folder. Every tab's list is told only when the spec's row
        // (phase, done of total) really moved; see `rowMayHaveMoved`.
        else if (message.type === "spec") {

            entry.phaseNames = new Map(message.spec.stages.map(stage => [stage.name, stage.label ?? stage.name]));
            this.rowMayHaveMoved(entry);
        }

        if (entry.view)
            this.server.toTab(entry.view, { type: "eesha.sdd", workspace: entry.place.key, spec: entry.spec, ...(entry.folder ? { folder: entry.folder } : {}), message });
    }

    /**
     * Reads the spec's row again, once a burst of redraws settles, and
     * tells every tab when it differs from the last one read. During
     * implementation the agent saves many files; without this each save
     * made every open list read the whole workspace again.
     */
    private rowMayHaveMoved(entry: SpecEntry): void {

        clearTimeout(entry.rowTimer);

        entry.rowTimer = setTimeout(() => void this.readRow(entry), ROW_SETTLE_MS);
    }

    private async readRow(entry: SpecEntry): Promise<void> {

        try {

            const core = await coreOf(this.server, entry.place);
            const spec = (await core.specs()).find(one => one.name === entry.spec);
            const row = spec ? JSON.stringify(specRow(spec)) : "";

            if (row === entry.row)
                return;

            entry.row = row;

        } catch (error) {

            logger.warning(`Eesha Code: could not read the row of spec '${entry.spec}'. ${(error as Error).message}`);
        }

        this.server.toAll({ type: "eesha.specsChanged" });
    }
}

/** Where the store keeps the phase of a spec that is running now - read on the next start to say it was cut off. */
export function cutOffKey(place: SddPlace, spec: string): string {

    return `${sddStorePrefix(place.key)}eesha.cutOff/${spec}`;
}

/** For the log when a spec cannot be read. */
export function specProblem(error: unknown): { problem: string } {

    const text = (error as Error).message ?? String(error);

    logger.warning(`Eesha Code: SDD failed. ${text}`);

    return { problem: text };
}
