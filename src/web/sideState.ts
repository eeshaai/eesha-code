/*
 * The page's layout. Left to right: the icon bar, the panel of the view
 * it picked, the session, and the editor with its open files on the
 * right. The eesha.editorArea setting swaps the last two (editorSide.ts).
 * The footer runs under all of them, and the drawer (jobs, logs and the
 * shell) opens under whichever is in the center.
 *
 * Each area has one job:
 * 1. Left: where you are - things that outlive one session. The icon bar
 *    picks ONE view at a time, at the panel's whole height: Sessions,
 *    Specs, Files, Git or AI changes (every turn's changed files - a list
 *    of files you click for a diff, the same job as Git, so it sits under
 *    it). Clicking the open view's icon again hides the panel; the icon
 *    bar stays.
 * 2. The session: who is working - the agent of this session: one thread, with
 *    the plan or the last turn's changed files above the message box. No
 *    tabs.
 * 3. Footer: what is happening now. Each item opens a popup above it.
 *    Lists that grow while you watch - jobs, logs - open the drawer.
 *
 * The open view, whether the panel shows, and the open drawer tab are
 * kept per session in this browser tab, so a reload of a session shows
 * them again. A session's file tabs are kept too, by the server, not
 * here (App.tsx asks for them by the session's id).
 * The chat's dragged width, the drawer's dragged height, whether the Git
 * view shows its files as a tree, and whether the Needs you, Waiting and
 * Chats groups of the Sessions view are closed, are kept in this browser.
 */

/** A view of the panel on the left, picked on the icon bar. `changes`: AI changes. */
export type View = "sessions" | "specs" | "files" | "git" | "changes";

/** The views, top to bottom on the icon bar. */
export const VIEWS: readonly View[] = ["sessions", "specs", "files", "git", "changes"];

/**
 * A tab of the drawer under the editor: the jobs and wakeups, the log,
 * the session's shell,
 * a side chat (shown once the session has one or is making one),
 * and a command picked with Watch in drawer. Run shows only while a
 * command is watched.
 */
export type DrawerTab = "jobs" | "logs" | "shell" | "side" | "run";

/** The tabs a reload opens the drawer on again. Not Run: after a reload nothing is watched. */
export const DRAWER_TABS: readonly DrawerTab[] = ["jobs", "logs", "shell", "side"];

/** What of the layout a session keeps for a reload of its browser tab. */
export interface PanelState {

    /** The panel on the left shows. The icon bar always does. */
    open: boolean;

    /** The view the panel shows. */
    view: View;

    /** The drawer's open tab. None: the drawer is closed. */
    drawer?: DrawerTab;

    /** The side chat picked last, by its id. The drawer's Side chat tab shows it. */
    side?: string;
}

/**
 * The layout on a page load with nothing kept for it: the panel shown on
 * Sessions, no drawer.
 */
export const PANEL_ON_LOAD: PanelState = { open: true, view: "sessions" };

/**
 * A view's icon clicked, or its key pressed: the panel shows that view.
 * The view already on screen: the panel hides, so the same click or key
 * hides it again.
 */
export function pickView(now: PanelState, view: View): PanelState {

    if (now.open && now.view === view)
        return { ...now, open: false };

    return { ...now, open: true, view };
}

/**
 * A drawer tab asked for (its footer item, or its key): the drawer opens
 * on it. Already open on it: the drawer closes.
 */
export function pickDrawer(now: PanelState, tab: DrawerTab): PanelState {

    if (now.drawer === tab) {

        const { drawer: _closed, ...rest } = now;

        return rest;
    }

    return { ...now, drawer: tab };
}

/** The icon bar's width. It always shows. */
export const RAIL_WIDTH = 48;

/** The panel's narrowest width - its width on every page load - and its widest. */
export const NAV_MIN = 272;
export const NAV_MAX = NAV_MIN + 150;

/** The chat's width while the editor is open, and how far it can be dragged. */
export const CHAT_MIN = 360;
export const CHAT_MAX = 560;
export const CHAT_WIDTH = 400;

/**
 * With the files on the right: the narrowest they are dragged to, and
 * the room the session always keeps beside them.
 */
export const EDITOR_RIGHT_MIN = 400;
export const CHAT_BESIDE = 400;

/** The narrowest the files are on the right before anyone dragged their edge. */
const EDITOR_RIGHT_WIDTH = 520;

/** The page's room beside the icon bar and the panel on the left (`list`: its width while it shows). */
interface Room {

    windowWidth: number;
    list: number | undefined;
}

/** The widest the files on the right can be dragged to in this room. */
export function editorMost({ windowWidth, list }: Room): number {

    return Math.max(EDITOR_RIGHT_MIN, windowWidth - RAIL_WIDTH - (list ?? 0) - CHAT_BESIDE);
}

