/*
 * The page's addresses.
 *
 *   /                    the start page
 *   /<workspace>         a workspace's own page. `?spec=<name>&stage=<id>`
 *                        (and `specFolder`): one stage of that spec, with
 *                        no session yet.
 *   /<workspace>/<session>
 *                        a session of that workspace, its chat full screen
 *   /<workspace>/<spec>/<session>
 *                        a session with that spec open as a tab beside it
 *                        - `?specFolder=` too when the spec is not in the
 *                        workspace's main folder
 *   /no-workspace/<session>
 *                        a session in no workspace
 *   /new                 starts a new session in No workspace and moves
 *                        to it. `?workspace=<key>`: in that workspace
 *                        instead. Made for a bookmark and for the "+" in
 *                        the header (app/newAddress.ts).
 *   /settings/<section>  Settings: general, connectors, memory, runtimes,
 *                        hooks, features, storage. Plain /settings is
 *                        General. Features opens only with `?showFF`
 *                        typed by hand: no link adds it.
 *   /eval                the Evaluator: every evaluation, and a form to
 *                        make one.
 *   /eval/<name>         one evaluation: its variants' chats side by side.
 *   /explorer            File explorer: folders and files, read only, with
 *                        no session. `?path=<folder>` opens the tree down
 *                        to that folder (shared/explorerAddress.ts).
 *   /?chat=<id>&column=1 one variant's chat with nothing around it - what
 *                        an evaluation's page shows in each column's frame.
 *   /?chat=<id>&column=side one side chat with nothing around it - what the
 *                        drawer's Side chat tab shows in its frame.
 *
 * How the workspace and session names are written, and how a session is
 * found by the last part of its id: shared/pageAddress.ts. The server
 * reads those addresses and tells the page what they show, in the page
 * itself (`eesha-route`); the page does not read the names.
 *
 * Older addresses still work: the server moves `/?chat=<id>` and
 * `/workspace?workspace=<key>` to their new ones, and a renamed workspace
 * or session to its new name. `/sdd?workspace=<key>&spec=<name>` goes on
 * to the spec's newest phase chat, or its workspace page with none yet.
 *
 * A session this tab just made has its address at once, with no name
 * yet: `/<workspace>/<id part>`. Once its first message names it, the
 * address gets the name. A session or workspace the page has not heard
 * of in any other way gets its older address, which the server moves on.
 *
 * Nothing else is in the address: opening the session
 * list, a panel section, an editor tab, a menu or a dialog leaves it as it
 * is. The workspace panel comes back after a reload as it was in this
 * browser tab (sideState.ts). The one tab an
 * address keeps is a spec.
 *
 * Moving between the start page, workspace pages, sessions and the
 * Settings sections does not load the page again (`goTo`): the address
 * changes, a Back entry is added, and the page is drawn afresh for the
 * new address - as a reload would, without one. Back and Forward move the
 * same way. Moving to or from the Evaluator, File explorer or an older
 * `/sdd` link is a real page load, and so is an address the page cannot read itself (the
 * server then says what it shows).
 *
 * A move from one Settings section to another is lighter still: only the
 * section changes (`onSettingsMove`), and the rest of the page stays as
 * it is. A link to the section already on screen does nothing.
 */

import type { ChatRow, Workspace } from "../server/protocol";
import { EXPLORER_PATH } from "../shared/explorerAddress";
import { chatPath, type PageRoute, resolveAddress, workspaceParts, workspacePath } from "../shared/pageAddress";

/** The sessions and workspaces addresses are made from - see `setAddressBook`. */
let book: { chats: ReadonlyMap<string, ChatRow>; workspaces: readonly Workspace[]; parts: ReadonlyMap<string, string> } = { chats: new Map(), workspaces: [], parts: new Map() };

/**
 * Gives the address makers the lists the page has, so `chatAddress` and
 * `workspaceAddress` can write names. The page calls it each time the
 * lists change, before anything draws from them.
 */
