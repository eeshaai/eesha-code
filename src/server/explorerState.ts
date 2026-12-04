import * as fs from "fs";
import * as path from "path";

/*
 * What File explorer brings back when it opens again: the file tabs that
 * were open (which one was in front, which were only a preview) and the
 * folders open in its tree. Kept in the server's store, so it outlives the
 * window, the browser and a restart. One for the whole page: the last
 * window to change it wins.
 */

/** The store's key for it. */
export const EXPLORER_STATE_KEY = "eesha.explorer";

/** The most tabs kept. */
export const TABS_MAX = 20;

/** The most open folders kept. */
export const FOLDERS_MAX = 300;

export interface ExplorerState {

    /** The open file tabs in their order, by full path. `preview`: not kept yet - the next file opened takes its place. */
    tabs: { path: string; preview?: true }[];

    /** The file in front. */
    active?: string;

    /**
     * The folders open in the tree, as the tree knows them: a folder under
     * a working folder carries that folder's mark in front (web/explorerTree.ts).
     */
    folders: string[];
}

/** The marks the tree puts in front of a path under a working folder. */
const MARKS = new RegExp(`^${String.fromCharCode(0x2060)}+`);

const isFull = (value: unknown): value is string => typeof value === "string" && path.isAbsolute(value.replace(MARKS, ""));

/** The state a page sent, checked and cut to size. Not a state: undefined. */
export function checkExplorerState(value: unknown): ExplorerState | undefined {

    if (!value || typeof value !== "object")
        return undefined;

    const sent = value as { tabs?: unknown; active?: unknown; folders?: unknown };

    if (!Array.isArray(sent.tabs) || !Array.isArray(sent.folders))
        return undefined;

    const tabs = sent.tabs
        .filter((one): one is { path: string; preview?: unknown } => !!one && typeof one === "object" && isFull((one as { path?: unknown }).path))
        .slice(0, TABS_MAX)
        .map(one => ({ path: one.path, ...(one.preview === true ? { preview: true as const } : {}) }));

    const active = typeof sent.active === "string" && tabs.some(one => one.path === sent.active) ? sent.active : undefined;

    return {
        tabs,
        ...(active ? { active } : {}),
        folders: [...new Set(sent.folders.filter(isFull))].slice(0, FOLDERS_MAX)
    };
}

const isFile = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
const isFolder = (folder: string) => fs.statSync(folder.replace(MARKS, ""), { throwIfNoEntry: false })?.isDirectory() === true;

/*
 * A session's file tabs are kept the same way, one state per session
 * (with no folders), for the sessions whose tabs changed last.
 */

/** The store's key for the sessions' file tabs: by session id. */
export const SESSION_TABS_KEY = "eesha.sessionTabs";

/** The most sessions whose tabs are kept: past it, the ones changed longest ago go. */
export const SESSIONS_MAX = 200;

/** One session's kept tabs, in the list the store holds (oldest change first). */
export interface SessionTabs {
    chatId: string;
    state: ExplorerState;
}

const sessionList = (kept: unknown): SessionTabs[] =>
    Array.isArray(kept) ? kept.filter((one): one is SessionTabs => !!one && typeof one === "object" && typeof (one as SessionTabs).chatId === "string") : [];

/** This session's kept tabs, from what the store holds. */
export function sessionTabsIn(kept: unknown, chatId: string): ExplorerState | undefined {

    return sessionList(kept).find(one => one.chatId === chatId)?.state;
}

/** The sessions' tabs with this session's put last (the newest), or taken out when it has no tabs. */
export function withSessionTabs(kept: unknown, chatId: string, state: ExplorerState): SessionTabs[] {

    const others = sessionList(kept).filter(one => one.chatId !== chatId);
    const all = state.tabs.length ? [...others, { chatId, state: { ...state, folders: [] } }] : others;

    return all.slice(-SESSIONS_MAX);
}

/**
 * The state kept, without the files and folders that are not there any
 * more. `gone`: how many files were left out - the page says so once.
 */
export function explorerStateNow(kept: unknown): { state: ExplorerState; gone: number } {

    const state = checkExplorerState(kept) ?? { tabs: [], folders: [] };
    const tabs = state.tabs.filter(one => isFile(one.path));
    const active = tabs.some(one => one.path === state.active) ? state.active : tabs[0]?.path;

    return {
        state: { tabs, ...(active ? { active } : {}), folders: state.folders.filter(isFolder) },
        gone: state.tabs.length - tabs.length
    };
}
