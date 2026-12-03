/*
 * Recent: the sessions and specs opened last in this browser, newest
 * first, for the footer's clock (PageFooter.tsx). A session counts when
 * its page shows, a spec when its tab shows. Kept in this browser
 * (localStorage), like the panel's widths.
 */

/** One place opened: a session, or a spec of a workspace. `at`: when, in ms. */
export type RecentPlace =
    | { kind: "session"; chatId: string; at: number }
    | { kind: "spec"; workspace: string; spec: string; folder?: string; at: number };

/** A place without its time: what is being opened now. */
export type RecentVisit =
    | { kind: "session"; chatId: string }
    | { kind: "spec"; workspace: string; spec: string; folder?: string };

const KEY = "eesha.recent";

/** How many are kept: more than the five shown, since some drop out (a deleted session, the page you are on). */
export const RECENT_KEEP = 12;

/** How many the footer's popup lists. */
export const RECENT_SHOWN = 5;

/** One key per place: the same session or spec opened again replaces its old entry. */
export function recentKey(place: RecentVisit): string {

    return place.kind === "session" ? `session:${place.chatId}` : `spec:${place.workspace}|${place.folder ?? ""}|${place.spec}`;
}

/** One entry read back, or nothing when it is not one this file wrote. */
function readOne(value: unknown): RecentPlace | undefined {

    if (!value || typeof value !== "object")
        return undefined;

    const one = value as Record<string, unknown>;

    if (typeof one.at !== "number")
        return undefined;

    if (one.kind === "session" && typeof one.chatId === "string")
        return { kind: "session", chatId: one.chatId, at: one.at };

    if (one.kind === "spec" && typeof one.workspace === "string" && typeof one.spec === "string")
        return { kind: "spec", workspace: one.workspace, spec: one.spec, ...(typeof one.folder === "string" ? { folder: one.folder } : {}), at: one.at };

    return undefined;
}

/** The places kept in this browser, newest first. Nothing kept, or nothing that can be read: none. */
export function loadRecent(): RecentPlace[] {

    try {

        const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;

        return Array.isArray(saved) ? saved.map(readOne).filter((one): one is RecentPlace => one !== undefined) : [];

    } catch {

        return [];
    }
}

/** The list with this place on top, its older entry gone, and no more than RECENT_KEEP. */
export function addRecent(list: readonly RecentPlace[], visit: RecentVisit, at: number): RecentPlace[] {

    const key = recentKey(visit);

    return [{ ...visit, at } as RecentPlace, ...list.filter(one => recentKey(one) !== key)].slice(0, RECENT_KEEP);
}

/** Notes a place opened now: reads the list, puts it on top and keeps it. Returns the new list. */
export function noteRecent(visit: RecentVisit, now = Date.now()): RecentPlace[] {

    const next = addRecent(loadRecent(), visit, now);

    try {

        localStorage.setItem(KEY, JSON.stringify(next));

    } catch {

        // A browser that keeps nothing: the list lasts as long as this page.
    }

    return next;
}
