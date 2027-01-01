import * as fs from "fs";
import * as path from "path";

import { logger } from "../core/logging/logger";
import { ARTIFACTS_END, type DesignPage, type DesignScreen, isHtmlName, isSystemPath, type PartUse, SYSTEM_FILE } from "../shared/design";
import type { MadeFile } from "../shared/chatMessages";
import { designScript } from "./designScript";
import { changedSource, checkChange, markedSource, stampOf } from "./designSource";
import { changedSystem, partsUsed, systemParts, withSystem } from "./designSystem";
import { eeshaPath, writeAtomic } from "./paths";
import { readSession, sessionIds } from "./sessions";
import { moveToTrash } from "./storage";

/*
 * A session's artifacts folder: ~/.eesha/sessions/<chat id>-artifacts,
 * beside the session's own file. The AI keeps the designs it makes there
 * and may read and write in it without asking, at every permission level.
 * An HTML page right in the folder is a design: it opens as a tab.
 */

/** The artifacts folder of one session. */
export function artifactsDir(chatId: string): string {

    return eeshaPath("sessions", `${chatId}${ARTIFACTS_END}`);
}

/** Where the versions of the designs in one artifacts folder are kept - see designVersions.ts. Not in that folder: the AI may write there. */
export function versionsDir(folder: string): string {

    return eeshaPath("design-versions", path.basename(folder).slice(0, -ARTIFACTS_END.length));
}

/** The real path of the artifacts folder a design is in, also when the design is gone. Nothing for any other path. */
export function designFolder(asked: unknown): string | undefined {

    if (typeof asked !== "string" || !path.isAbsolute(asked) || !isHtmlName(asked))
        return undefined;

    try {

        const real = fs.realpathSync(path.dirname(asked));

        return path.dirname(real) === fs.realpathSync(eeshaPath("sessions")) && real.endsWith(ARTIFACTS_END) ? real : undefined;

    } catch {

        return undefined;
    }
}

/** The largest design the page shows: one file holds its pictures too. */
const DESIGN_MAX_BYTES = 10 * 1024 * 1024;

/** The designs in a folder: each one's full path, and a mark that changes when the file does. */
export function designsIn(folder: string): Map<string, string> {

    const found = new Map<string, string>();

    let names: string[];

    try {

        names = fs.readdirSync(folder);

    } catch {

        return found;
    }

    for (const name of names.filter(isHtmlName)) {

        const file = path.join(folder, name);
        const stat = fs.statSync(file, { throwIfNoEntry: false });

        if (stat?.isFile())
            found.set(file, `${stat.mtimeMs}|${stat.size}`);
    }

    return found;
}

/**
 * Every file in an artifacts folder, and in the folders inside it, for
 * the footer's list. Not what is in `node_modules` or in a folder whose
 * name starts with a dot: tools make those, and they can hold thousands
 * of files. Links are not followed.
 */
export function filesIn(folder: string): MadeFile[] {

    const found: MadeFile[] = [];

    const look = (inside: string) => {

        let entries: fs.Dirent[];

        try {

            entries = fs.readdirSync(path.join(folder, inside), { withFileTypes: true });

        } catch {

            return;
        }

        for (const entry of entries) {

            const name = inside ? `${inside}/${entry.name}` : entry.name;

            if (entry.isDirectory()) {

                if (entry.name !== "node_modules" && !entry.name.startsWith("."))
                    look(name);

                continue;
            }

            const file = path.join(folder, name);
            const stat = entry.isFile() ? fs.statSync(file, { throwIfNoEntry: false }) : undefined;

            if (stat)
                found.push({ path: file, name, at: stat.mtimeMs });
        }
    };

    look("");

    return found;
}

/**
 * What a design may do in its frame. It is made by an AI, so it is not
 * trusted: `sandbox` gives it an origin of its own, with no way to the
 * page, its cookie or the server, also when the address is opened by
 * itself. It may run its own scripts, and load nothing from the network.
 */
export const DESIGN_POLICY = [
    "sandbox allow-scripts allow-forms",
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'"
].join("; ");

