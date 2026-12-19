import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/*
 * Where Eesha Code keeps its files: `~/.eesha`, its own profile.
 *
 *   settings.json      the same shape as ~/.eesha/settings.json,
 *                      plus `eesha: { port, theme }`
 *   key                the secret the page and the command prove
 *                      themselves with - see security.ts
 *   server.json        the running server's pid and port; gone when it stops
 *   state.json         saved picks, chat names, the Permissions level per runtime
 *   permissions.json   the answers saved from permission cards
 *   sessions/<id>.json the folders each chat works in
 *   sessions/<id>-artifacts/  the designs one chat's AI made - see artifacts.ts
 *   made/<id>.json     what each chat's connector writes made - see sessionMade.ts
 *   events/            the chats themselves (the engine's own layout)
 *   models/            the model lists the pickers show
 *   cache/connectors.json  the lists the connectors keep - see connectors/base/cache.ts
 *   memory.db          the memories kept between sessions - see memory/memoryStore.ts
 *   discarded-branches.json  the kept last commits of thrown-away
 *                      worktree branches, with when - see worktrees.ts
 *   scratch/<id>/      uploaded files and handover notes of one chat
 *   side/<id>/         the side chats of one session - see sideChats.ts
 *   trash/             files an Undo removed
 *   logs/              the server's log, one file a day
 *
 * Nothing here reads or writes ~/.eesha or a repository's
 * .eesha folder.
 */

export const PROFILE_FOLDER = ".eesha";

/** `~/.eesha`. A function so a test can move the home folder. */
export function eeshaHome(): string {

    return path.join(os.homedir(), PROFILE_FOLDER);
}

/** A path inside `~/.eesha`. */
export function eeshaPath(...segments: string[]): string {

    return path.join(eeshaHome(), ...segments);
}

/** `~/.eesha/wt`: where the workspaces' git worktrees are made - see worktrees.ts. */
export function worktreesHome(): string {

    return eeshaPath("wt");
}

/** Whether a folder is in one of the workspaces' worktrees, or is one. */
export function inWorktrees(folder: string): boolean {

    const windows = process.platform === "win32";
    const one = path.resolve(folder);
    const home = worktreesHome();

    const a = windows ? one.toLowerCase() : one;
    const b = windows ? home.toLowerCase() : home;

    return a.startsWith(b + path.sep);
}

/**
 * Writes a file whole or not at all: to a temporary name first, then
 * renamed over the real one, so a crash mid-write never leaves half a
 * file that the next start cannot read.
 *
 * `ownerOnly`: only this user may read or write the file (0600). Mac and
 * Linux otherwise make it readable by every user on the machine. Windows
 * ignores this; there the home folder is already private.
 */
export function writeAtomic(file: string, text: string, ownerOnly = false): void {

    fs.mkdirSync(path.dirname(file), { recursive: true });

    const temporary = `${file}.${process.pid}.tmp`;

    fs.writeFileSync(temporary, text, ownerOnly ? { encoding: "utf8", mode: OWNER_ONLY } : "utf8");

    // A temporary file left by a crash keeps its old mode: writeFileSync sets the mode only when it makes the file.
    if (ownerOnly)
        fs.chmodSync(temporary, OWNER_ONLY);

    fs.renameSync(temporary, file);
}

/** Read and write for this user only. */
export const OWNER_ONLY = 0o600;

/** A JSON file's value, or nothing when it is missing or not JSON. */
export function readJson(file: string): unknown {

    try {

        return JSON.parse(fs.readFileSync(file, "utf8"));

    } catch {

        return undefined;
    }
}
