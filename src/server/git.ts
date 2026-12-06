import { execFile } from "child_process";

import { SAFE_GIT, safeGitEnv } from "../core/process/safeGit";

export { findRepos, repoRemoteUrls, repoOf } from "./git/repos";
export { parseStatus, repoStatus, repoLists } from "./git/status";
export { COMMIT_LIMIT, isGraphRefs, commitList, commitFiles } from "./git/graph";
export { fileDiff, parseBlame, blame } from "./git/diffs";
export { checkPath, checkName } from "./git/checks";
export { type ActionDeps, runAction, isGitAction } from "./git/actions";
export { RepoWatch } from "./git/watch";

/*
 * The git panel's side on the server: which repositories a chat's folders
 * give, what each one's state is, a file's two sides for a diff, and every
 * action the panel's buttons run.
 *
 * Every git call goes through `git()` here: no shell, the repository as
 * its working folder, never waiting for typed input. Every path the page
 * sends is checked to be inside the repository and goes after `--`; every
 * name is checked before it reaches git (see `checkName`).
 */

/** Large enough for a big status or log. */
const MAX_BUFFER = 64 * 1024 * 1024;

/** Reads and local writes. A network step (fetch, pull, push) gets `NETWORK_MS`. */
const LOCAL_MS = 2 * 60_000;

export const NETWORK_MS = 10 * 60_000;

/** A failed git call: its own words, first. */
export class GitError extends Error { }

/**
 * Runs git in `cwd`. Git never waits for typed input: no password prompt
 * (`GIT_TERMINAL_PROMPT=0`) and a no-op editor for steps that would open
 * one. `GIT_OPTIONAL_LOCKS=0` keeps a status from taking the index lock
 * while the agent or the person runs git too. `input`: text written to
 * git's stdin (utf8), for a step that reads it.
 */
export function git(cwd: string, args: string[], options: { timeout?: number; raw?: false; input?: string }): Promise<string>;
export function git(cwd: string, args: string[], options: { timeout?: number; raw: true; input?: string }): Promise<Buffer>;
export async function git(cwd: string, args: string[], options: { timeout?: number; raw?: boolean; input?: string } = {}): Promise<string | Buffer> {

    // The repository's own fsmonitor and filter programs never run (see core/process/safeGit.ts).
    const env = await safeGitEnv(cwd, { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true", GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat" });

    return new Promise((resolve, reject) => {

        const child = execFile("git", [...SAFE_GIT, ...args], {
            cwd,
            env,
            windowsHide: true,
            maxBuffer: MAX_BUFFER,
            timeout: options.timeout ?? LOCAL_MS,
            encoding: options.raw ? "buffer" : "utf8"
        }, (error, stdout, stderr) => {

            if (error) {

                // Git puts part of a failure on each stream: a pull that stops
                // on a conflict writes the fetch lines to stderr and the
                // "CONFLICT" lines to stdout. Both are kept, stderr first.
                const said = [stderr, stdout].map(one => String(one ?? "").trim()).filter(Boolean).join("\n");

                reject(new GitError(said || error.message));

                return;
            }

            resolve(stdout);
        });

        if (options.input !== undefined) {

            // Git may stop before it reads it all: its own error says why, not the broken pipe.
            child.stdin?.on("error", () => undefined);
            child.stdin?.end(options.input, "utf8");
        }
    });
}

/** Git's own text, for the panel - a few lines at most. */
export function shortText(text: string): string {

    const lines = text.split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean);

    return lines.slice(0, 12).join("\n");
}