/** The real path of a design: an HTML file right in an artifacts folder, with links followed. Nothing for any other path. */
function realDesign(asked: unknown): string | undefined {

    if (typeof asked !== "string" || !path.isAbsolute(asked))
        return undefined;

    try {

        const real = fs.realpathSync(asked);
        const parts = path.relative(fs.realpathSync(eeshaPath("sessions")), real).split(path.sep);

        if (parts.length !== 2 || !parts[0]!.endsWith(ARTIFACTS_END) || !isHtmlName(parts[1]!))
            return undefined;

        const stat = fs.statSync(real);

        return stat.isFile() && stat.size <= DESIGN_MAX_BYTES ? real : undefined;

    } catch {

        return undefined;
    }
}

/** How much of a page is read for its size and its place: both are in its head. */
const HEAD_BYTES = 64 * 1024;

/** What a page says about itself in its head: `<meta name="eesha-screen" content="phone">` and `<meta name="eesha-page" content="2">`. */
function aboutPage(file: string): { screen?: DesignScreen; place: number } {

    const head = Buffer.alloc(HEAD_BYTES);
    const open = fs.openSync(file, "r");

    try {

        const text = head.toString("utf8", 0, fs.readSync(open, head, 0, HEAD_BYTES, 0));
        const said = (name: string) => new RegExp(`<meta\\s+name=["']eesha-${name}["']\\s+content=["']([a-z0-9]{1,8})["']`, "i").exec(text)?.[1]?.toLowerCase();
        const screen = said("screen");

        return {
            ...(screen === "desktop" || screen === "tablet" || screen === "phone" ? { screen } : {}),
            place: Number(said("page")) || Number.MAX_SAFE_INTEGER
        };

    } finally {

        fs.closeSync(open);
    }
}

/** The design system beside a design. Nothing: the session has none. */
const systemOf = (design: string): string | undefined => realDesign(path.join(path.dirname(design), SYSTEM_FILE));

/** Every page in the folder of one design, in the order the AI gave them; those with no place last, by name. The design system comes first. */
export function designPages(asked: unknown): DesignPage[] {

    if (typeof asked !== "string" || !path.isAbsolute(asked))
        return [];

    const folder = path.dirname(asked);

    return [...designsIn(folder).keys()]
        .filter(file => realDesign(file))
        .map(file => ({ path: file, ...aboutPage(file), ...(isSystemPath(file) ? { place: 0 } : {}) }))
        .sort((a, b) => a.place - b.place || a.path.localeCompare(b.path))
        .map(({ place: _place, ...page }) => page);
}

/** The components of the design system beside one design, and how often the pages use them. */
export function designParts(asked: unknown): PartUse[] {

    const pages = designPages(asked).map(page => page.path);
    const system = pages.find(isSystemPath);

    if (!system)
        return [];

    const source = fs.readFileSync(system, "utf8");
    const used = pages.filter(page => page !== system).map(page => partsUsed(fs.readFileSync(page, "utf8"), source));

    return [...systemParts(source).keys()].map(name => {

        const counts = used.map(page => page.get(name) ?? 0).filter(Boolean);

        return { name, times: counts.reduce((all, one) => all + one, 0), pages: counts.length };
    });
}

/**
 * A design's page for its frame: the file with its marks
 * (designSource.ts), what it has from the design system
 * (designSystem.ts), and the script that picks and changes its parts.
 */
export function designPage(asked: string | null): string | undefined {

    const file = realDesign(asked);

    if (!file)
        return undefined;

    const isSystem = isSystemPath(file);
    const systemFile = isSystem ? undefined : systemOf(file);

    return drawnPage({ source: fs.readFileSync(file, "utf8"), isSystem, system: systemFile && fs.readFileSync(systemFile, "utf8"), file, systemFile });
}

/** A page for its frame, from its text and the design system's. With no files, it is an older version: there is nothing to take back in it. */
export function drawnPage({ source, isSystem, system, file, systemFile }: {
    source: string;
    isSystem: boolean;
    system: string | undefined;
    file?: string;
    systemFile?: string | undefined;
}): string {

    const stamp = stampOf(source);
    const systemStamp = system === undefined ? "" : stampOf(system);

    const script = designScript
        .replace("__STAMP__", stamp)
        .replace("__UNDO__", String(file === undefined ? 0 : lastUndo(file, stamp)))
        .replace("__SYSTEM_STAMP__", systemStamp)
        .replace("__SYSTEM_UNDO__", String(systemFile === undefined ? 0 : lastUndo(systemFile, systemStamp)))
        .replace("__IS_SYSTEM__", String(isSystem))
        .replace("__PARTS__", [...systemParts(isSystem ? source : system ?? "").keys()].join(" "));

    return `${system === undefined ? markedSource(source) : withSystem(source, system)}\n<script>${script}</script>\n`;
}

