import type { ExplorerState } from "../server/explorerState";
import { type TabsState, tabId } from "./editorTabs";
import { realPath } from "./explorerTree";

/*
 * File explorer's tabs and open folders, to keep for the next visit
 * (server/explorerState.ts) and to bring back from what was kept. No React
 * here, so it is tested on its own.
 */

/** What to keep: the file tabs in order, the one in front, and the folders open in the tree. */
export function savedOf(tabs: TabsState, expanded: Readonly<Record<string, boolean>>): ExplorerState {

    const files = tabs.tabs.flatMap(tab => tab.what.kind === "file" ? [{ path: tab.what.path, ...(tab.preview ? { preview: true as const } : {}) }] : []);
    const active = tabs.tabs.find(tab => tab.id === tabs.active)?.what;

    return {
        tabs: files,
        ...(active?.kind === "file" ? { active: active.path } : {}),
        folders: Object.keys(expanded).filter(folder => expanded[folder])
    };
}

/** The tabs, as they were kept. */
export function tabsOf(state: ExplorerState): TabsState {

    const tabs = state.tabs.map(one => {

        const what = { kind: "file" as const, path: one.path };

        return { id: tabId(what), title: one.path.split(/[\\/]/).pop() || one.path, tip: one.path, what, preview: one.preview === true };
    });

    const active = state.active ?? state.tabs[0]?.path;

    return active ? { tabs, active: tabId({ kind: "file", path: active }) } : { tabs };
}

/**
 * A session's page, moved to another session: the file tabs become that
 * session's kept ones; its other tabs (diffs, specs, tool output) stay as
 * they are. The tab in front stays when it is not a file; else the kept
 * front one, else the first tab.
 */
export function withFileTabs(current: TabsState, kept: TabsState): TabsState {

    const others = current.tabs.filter(tab => tab.what.kind !== "file");
    const tabs = [...others, ...kept.tabs];
    const front = others.some(tab => tab.id === current.active) ? current.active : kept.active ?? tabs[0]?.id;

    return front ? { tabs, active: front } : { tabs };
}

/** How deep a folder is: `D:\` 1, `D:\Work` 2. */
export function folderDepth(folder: string): number {

    return realPath(folder).split(/[\\/]/).filter(Boolean).length;
}

/** The folders to open again, each after the folders above it, so each shows under its parent. */
export function foldersInOrder(folders: readonly string[]): string[] {

    return [...folders].sort((one, two) => folderDepth(one) - folderDepth(two));
}
