import * as path from "path";

import { type ConflictPick } from "../../view/diff/conflicts";
import { isPickedLines, type PickedLines } from "../../view/diff/partApply";
import { GitError } from "../git";

/*
 * Checking what the page sent before it reaches git: paths, names, hashes, messages and picks.
 */

// -------------------------------------------------------------------
// Checks on what the page sends
// -------------------------------------------------------------------

/** A path the page sent: relative to the repository, inside it, with forward slashes. Throws when it is not. */
export function checkPath(root: string, value: unknown): string {

    if (typeof value !== "string" || !value || /[\0\r\n]/.test(value))
        throw new GitError("Not a file path.");

    if (path.isAbsolute(value) || /^[A-Za-z]:/.test(value))
        throw new GitError("A file path must be relative to its repository.");

    const absolute = path.resolve(root, value);
    const relative = path.relative(root, absolute);

    if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
        throw new GitError("Only files inside the repository.");

    return relative.split(path.sep).join("/");
}

export function checkPaths(root: string, value: unknown): string[] {

    if (!Array.isArray(value) || !value.length || value.length > 5000)
        throw new GitError("Send the files to act on.");

    return value.map(one => checkPath(root, one));
}

/**
 * A branch, tag, remote or other ref name: never an option, no spaces, and
 * none of what git refuses in a ref (`..`, `~^:?*[\`, a trailing `.lock`).
 */
export function checkName(value: unknown, what = "name"): string {

    if (typeof value !== "string" || !value.trim())
        throw new GitError(`Type a ${what}.`);

    const name = value.trim();

    if (name.startsWith("-") || /[\s\0-\x1f\x7f~^:?*[\\]/.test(name) || name.includes("..") || name.includes("@{")
        || name.endsWith(".lock") || name.endsWith("/") || name.endsWith(".") || name.startsWith("/") || name.includes("//"))
        throw new GitError(`'${name}' is not a ${what} git takes.`);

    return name;
}

export function checkHash(value: unknown): string {

    if (typeof value !== "string" || !/^[0-9a-f]{4,64}$/i.test(value))
        throw new GitError("Not a commit id.");

    return value;
}

export function checkIndex(value: unknown): string {

    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000)
        throw new GitError("Not a stash.");

    return `stash@{${value}}`;
}

export function checkMessage(value: unknown, required: boolean): string {

    const text = typeof value === "string" ? value.trim() : "";

    if (required && !text)
        throw new GitError("Type a commit message first.");

    if (text.length > 100_000 || text.includes("\0"))
        throw new GitError("That message is too long.");

    return text;
}

/**
 * A remote's address: one line, never an option, and never `ext::` or
 * `fd::`. Those two are not addresses: `ext::` runs a command on every
 * fetch and push, and `fd::` talks over this process's open files. Git
 * refuses `ext::` by default, but a person's config can allow it.
 */
export function checkUrl(value: unknown): string {

    if (typeof value !== "string" || !value.trim() || value.trim().startsWith("-") || /[\s\0]/.test(value.trim()))
        throw new GitError("Type the remote's address.");

    if (/^(ext|fd)::/i.test(value.trim()))
        throw new GitError("A remote's address cannot be ext:: or fd:: - those run a command or use open files, not a server.");

    return value.trim();
}

/** Lines picked in a diff: see `isPickedLines`. */
export function checkPicked(value: unknown): PickedLines {

    if (!isPickedLines(value))
        throw new GitError("Pick the lines to change.");

    return { removed: value.removed, added: value.added };
}

/** The fingerprint of the diff the page drew - see `diffStamp`. */
export function checkStamp(value: unknown): string {

    if (typeof value !== "string" || !value || value.length > 40)
        throw new GitError("The page sent no fingerprint of the diff. Look at it again.");

    return value;
}

/** A yes or no the page may leave out: false when it does. */
export function checkFlag(value: unknown, name: string): boolean {

    if (value !== undefined && typeof value !== "boolean")
        throw new GitError(`${name} must be true or false.`);

    return value === true;
}

/** One pick per conflict of a file: a side, both, or null to keep its marks. */
export function checkPicks(value: unknown): (ConflictPick | null)[] {

    const allowed: readonly unknown[] = ["current", "incoming", "both", null];

    if (!Array.isArray(value) || value.length > 1000 || !value.every(one => allowed.includes(one)))
        throw new GitError("Say which side each conflict takes.");

    return value as (ConflictPick | null)[];
}
