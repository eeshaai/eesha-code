import { execFile } from "child_process";

/*
 * Git settings that let a repository run a program, turned off for every
 * git command Eesha Code runs by itself.
 *
 * A repository's own `.git/config` is a file inside the folder. Anyone who
 * hands over a repository copied whole (a zip with its `.git`, a shared
 * drive) also hands over that file. Two of its settings name a program
 * that git then runs with no question:
 *
 *   1. `core.fsmonitor`: git runs it on every `git status` to ask which
 *      files changed. Turned off with `-c core.fsmonitor=false`.
 *   2. `filter.<name>.clean`, `.smudge` and `.process`: when a
 *      `.gitattributes` line gives files `filter=<name>`, git runs the
 *      program on those files during `status`, `add` and `cat-file
 *      --filters`. Eesha Code runs all three as soon as a folder is
 *      opened and after every turn. These are turned off below, for
 *      filters set in the repository's own config only.
 *
 * Filters set in the person's own config (global or system) stay on:
 * that file is theirs, not the repository's, and Git LFS lives there.
 * A repository's own Git LFS lines (`git lfs install --local`) also stay
 * on: they run only `git-lfs`, which the person installed.
 *
 * What is not covered: programs git runs on commands Eesha Code never
 * starts by itself - hooks on a commit the person makes, `diff.external`
 * and textconv on a full diff. The agent's own git commands are its own.
 */

/** Put in front of every git command Eesha Code runs by itself: turns off the repository's `core.fsmonitor` (see 1 above). */
export const SAFE_GIT = ["-c", "core.fsmonitor=false"] as const;

/** The exact Git LFS lines `git lfs install --local` writes. They run only `git-lfs`. */
const LFS_LINES = new Set(["git-lfs clean -- %f", "git-lfs smudge -- %f", "git-lfs filter-process"]);

/** The config levels that live inside the repository. */
const REPO_LEVELS = new Set(["local", "worktree"]);

/** How long one read of a repository's filters is reused: git calls come in bursts, and each read costs a git start. */
const REUSE_MS = 2000;

const reads = new Map<string, { at: number; names: Promise<string[]> }>();

/**
 * Reads `git config -z --show-scope --get-regexp` output: the filter names
 * the repository's own config gives a program, other than Git LFS's own lines.
 */
export function repoFilterNames(output: string): string[] {

    const names = new Set<string>();

    // `-z`: each entry is "scope\0key\nvalue\0".
    const fields = output.split("\0");

    for (let index = 0; index + 1 < fields.length; index += 2) {

        const scope = fields[index];
        const entry = fields[index + 1];
        const cut = entry.indexOf("\n");
        const key = cut < 0 ? entry : entry.slice(0, cut);
        const value = cut < 0 ? "" : entry.slice(cut + 1);
        const match = /^filter\.(.+)\.(clean|smudge|process)$/is.exec(key);

        if (match && REPO_LEVELS.has(scope) && value.trim() && !LFS_LINES.has(value.trim()))
            names.add(match[1]);
    }

    return [...names];
}

function readNames(cwd: string): Promise<string[]> {

    return new Promise(resolve => {

        // Reading config runs nothing. `--includes`: a file the repository's config includes counts as its own.
        execFile("git", [...SAFE_GIT, "config", "-z", "--show-scope", "--includes", "--get-regexp", "^filter\\..*\\.(clean|smudge|process)$"],
            { cwd, windowsHide: true },
            (error, stdout) => resolve(error ? [] : repoFilterNames(stdout)));
    });
}

/**
 * The filter names in `cwd`'s repository config that name a program,
 * read at most once every `REUSE_MS`. Empty outside a repository, or
 * when it has none (git exits 1 when nothing matches).
 */
function repoFilters(cwd: string): Promise<string[]> {

    const now = Date.now();
    const saved = reads.get(cwd);

    if (saved && now - saved.at < REUSE_MS)
        return saved.names;

    const names = readNames(cwd);

    reads.set(cwd, { at: now, names });

    return names;
}

/**
 * `env` with the repository's own filter programs turned off (see 2
 * above): each one's clean, smudge and process set to nothing, and
 * `required` off so git copies those files as they are instead of
 * failing. Passed through git's own `GIT_CONFIG_COUNT` settings, which
 * win over every config file and take any name as written. Settings
 * already in `env` that way are kept.
 */
export async function safeGitEnv(cwd: string, env: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {

    const names = await repoFilters(cwd);

    if (!names.length)
        return env;

    const out: NodeJS.ProcessEnv = { ...env };
    const start = Number(env.GIT_CONFIG_COUNT);
    let count = Number.isInteger(start) && start > 0 ? start : 0;

    for (const name of names)
        for (const [part, value] of [["clean", ""], ["smudge", ""], ["process", ""], ["required", "false"]]) {

            out[`GIT_CONFIG_KEY_${count}`] = `filter.${name}.${part}`;
            out[`GIT_CONFIG_VALUE_${count}`] = value;
            count++;
        }

    out.GIT_CONFIG_COUNT = String(count);

    return out;
}

/** Forgets every saved read. For tests. */
export function forgetFilterReads(): void {

    reads.clear();
}