/**
 * The changes by hand that can be taken back, per file, oldest first: the
 * text before each one, and the stamp of the text after it. Kept while
 * the server runs. A change by the AI ends them: its text has another stamp.
 */
const undos = new Map<string, { before: string; after: string; order: number }[]>();

/** Counts the changes by hand, over all files: the page takes back the latest one first, in whichever file it is. */
let changes = 0;

const UNDO_MAX = 50;

/** The number of the last change by hand that can be taken back. 0: none. */
function lastUndo(file: string, stamp: string): number {

    const last = undos.get(file)?.at(-1);

    return last?.after === stamp ? last.order : 0;
}

/** What a change by hand gives the design's tab. `undo`: the number of the last change that can be taken back, see {@link lastUndo}. */
export type DesignSaved = { stamp: string; after: number; by: number; undo: number } | { problem: string };

const GONE = "This design is not there any more.";

const NOT_SAVED = "The design could not be saved. Another program may be using its file. Try again.";

/**
 * Writes a design. Windows refuses to replace a file while another
 * program reads it - a virus scanner, the AI - so it tries again for a
 * moment. False: not written, and the file is as it was.
 */
export function saveDesign(file: string, text: string): boolean {

    for (let tries = 1; ; tries++) {

        try {

            writeAtomic(file, text);

            return true;

        } catch {

            if (tries === SAVE_TRIES)
                return false;

            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SAVE_WAIT_MS);
        }
    }
}

const SAVE_TRIES = 10;
const SAVE_WAIT_MS = 20;

/** Makes one change by hand in a design's file. Refused when the file is not the one the person was looking at. */
export function changeDesign(asked: unknown, stamp: unknown, sent: unknown): DesignSaved {

    const file = realDesign(asked);
    const change = checkChange(sent);

    if (!file || !change)
        return { problem: file ? "That change cannot be made by hand. Ask for it in a comment." : GONE };

    const source = fs.readFileSync(file, "utf8");

    if (stampOf(source) !== stamp)
        return { problem: "The design changed meanwhile, so your change was not saved. Make it again." };

    // A component or a named value is only in the design system's file.
    const changed = !("at" in change) ? isSystemPath(file) ? changedSystem(source, change) : undefined : changedSource(source, change);

    if (!changed)
        return { problem: "That part is not in the file any more." };

    if (!saveDesign(file, changed.source))
        return { problem: NOT_SAVED };

    const after = stampOf(changed.source);
    const before = lastUndo(file, stampOf(source)) ? undos.get(file)! : [];

    undos.set(file, [...before, { before: source, after, order: ++changes }].slice(-UNDO_MAX));

    return { stamp: after, after: changed.after, by: changed.by, undo: lastUndo(file, after) };
}

/** Takes back the last change by hand. */
export function undoDesign(asked: unknown): { undo: number } | { problem: string } {

    const file = realDesign(asked);

    if (!file)
        return { problem: GONE };

    if (!lastUndo(file, stampOf(fs.readFileSync(file, "utf8"))))
        return { problem: "There is no change of yours to take back: the AI changed the design after it." };

    const last = undos.get(file)!.at(-1)!;

    // Only once it is written: else the step would be lost.
    if (!saveDesign(file, last.before))
        return { problem: NOT_SAVED };

    undos.get(file)!.pop();

    return { undo: lastUndo(file, stampOf(last.before)) };
}

/**
 * A session was deleted: its artifacts folder goes to ~/.eesha/trash. A
 * copy made by Go back uses the folder of the session it was copied from,
 * so the folder stays while any session uses it. Its versions go with
 * it. Call it after the session's own file is gone. `owner`: the session the folder is named by.
 */
export async function dropArtifacts(owner: string): Promise<void> {

    const folder = artifactsDir(owner);

    if (sessionIds().some(id => id === owner || readSession(id)?.scratchOf === owner))
        return;

    for (const one of [folder, versionsDir(folder)].filter(there => fs.existsSync(there)))
        try {

            if (fs.readdirSync(one).length)
                await moveToTrash(one);
            else
                fs.rmdirSync(one);

        } catch (error) {

            logger.warning(`Eesha Code: could not move ${one} to the trash. ${(error as Error).message}`);
        }
}
