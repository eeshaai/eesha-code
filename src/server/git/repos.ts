import * as fs from "fs";
import * as path from "path";

import type { GitRepo } from "../protocol";
import { git } from "../git";

/*
 * Which repositories a chat's folders give, and their remotes.
 */

// -------------------------------------------------------------------
// Which repositories
// -------------------------------------------------------------------

/** The repository a folder is inside, or nothing. */
export async function topOf(folder: string): Promise<string | undefined> {

    try {

        return path.resolve((await git(folder, ["rev-parse", "--show-toplevel"], {})).trim());

    } catch {

        return undefined;
    }
}

export function sameKey(folder: string): string {

    const resolved = path.resolve(folder);

    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * The repositories a chat's folders give, in the folders' order: the one a
 * folder is inside, or - for a folder that is in none - the ones directly
 * inside it, A to Z. Each repository once.
 */
export async function findRepos(folders: readonly string[]): Promise<GitRepo[]> {

    const found: GitRepo[] = [];
    const seen = new Set<string>();

    const add = (root: string): void => {

        const key = sameKey(root);

        if (seen.has(key))
            return;

        seen.add(key);
        found.push({ root, name: path.basename(root) || root });
    };

    for (const folder of folders) {

        const top = await topOf(folder);

        if (top) {

            add(top);

            continue;
        }

        let entries: fs.Dirent[];

        try {

            entries = await fs.promises.readdir(folder, { withFileTypes: true });

        } catch {

            continue;
        }

        const inside = entries
            .filter(entry => entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, ".git")))
            .map(entry => path.join(folder, entry.name))
            .sort((a, b) => a.localeCompare(b));

        for (const child of inside) {

            const childTop = await topOf(child);

            if (childTop)
                add(childTop);
        }
    }

    return found;
}

/** The URLs of a repository's remotes - for the connectors (connectors/base/Connectors.ts). None when git cannot say. */
export async function repoRemoteUrls(repo: GitRepo): Promise<string[]> {

    try {

        const text = await git(repo.root, ["config", "--get-regexp", "^remote\\..*\\.url$"], {});

        return text.split(/\r?\n/).map(line => line.trim().split(/\s+/)[1]).filter((url): url is string => !!url);

    } catch {

        return [];
    }
}

/** The repository the page named, if the chat's folders give it. */
export function repoOf(repos: readonly GitRepo[], root: unknown): GitRepo | undefined {

    if (typeof root !== "string" || !path.isAbsolute(root))
        return undefined;

    const key = sameKey(root);

    return repos.find(repo => sameKey(repo.root) === key);
}