export function setAddressBook(chats: readonly ChatRow[], workspaces: readonly Workspace[]): void {

    book = { chats: new Map(chats.map(chat => [chat.chatId, chat])), workspaces, parts: workspaceParts(workspaces) };
}

/**
 * The sessions this tab just made, by id: the workspace each is in ("" for
 * No workspace). A new session is not in the chat list until a message is
 * sent, so this is how its address (`/<workspace>/<id part>`, with no
 * name yet) is written and read, and how the page knows its workspace
 * before the server says it. Kept outside the page: the move to the new
 * session draws the page afresh.
 */
const madeChats = new Map<string, string>();

/** A session this tab just made is in `workspace` (none: No workspace). */
export function rememberMadeChat(chatId: string, workspace: string | undefined): void {

    madeChats.set(chatId, workspace ?? "");
}

/**
 * A session's workspace ("" for No workspace) as this page knows it
 * before the session's details come: one this tab made, or the one the
 * server named with the page (after a reload). Nothing: neither.
 */
export function earlyChatPlace(chatId: string): string | undefined {

    const route = pageRoute();

    return madeChats.get(chatId) ?? (route && "chat" in route && route.chat === chatId ? route.place : undefined);
}

/** The sessions this tab made that the chat list does not have yet, as addresses need them. */
function madeRows(): Pick<ChatRow, "chatId" | "title" | "workspace">[] {

    return [...madeChats].filter(([chatId]) => !book.chats.has(chatId)).map(([chatId, workspace]) => ({ chatId, title: "", ...(workspace ? { workspace } : {}) }));
}

/**
 * What the address shows: what the server said when the page loaded,
 * then what `goTo` and Back found. No route: an address read from its
 * query (the start page, Settings, the older ones).
 */
let routeRead: { route?: PageRoute } | undefined;

function pageRoute(): PageRoute | undefined {

    if (!routeRead) {

        const text = typeof document !== "undefined" ? document.querySelector("meta[name=\"eesha-route\"]")?.getAttribute("content") : undefined;

        try {

            routeRead = { ...(text ? { route: JSON.parse(text) as PageRoute } : {}) };

        } catch {

            routeRead = {};
        }
    }

    return routeRead.route;
}

export const SETTINGS_SECTIONS = ["general", "connectors", "memory", "runtimes", "hooks", "machines", "environment", "features", "storage"] as const;

export type SettingsSection = typeof SETTINGS_SECTIONS[number];

/** The section a plain `/settings` opens. */
export const FIRST_SECTION: SettingsSection = "general";

/** Every path that shows Settings - the server sends the page for these too. */
export const SETTINGS_PATHS: readonly string[] = [
    "/settings",
    ...SETTINGS_SECTIONS.map(section => `/settings/${section}`)
];

/** The Settings section an address path names. Nothing: the start page or a session. */
export function pageOfPath(pathname: string): SettingsSection | undefined {

    const name = pathname.replace(/^\/+|\/+$/g, "");

    if (name === "settings")
        return FIRST_SECTION;

    const section = /^settings\/([a-z]+)$/.exec(name)?.[1];

    return section !== undefined && (SETTINGS_SECTIONS as readonly string[]).includes(section)
        ? section as SettingsSection
        : undefined;
}

/** A spec open as a tab: its name, and its folder when that is not the workspace's main folder. */
export interface SpecInAddress {
    spec: string;
    folder?: string;

    /** One stage of it, by its id. Only on a workspace's page. */
    stage?: string;
}

/** The spec tab's part of an address - see the list at the top. */
function specQuery(query: URLSearchParams, spec: SpecInAddress | undefined): void {

    if (!spec)
        return;

    query.set("spec", spec.spec);

    if (spec.folder)
        query.set("specFolder", spec.folder);

    if (spec.stage)
        query.set("stage", spec.stage);
}