/** How wide the files on the right are: as dragged, else half the room. Never so wide that the session loses its own. */
export function editorWidth(dragged: number | undefined, room: Room): number {

    const half = Math.max(EDITOR_RIGHT_WIDTH, Math.round((room.windowWidth - RAIL_WIDTH - (room.list ?? 0)) / 2));

    return clampWidth(dragged ?? half, EDITOR_RIGHT_MIN, editorMost(room));
}

/** The drawer's height on a first load, and how far it can be dragged. */
export const DRAWER_MIN = 120;
export const DRAWER_MAX = 520;
export const DRAWER_HEIGHT = 220;

/** The lowest the drawer gets on its Side chat tab: room for a message box and some of the chat. The other tabs keep their own height. */
export const DRAWER_SIDE_MIN = 360;

/**
 * The least room the editor gets. With less, the panel on the left
 * closes by itself. 560 so that a 1280px window keeps the icon bar (48),
 * the panel (272), the editor (560) and the chat (400).
 */
export const EDITOR_MIN = 560;

/**
 * Window widths. Below PAGE_MIN a cover asks for a wider
 * window. Between PAGE_MIN and PAGE_WIDTH the page stays PAGE_WIDTH wide
 * and the window scrolls sideways. At 150% scale a 1920 screen gives 1280.
 */
export const PAGE_MIN = 1024;
export const PAGE_WIDTH = 1280;

/** How wide the page is drawn in a window this wide: never under PAGE_WIDTH. */
export function pageWidth(windowWidth: number): number {

    return Math.max(windowWidth, PAGE_WIDTH);
}

/** The widths and heights the edges were dragged to. */
export interface Widths {

    chat: number;

    /** The files, when they are on the right. Absent: never dragged - see `editorWidth`. */
    editor?: number;

    /** The drawer's height. */
    drawer: number;
}

const WIDTHS_KEY = "eesha.widths";

export const DEFAULT_WIDTHS: Widths = { chat: CHAT_WIDTH, drawer: DRAWER_HEIGHT };

export function clampWidth(width: number, min: number, max: number): number {

    return Math.round(Math.min(max, Math.max(min, width)));
}

/**
 * Whether the editor in the center still gets its least room with the
 * panel open: the window's width less the icon bar, the panel (when open)
 * and the chat.
 */
export function editorFits(windowWidth: number, list: number | undefined, chat: number): boolean {

    return windowWidth - RAIL_WIDTH - (list ?? 0) - chat >= EDITOR_MIN;
}

/** The same with the editor on the right: both it and the session get their least room. */
export function editorFitsRight(windowWidth: number, list: number | undefined): boolean {

    return windowWidth - RAIL_WIDTH - (list ?? 0) >= EDITOR_RIGHT_WIDTH + CHAT_BESIDE;
}

/** The widths this browser kept, or the defaults. */
export function loadWidths(): Widths {

    try {

        const saved = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? "null") as Partial<Record<keyof Widths, unknown>> | null;

        if (saved && typeof saved === "object")
            return {
                chat: typeof saved.chat === "number" ? clampWidth(saved.chat, CHAT_MIN, CHAT_MAX) : CHAT_WIDTH,
                ...(typeof saved.editor === "number" ? { editor: Math.max(EDITOR_RIGHT_MIN, Math.round(saved.editor)) } : {}),
                drawer: typeof saved.drawer === "number" ? clampWidth(saved.drawer, DRAWER_MIN, DRAWER_MAX) : DRAWER_HEIGHT
            };

    } catch {

        // Nothing saved that can be read - the defaults.
    }

    return DEFAULT_WIDTHS;
}

export function saveWidths(widths: Widths): void {

    try {

        localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths));

    } catch {

        // A browser that keeps nothing: the defaults next time.
    }
}

const PANELS_KEY = "eesha.panels";

/**
 * The old layout's sections, as a reload kept them before the icon bar:
 * where each one is now. AI changes is a view of its own; This session
 * moved to the agent's ⋯ menu, so the panel shows Sessions.
 */
const OLD_SECTIONS: Readonly<Record<string, { view?: View; drawer?: DrawerTab }>> = {
    // In the old order, top to bottom.
    sessions: { view: "sessions" },
    files: { view: "files" },
    git: { view: "git" },
    changes: { view: "changes" },
    session: {}
};

/**
 * The layout kept for this session in this browser tab (sessionStorage).
 * Nothing when no session is named, nothing was kept, or what was kept
 * cannot be read. A name that is not known any more falls back to the
 * first load's choice. What the old layout kept (its open sections) is
 * read into the new one - see OLD_SECTIONS.
 */
