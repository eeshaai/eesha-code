import type { ExplorerState } from "../server/explorerState";
import { DESIGN_TITLE, isDesignPath } from "../shared/design";
import { type TabsState, tabId } from "./editorTabs";
import { realPath } from "./explorerTree";

/*
 * File explorer's tabs and open folders, to keep for the next visit
 * (server/explorerState.ts) and to bring back from what was kept. No React
 * here, so it is tested on its own.
 */

/** What to keep: the file tabs in order, the one in front, and the folders open in the tree. */
export function savedOf(tabs: TabsState, expanded: Readonly<Record<string, boolean>>): ExplorerState {

    // A design and its HTML can both be open: kept once.
    const files = tabs.tabs
        .flatMap(tab => tab.what.kind === "file" || tab.what.kind === "design" ? [{ path: tab.what.path, ...(tab.preview ? { preview: true as const } : {}) }] : [])
        .filter((one, at, all) => all.findIndex(other => other.path === one.path) === at);
    const active = tabs.tabs.find(tab => tab.id === tabs.active)?.what;

    return {
        tabs: files,
        ...(active?.kind === "file" || active?.kind === "design" ? { active: active.path } : {}),
        folders: Object.keys(expanded).filter(folder => expanded[folder])
    };
}

/** The tabs, as they were kept. `designs`: a session's page, which draws a design; File explorer shows every file as its text. */
export function tabsOf(state: ExplorerState, designs = false): TabsState {

    const whatOf = (path: string) => designs && isDesignPath(path) ? { kind: "design" as const, path } : { kind: "file" as const, path };

    const tabs = state.tabs.map(one => {

        const what = whatOf(one.path);

        return { id: tabId(what), title: what.kind === "design" ? DESIGN_TITLE : one.path.split(/[\\/]/).pop() || one.path, tip: one.path, what, preview: one.preview === true };

    // All of a session's designs are one tab.
    }).filter((one, at, all) => all.findIndex(other => other.id === one.id) === at);

    const active = state.active ?? state.tabs[0]?.path;

    return active ? { tabs, active: tabId(whatOf(active)) } : { tabs };
}

/**
 * A session's page, moved to another session: the file tabs become that
 * session's kept ones; its other tabs (diffs, specs, tool output) stay as
 * they are. The tab in front stays when it is not a file; else the kept
 * front one, else the first tab.
 */
export function withFileTabs(current: TabsState, kept: TabsState): TabsState {

    const others = current.tabs.filter(tab => tab.what.kind !== "file" && tab.what.kind !== "design");
    const tabs = [...others, ...kept.tabs];
    const front = others.some(tab => tab.id === current.active) ? current.active : kept.active ?? tabs[0]?.id;

    return front ? { tabs, active: front } : { tabs };
}

/** A move between two sessions of one spec: the tabs that are open stay, and the session's kept ones join them. The tab in front stays. */
export function joinFileTabs(current: TabsState, kept: TabsState): TabsState {

    const more = kept.tabs.filter(tab => !current.tabs.some(one => one.id === tab.id)).map(tab => ({ ...tab, preview: false }));
    const tabs = [...current.tabs, ...more];
    const front = current.active ?? kept.active;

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