/** A session's address, or the start page's with none. `spec`: a spec of its workspace open as a tab. */
export function chatAddress(chatId: string | undefined, spec?: SpecInAddress): string {

    if (!chatId)
        return "/";

    const known = book.chats.get(chatId) ?? madeRows().find(one => one.chatId === chatId);

    if (known)
        return chatPath(known, book.parts, spec);

    // The address on screen already names it (a reload of a new session's
    // address, which the server found): it stays.
    const route = pageRoute();

    if (!spec && route && "chat" in route && route.chat === chatId && !route.spec)
        return `${location.pathname}${location.search}`;

    const query = new URLSearchParams({ chat: chatId });

    specQuery(query, spec);

    return `/?${query}`;
}

/** The spec tab the browser's address names now, on a session or a workspace page. */
export function specInAddress(): SpecInAddress | undefined {

    const route = pageRoute();

    if (route)
        return route.spec;

    const query = new URLSearchParams(location.search);
    const spec = query.get("spec") || undefined;
    const folder = query.get("specFolder") || undefined;
    const stage = query.get("stage") || undefined;

    return spec && location.pathname.replace(/\/+$/, "") !== SDD_PATH ? { spec, ...(folder ? { folder } : {}), ...(stage ? { stage } : {}) } : undefined;
}

/**
 * The query word that opens the Features section of Settings. Only typed
 * by hand: no link in the app adds it. Without it, `/settings/features`
 * opens General.
 */
export const SHOW_FEATURES = "showFF";

/** Whether a query has `showFF` in it. Any value counts, an empty one too. */
export function showsFeatures(search: string): boolean {

    return new URLSearchParams(search).has(SHOW_FEATURES);
}

/** A Settings section's address. */
export function settingsAddress(section: SettingsSection = FIRST_SECTION): string {

    return `/settings/${section}`;
}

/** The SDD module's path. */
export const SDD_PATH = "/sdd";

/** A workspace page's path. */
export const WORKSPACE_PATH = "/workspace";

/** The Evaluator's path. One evaluation is `/eval/<name>`, which the server sends the page for too. */
export const EVAL_PATH = "/eval";

/** The address that starts a new session - see the list at the top. */
export const NEW_PATH = "/new";

/** Every path the server sends the page for. */
export const PAGE_PATHS: readonly string[] = ["/", ...SETTINGS_PATHS, SDD_PATH, WORKSPACE_PATH, EVAL_PATH, EXPLORER_PATH, NEW_PATH];

/** The address that starts a new session: in No workspace, or in the workspace with this key. */
export function newSessionAddress(workspace?: string): string {

    return workspace ? `${NEW_PATH}?${new URLSearchParams({ workspace })}` : NEW_PATH;
}

/**
 * What a `/new` address asks for. Nothing: not that address. `workspace`
 * is absent for No workspace.
 */
export function newSessionOfAddress(pathname: string, search: string): { workspace?: string } | undefined {

    if (pathname.replace(/\/+$/, "") !== NEW_PATH)
        return undefined;

    const workspace = new URLSearchParams(search).get("workspace") || undefined;

    return workspace ? { workspace } : {};
}

/**
 * What one evaluation's page shows, said in its address:
 *
 *   /eval/<name>                  every variant's chat, side by side
 *   /eval/<name>?variant=<v>      one variant's chat, as wide as the page
 *   /eval/<name>?view=report      the report
 */
export interface EvalShown {

    report?: boolean;

    /** One variant alone, by its name. Not read on the report. */
    variant?: string;
}

/** The Evaluator's address, or one evaluation's - see {@link EvalShown}. */
export function evalAddress(name?: string, shown: EvalShown = {}): string {

    if (!name)
        return EVAL_PATH;

    const query = shown.report ? "?view=report" : shown.variant ? `?${new URLSearchParams({ variant: shown.variant })}` : "";

    return `${EVAL_PATH}/${encodeURIComponent(name)}${query}`;
}

