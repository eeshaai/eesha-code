import { type ChatRow, folderKey, type SpecSort } from "../../server/protocol";
import { chatsOfSpec, type ListedFolder, type ListedSpec, phaseIdOf, type PhaseLine, phaseLines } from "../sideViewFacts";

/*
 * The tree of the Specs view, worked out from the server's spec list and
 * the sessions: spec name > repos > stages > sessions. No React and no
 * browser here, so it is tested on its own
 * (src/web/__tests__/specTree.test.ts).
 */

/** Something under a line needs a look. Shown as a dot while the line is closed. */
export type Look = "waiting" | "working";

type TreeChat = Pick<ChatRow, "chatId" | "at" | "workspace" | "spec" | "waiting" | "working">;

export interface StageLine<T extends TreeChat = ChatRow> {

    id: string;

    label: string;

    state: PhaseLine["state"];

    /** Its file is not there yet - for the implementation: it has not started. Its name is grey. */
    missing: boolean;

    /** Its sessions on this machine, newest first. */
    sessions: T[];
}

export interface RepoLine<T extends TreeChat = ChatRow> {

    /** One per spec, folder and place in the folder. */
    key: string;

    /** The folder's full path. */
    folder: string;

    /** The folder as an address names it: nothing for the workspace's main one. */
    inFolder?: string;

    /** The style of the spec, when the folder has specs of more than one. */
    style?: string;

    /** False: no style could place the spec, so it has no stages. */
    placed: boolean;

    stages: StageLine<T>[];

    look?: Look;
}

export interface SpecLine<T extends TreeChat = ChatRow> {

    /** Its name, which is also its key. */
    name: string;

    pinned: boolean;

    repos: RepoLine<T>[];

    /** When something last happened in it, in ms: a file of it changed, or one of its sessions got a message. */
    at: number;

    look?: Look;
}

/** The page on screen, so its line is marked and shows. */
export interface SpecHere {

    spec: string;

    folder?: string;

    stage?: string;

    chatId?: string;
}

/** The key of a stage's line while its sessions show. */
export function stageKey(repo: Pick<RepoLine, "key">, stage: string): string {

    return `${repo.key}|${stage}`;
}

/** What a style is called in the tree: Kiro and Spec Kit by name, an Eesha style by its id. */
function styleName(spec: ListedSpec): string {

    return spec.row.native === "kiro" ? "Kiro" : spec.row.native === "speckit" ? "Spec Kit" : spec.row.style ?? "no style";
}

/** The one that wants you first: a question before work. */
function worst(looks: readonly (Look | undefined)[]): { look?: Look } {

    return looks.includes("waiting") ? { look: "waiting" } : looks.includes("working") ? { look: "working" } : {};
}

function stagesOf<T extends TreeChat>(spec: ListedSpec, chats: readonly T[]): StageLine<T>[] {

    const phases = spec.row.phases;
    const shown = phases.filter(phase => !phase.hidden);

    // An implementation the style does not list: its sessions are those of the stage before it, whose plan it works from.
    const stageOf = (phase: string): string => {

        const id = phaseIdOf(phase);
        const at = phases.findIndex(one => one.id === id);

        return phases[at]?.hidden ? phases[at - 1]?.id ?? id : id;
    };

    const own = chats.map(chat => ({
        chat,
        ...(chat.spec ? { spec: { ...chat.spec, phase: stageOf(chat.spec.phase) } } : {}),
        ...(chat.waiting !== undefined ? { waiting: chat.waiting } : {}),
        working: chat.working
    }));

    return phaseLines({ ...spec.row, phases: shown }, own).map((line, index) => {

        const phase = shown[index]!;
        const sessions = own.filter(one => one.spec?.phase === line.id).map(one => one.chat).sort((left, right) => right.at - left.at);

        return {
            id: line.id,
            label: line.label,

            // A done stage whose document is changed again works too.
            state: line.state === "done" && sessions.some(chat => chat.working) ? "working" as const : line.state,
            missing: !phase.written && !(phase.plan && (phase.status === "done" || sessions.length > 0)),
            sessions
        };
    });
}

