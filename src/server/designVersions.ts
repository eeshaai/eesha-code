import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import { logger } from "../core/logging/logger";
import { type DesignPage, type DesignVersion, isHtmlName, isSystemPath } from "../shared/design";
import { designFolder, designPages, drawnPage, saveDesign, versionsDir } from "./artifacts";
import { readJson, writeAtomic } from "./paths";

/*
 * The versions of a session's designs: all its pages as they were after
 * each change. They are in ~/.eesha/design-versions/<session id>, not in
 * the artifacts folder: the AI may write there, and a version is what
 * brings back a page the AI spoiled.
 *
 * list.json has the versions, oldest first. The last one is what the
 * pages are now. Each page's text is a file named by its hash, so a page
 * that did not change is kept once.
 *
 * Changes by hand that follow each other are one version.
 */

/** How many versions a session keeps. The oldest go first. */
const VERSIONS_MAX = 50;

/** How much of a message names a version. */
const TEXT_MAX = 80;

/** One page in a version. */
interface KeptPage extends Pick<DesignPage, "screen"> {
    name: string;
    hash: string;
}

interface Kept extends Omit<DesignVersion, "pages"> {
    pages: KeptPage[];
}

const KINDS: readonly unknown[] = ["start", "ai", "hand", "back"];

const isKept = (value: unknown): value is Kept => {

    const one = value as Partial<Kept> | null | undefined;

    return !!one && typeof one === "object" && Number.isInteger(one.n) && typeof one.at === "number" && KINDS.includes(one.kind) && Array.isArray(one.pages)
        && one.pages.every(page => page && isHtmlName(String(page.name)) && path.basename(page.name) === page.name && /^[0-9a-f]{64}$/.test(page.hash));
};

const listFile = (store: string) => path.join(store, "list.json");
const textFile = (store: string, hash: string) => path.join(store, `${hash}.html`);

function readList(store: string): Kept[] {

    const list = readJson(listFile(store));

    return Array.isArray(list) ? list.filter(isKept) : [];
}

const samePages = (one: readonly KeptPage[], other: readonly KeptPage[]) =>
    one.length === other.length && one.every(page => other.some(there => there.name === page.name && there.hash === page.hash));

/** Writes the list, and deletes the texts no version has any more. */
function writeList(store: string, list: readonly Kept[]): void {

    writeAtomic(listFile(store), JSON.stringify(list));

    const used = new Set(list.flatMap(one => one.pages.map(page => `${page.hash}.html`)));

    for (const name of fs.readdirSync(store))
        if (isHtmlName(name) && !used.has(name))
            fs.rmSync(path.join(store, name), { force: true });
}