/** What an evaluation's address asks to show. */
export function evalShownOfAddress(search: string): EvalShown {

    const query = new URLSearchParams(search);

    if (query.get("view") === "report")
        return { report: true };

    const variant = query.get("variant");

    return variant ? { variant } : {};
}

/**
 * What an Evaluator address names. Nothing: not the Evaluator. With no
 * `name`: the list of evaluations.
 */
export function evalOfAddress(pathname: string): { name?: string } | undefined {

    const path = pathname.replace(/\/+$/, "");

    if (path === EVAL_PATH)
        return {};

    if (!path.startsWith(`${EVAL_PATH}/`))
        return undefined;

    const name = decodeURIComponent(path.slice(EVAL_PATH.length + 1));

    return name && !name.includes("/") ? { name } : undefined;
}

/** The Evaluator address the browser's address names now. */
export function evalInAddress(): { name?: string } | undefined {

    return evalOfAddress(location.pathname);
}

/** The address of one variant's chat with nothing around it - a column's frame. */
export function columnAddress(chatId: string): string {

    return `/?${new URLSearchParams({ chat: chatId, column: "1" })}`;
}

/** The address of one side chat with nothing around it - the drawer's frame. */
export function sideAddress(chatId: string): string {

    return `/?${new URLSearchParams({ chat: chatId, column: "side" })}`;
}

/** Whether a query asks for a chat with nothing around it. */
export function columnOfAddress(search: string): boolean {

    const column = new URLSearchParams(search).get("column");

    return (column === "1" || column === "side") && Boolean(new URLSearchParams(search).get("chat"));
}

/** Whether the browser's address is a side chat's frame. */
export function sideInAddress(): boolean {

    return columnInAddress() && new URLSearchParams(location.search).get("column") === "side";
}

/** Whether the browser's address is a column's frame. */
export function columnInAddress(): boolean {

    return columnOfAddress(location.search);
}

/** A workspace page's address, by the workspace's key. `spec`: a spec of it open as a tab. */
export function workspaceAddress(key: string, spec?: SpecInAddress): string {

    const named = workspacePath(key, book.parts, spec);

    if (named)
        return named;

    const query = new URLSearchParams({ workspace: key });

    specQuery(query, spec);

    return `${WORKSPACE_PATH}?${query}`;
}

/**
 * The workspace a path and query name, by its key. Nothing: not a
 * workspace page. An empty key is a workspace page with no workspace -
 * the page says so.
 */
export function workspaceOfAddress(pathname: string, search: string): string | undefined {

    if (pathname.replace(/\/+$/, "") !== WORKSPACE_PATH)
        return undefined;

    return new URLSearchParams(search).get("workspace") ?? "";
}

/** The workspace page the browser's address names now. */
export function workspaceInAddress(): string | undefined {

    const route = pageRoute();

    if (route)
        return "workspace" in route ? route.workspace : undefined;

    return workspaceOfAddress(location.pathname, location.search);
}

/**
 * What an SDD address names: a workspace by its key, and a spec in it.
 * The rest only with a spec: the folder it is in when that is not the
 * workspace's main folder, and a phase or one session of it to show
 * first.
 */
export interface SddAddress {

    workspace?: string;

    spec?: string;

    folder?: string;

    phase?: string;

    /** A session: its owner (a phase id, or `implement@wave:2`), and which of its sessions - absent for the one still open. */
    session?: { ownerId: string; iteration?: number };
}

/** What an SDD address can name after the spec - see {@link SddAddress}. */
export type SddAddressMore = Pick<SddAddress, "folder" | "phase" | "session">;

/** An SDD address: a spec of a workspace, or with no spec the workspace's specs only. */
export function sddAddress(workspace: string | undefined, spec?: string, more: SddAddressMore = {}): string {

    const query = new URLSearchParams({ ...(workspace ? { workspace } : {}), ...(workspace && spec ? { spec } : {}) });

    if (workspace && spec) {

        if (more.folder)
            query.set("folder", more.folder);

        if (more.phase)
            query.set("phase", more.phase);

        if (more.session) {

            query.set("session", more.session.ownerId);

            if (more.session.iteration !== undefined)
                query.set("n", String(more.session.iteration));
        }
    }

    const text = query.toString();

    return text ? `${SDD_PATH}?${text}` : SDD_PATH;
}