/**
 * Every spec of the workspace once, by name, with the repos that have it.
 * Pinned ones first. `sort`: most recent on top, or A to Z.
 */
export function specTree<T extends TreeChat>(folders: readonly ListedFolder[], chats: readonly T[], workspace: string, pinned: readonly string[], sort: SpecSort): SpecLine<T>[] {

    const lines = new Map<string, SpecLine<T>>();

    for (const folder of folders) {

        const styles = new Set(folder.specs.map(styleName));

        for (const spec of folder.specs) {

            const name = spec.row.name;
            const own = chatsOfSpec(chats, workspace, spec);
            const waits = spec.row.waiting || own.some(chat => chat.waiting !== undefined);
            const works = spec.row.working || own.some(chat => chat.working);
            const line = lines.get(name) ?? { name, pinned: pinned.includes(name), repos: [], at: 0 };

            line.at = Math.max(line.at, spec.row.modified ?? 0, ...own.map(chat => chat.at));

            line.repos.push({
                key: [name, folderKey(folder.folder), spec.row.root].join("|"),
                folder: folder.folder,
                ...(spec.folder ? { inFolder: spec.folder } : {}),
                ...(styles.size > 1 ? { style: styleName(spec) } : {}),
                placed: spec.row.phases.length > 0,
                stages: stagesOf(spec, own),
                ...worst([waits ? "waiting" : works ? "working" : undefined])
            });

            lines.set(name, line);
        }
    }

    const all = [...lines.values()].map(line => ({ ...line, ...worst(line.repos.map(repo => repo.look)) }));

    all.sort((left, right) => (sort === "recent" ? right.at - left.at : 0) || left.name.localeCompare(right.name, undefined, { sensitivity: "base", numeric: true }));

    return [...all.filter(line => line.pinned), ...all.filter(line => !line.pinned)];
}

/** The sessions the tree has a line for. */
export function chatsInTree(folders: readonly ListedFolder[], chats: readonly ChatRow[], workspace: string): ReadonlySet<string> {

    return new Set(specTree(folders, chats, workspace, [], "alpha")
        .flatMap(line => line.repos.flatMap(repo => repo.stages.flatMap(stage => stage.sessions.map(chat => chat.chatId)))));
}

/** The lines to open so that the page on screen shows: its spec, its repo and its stage. Nothing while the spec is not listed. */
export function openTo<T extends TreeChat>(lines: readonly SpecLine<T>[], here: SpecHere | undefined): string[] {

    const line = lines.find(one => one.name === here?.spec);
    const folder = here?.folder ? folderKey(here.folder) : "";
    const repo = line?.repos.find(one => (one.inFolder ? folderKey(one.inFolder) : "") === folder);

    return line && repo && here?.stage ? [line.name, repo.key, stageKey(repo, here.stage)] : [];
}

/** The specs whose name has the word. An empty box: all of them. */
export function specsWith<T extends TreeChat>(lines: readonly SpecLine<T>[], word: string): SpecLine<T>[] {

    const wanted = word.trim().toLowerCase();

    return lines.filter(line => line.name.toLowerCase().includes(wanted));
}

/** Specs older than this are left out of the tree until Load older specs is clicked. */
export const RECENT_DAYS = 28;

/**
 * The specs to show before Load older specs: those with something new in
 * the last `RECENT_DAYS` days, the pinned ones, the one on screen, and
 * any whose age is not known. `older`: how many are left out.
 */
export function recentSpecs<T extends TreeChat>(lines: readonly SpecLine<T>[], now: number, onScreen?: string): { shown: SpecLine<T>[]; older: number } {

    const since = now - RECENT_DAYS * 24 * 60 * 60 * 1000;
    const shown = lines.filter(line => line.pinned || line.name === onScreen || !line.at || line.at >= since);

    return { shown, older: lines.length - shown.length };
}