/** What names a version the AI made: the person's words, without what a comment says about the part. */
export function versionText(message: string): string | undefined {

    const words = /^Comment on the design `/.test(message) ? message.slice(message.indexOf("\n\n") + 2) : message;
    const line = words.replace(/\s+/g, " ").trim();

    return line.length > TEXT_MAX ? `${line.slice(0, TEXT_MAX - 1)}…` : line || undefined;
}

/**
 * Keeps the pages as they are now as a version, when they are not what
 * the last one has. `asked`: one of the pages, or any name in their
 * folder. True: the versions changed. Never throws: a design that could
 * not be kept must not stop a turn or a change.
 */
export function keepVersion(asked: unknown, why: Pick<DesignVersion, "kind" | "text" | "of">): boolean {

    const folder = designFolder(asked);

    if (!folder)
        return false;

    const store = versionsDir(folder);

    try {

        const pages = designPages(asked).map(({ path: file, screen }) => {

            const text = fs.readFileSync(file, "utf8");

            return { text, kept: { name: path.basename(file), hash: crypto.createHash("sha256").update(text).digest("hex"), ...(screen ? { screen } : {}) } };
        });

        const now = pages.map(page => page.kept);
        const list = readList(store);
        const last = list.at(-1);

        if (last ? samePages(last.pages, now) : !now.length)
            return false;

        for (const { text, kept } of pages)
            if (!fs.existsSync(textFile(store, kept.hash)))
                writeAtomic(textFile(store, kept.hash), text);

        const next: Kept = { n: (last?.n ?? 0) + 1, at: Date.now(), ...why, pages: now };

        if (why.kind === "hand" && last?.kind === "hand") {

            list.pop();

            // Everything done by hand was taken back: that is the version before.
            if (!list.length || !samePages(list.at(-1)!.pages, now))
                list.push({ ...next, n: last.n });

        } else
            list.push(next);

        writeList(store, list.slice(-VERSIONS_MAX));

        return true;

    } catch (error) {

        logger.warning(`Eesha Code: a version of the designs in ${folder} could not be kept. ${(error as Error).message}`);

        return false;
    }
}

/** Whether the designs beside this one have any version yet. */
export function hasVersions(asked: unknown): boolean {

    const folder = designFolder(asked);

    return folder !== undefined && readList(versionsDir(folder)).length > 0;
}

/** The versions of the designs beside this one, oldest first. */
export function designVersions(asked: unknown): DesignVersion[] {

    const folder = designFolder(asked);

    // The folder as the page names it, so a page has the same path in each version.
    return folder
        ? readList(versionsDir(folder)).map(({ pages, ...one }) => ({
            ...one, pages: pages.map(({ name, screen }) => ({ path: path.join(path.dirname(asked as string), name), ...(screen ? { screen } : {}) }))
        }))
        : [];
}

/** One page as it was in a version, for its frame. */
export function versionPage(asked: string | null, n: number): string | undefined {

    const folder = designFolder(asked);
    const store = folder && versionsDir(folder);
    const pages = store ? readList(store).find(one => one.n === n)?.pages : undefined;
    const page = pages?.find(one => one.name === path.basename(asked!));

    if (!page)
        return undefined;

    const read = (one: KeptPage) => fs.readFileSync(textFile(store!, one.hash), "utf8");

    try {

        const isSystem = isSystemPath(page.name);
        const system = isSystem ? undefined : pages!.find(one => isSystemPath(one.name));

        return drawnPage({ source: read(page), isSystem, system: system && read(system) });

    } catch {

        return undefined;
    }
}

/**
 * Makes the pages what they were in a version. What they were just
 * before is kept first, so nothing is lost. `pages`: the files written.
 */
export function bringBack(asked: unknown, n: unknown): { pages: string[] } | { problem: string } {

    const folder = designFolder(asked);
    const store = folder && versionsDir(folder);
    const version = store ? readList(store).find(one => one.n === n) : undefined;

    if (!version)
        return { problem: "That version is not there any more." };

    let texts: { file: string; text: string }[];

    try {

        texts = version.pages.map(page => ({ file: path.join(path.dirname(asked as string), page.name), text: fs.readFileSync(textFile(store!, page.hash), "utf8") }));

    } catch {

        return { problem: "That version could not be read, so nothing was changed." };
    }

    keepVersion(asked, { kind: "ai" });

    const now = designPages(asked).map(page => page.path);

    // Not kept, so it would be lost.
    if (now.length && !samePages(readList(store!).at(-1)?.pages ?? [], now.map(file => ({ name: path.basename(file), hash: crypto.createHash("sha256").update(fs.readFileSync(file, "utf8")).digest("hex") }))))
        return { problem: "What the design is now could not be kept, so nothing was changed." };

    const failed = texts.filter(({ file, text }) => !saveDesign(file, text));

    if (failed.length)
        return { problem: "Not every page could be brought back: another program may be using its file. Try again." };

    for (const file of now)
        if (!version.pages.some(page => page.name === path.basename(file)))
            fs.rmSync(file, { force: true });

    keepVersion(asked, { kind: "back", of: version.n });

    return { pages: texts.map(one => one.file) };
}