/** The SDD address in a path and query. Nothing: not the SDD module. */
export function sddOfAddress(pathname: string, search: string): SddAddress | undefined {

    if (pathname.replace(/\/+$/, "") !== SDD_PATH)
        return undefined;

    const query = new URLSearchParams(search);
    const workspace = query.get("workspace") || undefined;
    const spec = workspace ? query.get("spec") || undefined : undefined;

    if (!workspace || !spec)
        return { ...(workspace ? { workspace } : {}) };

    const folder = query.get("folder") || undefined;
    const phase = query.get("phase") || undefined;
    const ownerId = query.get("session") || undefined;
    const iteration = Number(query.get("n"));

    return {
        workspace,
        spec,
        ...(folder ? { folder } : {}),
        ...(phase ? { phase } : {}),
        ...(ownerId ? { session: { ownerId, ...(Number.isInteger(iteration) && iteration > 0 ? { iteration } : {}) } } : {})
    };
}

/** The SDD address the browser's address names now. */
export function sddInAddress(): SddAddress | undefined {

    return sddOfAddress(location.pathname, location.search);
}

/** The Settings section the browser's address names now. */
export function pageInAddress(): SettingsSection | undefined {

    return pageOfPath(location.pathname);
}

/** The session the browser's address names now. */
export function chatInAddress(): string | undefined {

    const route = pageRoute();

    if (route)
        return "chat" in route ? route.chat : undefined;

    return new URLSearchParams(location.search).get("chat") || undefined;
}

/**
 * The spec the page is about, with its workspace's key: a session's own
 * spec or the one beside it, or a stage's. Known before anything is read
 * from the server - see app/carried.ts. No workspace: a session made a
 * moment ago, which the chat list does not have yet. Nothing: a page with
 * no spec.
 */
export function specOnAddress(): { workspace?: string; spec: string; folder?: string } | undefined {

    const chatId = chatInAddress();
    const row = chatId ? book.chats.get(chatId) : undefined;
    const workspace = chatId ? row?.workspace ?? earlyChatPlace(chatId) : workspaceInAddress();
    const spec = specInAddress() ?? row?.spec;

    return spec ? { ...(workspace ? { workspace } : {}), spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) } : undefined;
}

/** Paths that are always a real page load: they are pages of their own, or the server sends them on. */
function loadsItself(pathname: string): boolean {

    const path = pathname.replace(/\/+$/, "") || "/";

    return evalOfAddress(path) !== undefined || path === SDD_PATH || path === EXPLORER_PATH || path === NEW_PATH;
}

/**
 * What an address shows, read here with no page load. Nothing: it needs
 * one - another site, a page of its own (the Evaluator, `/sdd`), a
 * column's frame, or a name this page has not heard of.
 */
export function routeOf(address: string, base: string = location.href): { route?: PageRoute; address: string } | undefined {

    let url: URL;

    try {

        url = new URL(address, base);

    } catch {

        return undefined;
    }

    if (url.origin !== new URL(base).origin || loadsItself(url.pathname) || columnOfAddress(url.search) || url.searchParams.has("key"))
        return undefined;

    const written = `${url.pathname}${url.search}`;

    // The start page, a session by its id, a workspace page by its key,
    // and a Settings section: read from the address, as when the page loads.
    if (url.pathname === "/" || url.pathname.replace(/\/+$/, "") === WORKSPACE_PATH || pageOfPath(url.pathname) !== undefined)
        return { address: written };

    const found = resolveAddress(url.pathname, url.search, [...book.chats.values(), ...madeRows()], book.workspaces);

    return found ? { route: found.route, address: found.address } : undefined;
}