export function loadPanels(chatId: string | undefined): PanelState | undefined {

    if (!chatId)
        return undefined;

    try {

        const saved = JSON.parse(sessionStorage.getItem(`${PANELS_KEY}.${chatId}`) ?? "null") as { open?: unknown; view?: unknown; drawer?: unknown; side?: unknown; folds?: unknown } | null;

        if (!saved || typeof saved !== "object" || typeof saved.open !== "boolean")
            return undefined;

        if (Array.isArray(saved.folds)) {

            // Its sections top to bottom: the top one kept open wins.
            const folds: unknown[] = saved.folds;
            const top = Object.keys(OLD_SECTIONS).find(name => folds.includes(name));
            const old = top ? OLD_SECTIONS[top] : undefined;

            return { open: saved.open, view: old?.view ?? PANEL_ON_LOAD.view, ...(old?.drawer ? { drawer: old.drawer } : {}) };
        }

        // The drawer's old Changes tab is the AI changes view now.
        const view = saved.drawer === "changes" ? "changes" : VIEWS.find(one => one === saved.view) ?? PANEL_ON_LOAD.view;
        const drawer = DRAWER_TABS.find(one => one === saved.drawer);

        return { open: saved.drawer === "changes" ? true : saved.open, view, ...(drawer ? { drawer } : {}), ...(typeof saved.side === "string" ? { side: saved.side } : {}) };

    } catch {

        return undefined;
    }
}

/** Keeps the session's layout for a reload of this browser tab. No session: nothing kept. */
export function savePanels(chatId: string | undefined, state: PanelState): void {

    if (!chatId)
        return;

    try {

        sessionStorage.setItem(`${PANELS_KEY}.${chatId}`, JSON.stringify({ open: state.open, view: state.view, ...(state.drawer ? { drawer: state.drawer } : {}), ...(state.side ? { side: state.side } : {}) }));

    } catch {

        // A browser that keeps nothing: the layout as on a first load after a reload.
    }
}

const PLACE_KEY = "eesha.panelPlace";

/** The workspace the Sessions view showed last in this browser - for a page that has none of its own. */
export function loadPanelPlace(): string | undefined {

    try {

        return localStorage.getItem(PLACE_KEY) ?? undefined;

    } catch {

        return undefined;
    }
}

export function savePanelPlace(place: string): void {

    try {

        localStorage.setItem(PLACE_KEY, place);

    } catch {

        // A browser that keeps nothing: the page's own workspace next time.
    }
}

/** A group of the Sessions view that can be closed and stays closed across page loads. */
export type SessionGroupKey = "needs-you" | "waiting" | "chats";

/** In the order the Sessions view lists them. */
const SESSION_GROUPS: readonly SessionGroupKey[] = ["needs-you", "waiting", "chats"];

const CLOSED_GROUPS_KEY = "eesha.closedSessionGroups";

/**
 * The groups of the Sessions view closed last time in this browser.
 * Every row there is a link that loads a new page, so without this a
 * closed group would open again on the next click. Nothing saved, or
 * nothing that can be read: every group open.
 */
export function loadClosedGroups(): SessionGroupKey[] {

    try {

        const saved = JSON.parse(localStorage.getItem(CLOSED_GROUPS_KEY) ?? "null") as unknown;

        return Array.isArray(saved) ? SESSION_GROUPS.filter(group => saved.includes(group)) : [];

    } catch {

        return [];
    }
}

export function saveClosedGroups(closed: readonly SessionGroupKey[]): void {

    try {

        localStorage.setItem(CLOSED_GROUPS_KEY, JSON.stringify(SESSION_GROUPS.filter(group => closed.includes(group))));

    } catch {

        // A browser that keeps nothing: every group open next time.
    }
}

const PINNED_SPECS_KEY = "eesha.pinnedSpecs";

/** The specs pinned in the Specs view, by name, for each workspace's key. */
export function loadPinnedSpecs(): Record<string, string[]> {

    try {

        const saved = JSON.parse(localStorage.getItem(PINNED_SPECS_KEY) ?? "null") as unknown;

        return saved && typeof saved === "object"
            ? Object.fromEntries(Object.entries(saved).flatMap(([key, names]): [string, string[]][] => Array.isArray(names) ? [[key, names.filter(one => typeof one === "string")]] : []))
            : {};

    } catch {

        return {};
    }
}

export function savePinnedSpecs(pins: Readonly<Record<string, readonly string[]>>): void {

    try {

        localStorage.setItem(PINNED_SPECS_KEY, JSON.stringify(Object.fromEntries(Object.entries(pins).filter(([, names]) => names.length))));

    } catch {

        // A browser that keeps nothing: no spec is pinned next time.
    }
}

const GIT_TREE_KEY = "eesha.gitTree";

/** Whether the Git view showed its files as a tree last time. Nothing saved: the list. */
export function loadGitTree(): boolean {

    try {

        return localStorage.getItem(GIT_TREE_KEY) === "true";

    } catch {

        return false;
    }
}

export function saveGitTree(tree: boolean): void {

    try {

        localStorage.setItem(GIT_TREE_KEY, String(tree));

    } catch {

        // A browser that keeps nothing: the list next time.
    }
}
