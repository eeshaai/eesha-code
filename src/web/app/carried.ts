import { NO_TABS, type TabsState } from "../editorTabs";
import { chatInAddress, specInAddress, specOnAddress } from "../pageRoute";
import type { PanelState } from "../sideState";

/*
 * What stays when the page moves to another session or stage. A move
 * draws the whole page afresh (index.tsx), so what must stay is held
 * here, outside the page:
 *
 * 1. The open tabs, between sessions and stages of one spec. Clicking
 *    Design then Tasks keeps the files that are open.
 * 2. The panel on the left, while it shows the Specs view: the click was
 *    in its tree, so the tree stays, as wide as it was. Between sessions
 *    and stages of specs it stays in any view, and closed when closed.
 *
 * A reload brings back the spec's own files from this browser tab's
 * storage. Its other files come from the server, by session
 * (sessionTabs.ts); diffs do not come back.
 */

/** One spec, as a key: its workspace, its folder and its name. */
export function specKeyOf(spec: { workspace: string; spec: string; folder?: string }): string {

    return JSON.stringify([spec.workspace, spec.folder ?? "", spec.spec]);
}

const STORED = "eesha.specTabs";

let tabs: { spec: string; workspace?: string; state: TabsState } | undefined;

let panel: { state: PanelState; navWidth: number; ofSpec: boolean } | undefined;

/** The session or stage on screen. */
function pageNow(): string {

    return chatInAddress() ?? specInAddress()?.stage ?? "";
}

/**
 * The tabs the page starts with. `moved`: kept from the page before, so
 * the session's own files join them. `restored`: this same page was
 * loaded again.
 */
export function startTabs(): { state: TabsState; moved: boolean; restored: boolean } {

    const none = { state: NO_TABS, moved: false, restored: false };

    const here = specOnAddress();

    if (!here)
        return none;

    // A stage just started: its session's workspace is not known yet, and it is the one the page came from.
    const spec = specKeyOf({ ...here, workspace: here.workspace ?? tabs?.workspace ?? "" });

    if (tabs)
        return tabs.spec === spec ? { state: tabs.state, moved: true, restored: false } : none;

    try {

        const kept = JSON.parse(sessionStorage.getItem(STORED) ?? "null") as { spec?: unknown; page?: unknown; state?: TabsState } | null;

        if (kept?.spec === spec && Array.isArray(kept.state?.tabs))
            return { state: kept.state, moved: false, restored: kept.page === pageNow() };

    } catch {

        // No storage, or what it held is not JSON: no tabs.
    }

    return none;
}

/** Keeps the tabs of a page about a spec. No spec: the next page starts with none. */
export function keepTabs(spec: { workspace: string; spec: string; folder?: string } | undefined, state: TabsState): void {

    const key = spec ? specKeyOf(spec) : "";

    tabs = { spec: key, ...(spec ? { workspace: spec.workspace } : {}), state };

    const own = state.tabs.filter(tab => tab.what.kind === "spec");
    const active = own.find(tab => tab.id === state.active) ?? own[0];

    try {

        sessionStorage.setItem(STORED, JSON.stringify({ spec: key, page: pageNow(), state: { tabs: own, ...(active ? { active: active.id } : {}) } }));

    } catch {

        // A browser that keeps nothing: no tabs after a reload.
    }
}

/** The panel on the left as the page before had it, while it showed the Specs view, or when both pages are a spec's (`ofSpec`: this one). */
export function startPanel(ofSpec: boolean): { state: PanelState; navWidth: number } | undefined {

    return panel && ((panel.state.open && panel.state.view === "specs") || (panel.ofSpec && ofSpec)) ? panel : undefined;
}

export function keepPanel(state: PanelState, navWidth: number, ofSpec: boolean): void {

    panel = { state, navWidth, ofSpec };
}