type MoveListener = () => void;

const moveListeners = new Set<MoveListener>();

/** Called after each move with no page load - the page draws itself again for the new address. */
export function onPageMove(listener: MoveListener): () => void {

    moveListeners.add(listener);

    return () => moveListeners.delete(listener);
}

type SettingsMoveListener = () => void;

const settingsMoveListeners = new Set<SettingsMoveListener>();

/**
 * Called after a move from one Settings section to another. The page is
 * not drawn afresh for it: the listener shows the new section in place.
 * With no listener, such a move draws the page afresh like any other.
 */
export function onSettingsMove(listener: SettingsMoveListener): () => void {

    settingsMoveListeners.add(listener);

    return () => settingsMoveListeners.delete(listener);
}

/** A move from the Settings section on screen to another one, which the page shows in place. */
function inSettings(pathname: string): boolean {

    return settingsMoveListeners.size > 0 && shownPath !== undefined && pageOfPath(shownPath) !== undefined && pageOfPath(pathname) !== undefined;
}

/** The path on screen: where a move starts from. */
let shownPath: string | undefined = typeof location !== "undefined" ? location.pathname : undefined;

function moved(route: PageRoute | undefined): void {

    shownPath = location.pathname;
    routeRead = { ...(route ? { route } : {}) };

    for (const listener of moveListeners)
        listener();
}

/** The move was from one Settings section to another: only the section changes. */
function movedInSettings(): void {

    shownPath = location.pathname;
    routeRead = {};

    for (const listener of settingsMoveListeners)
        listener();
}

/**
 * Goes to an address: with no page load when this page can show it
 * (see `routeOf`), else a real one. `replace`: no Back entry - for a
 * page that sends you on by itself.
 */
export function goTo(address: string, replace = false): void {

    const found = moveListeners.size ? routeOf(address) : undefined;

    if (!found)
        return replace ? location.replace(address) : location.assign(address);

    const here = `${location.pathname}${location.search}`;

    // Another Settings section: shown in place. The same one: nothing to do.
    if (inSettings(new URL(found.address, location.href).pathname)) {

        if (here === found.address)
            return;

        if (replace)
            history.replaceState(null, "", found.address);
        else
            history.pushState(null, "", found.address);

        return movedInSettings();
    }

    // The address on screen again (the session shown in another tab, say): drawn afresh, with no new Back entry.
    if (replace || here === found.address)
        history.replaceState(null, "", found.address);
    else
        history.pushState(null, "", found.address);

    moved(found.route);
}

/**
 * Back and Forward: the page is drawn for the address they went to -
 * with no page load when it can be, else a real one.
 */
export function followHistory(): () => void {

    const onPop = (): void => {

        const found = routeOf(location.href);

        if (!found)
            return location.reload();

        if (inSettings(location.pathname))
            return movedInSettings();

        moved(found.route);
    };

    addEventListener("popstate", onPop);

    return () => removeEventListener("popstate", onPop);
}

/**
 * A click on a link this page can show: goes there with no page load.
 * A click with Ctrl, Shift, Alt or the middle button, a link to a new
 * browser tab, a download and a link to the same page with only a `#`
 * are not handled here: newWindow.ts opens most of those in a new app
 * window, and the browser keeps the rest.
 *
 * Heard before the page's own handlers (the capture phase): a menu or a
 * popover stops the click going further up, and its links would load
 * the page. So a link whose own click does something else instead must
 * not point at an address this page reads - use `#`, or a button.
 */
export function followLinks(): () => void {

    const onClick = (event: MouseEvent): void => {

        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
            return;

        const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;

        if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download"))
            return;

        const url = new URL(link.href, location.href);

        if (url.hash && url.pathname === location.pathname && url.search === location.search)
            return;

        if (!routeOf(url.href))
            return;

        event.preventDefault();
        goTo(url.href);
    };

    addEventListener("click", onClick, true);

    return () => removeEventListener("click", onClick, true);
}
