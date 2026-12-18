import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { MemoryChoices } from "../protocol";

/*
 * Claude keeps a memory of its own. While Eesha Code's memory is on, a
 * Claude session starts only once the person has turned Claude's own
 * memory off for Eesha Code's sessions - two memories would not agree.
 *
 * It is turned off by an environment value on Claude's process, for our
 * sessions only. Claude Code in a terminal is not changed.
 */

/**
 * The runtimes that are Claude: the built-in one, and Claude run as an
 * ACP agent. An agent under another id that runs Claude names itself
 * `claude-cli` here too - see `sessionEnvRuntime` in AcpProvider.
 */
export const CLAUDE_RUNTIMES: readonly string[] = ["claude", "claude-cli"];

/** Claude Code's own switch: with it set, Claude neither reads nor writes its memory. */
export const CLAUDE_MEMORY_OFF = { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } as const;

export const CLAUDE_MEMORY_QUESTION = "Eesha Code's memory is on, and Claude keeps a memory of its own. The two would not agree. "
    + "Turn Claude's own memory off in Eesha Code's sessions? Claude Code in your terminal is not changed.";

export const CLAUDE_MEMORY_ACTION = "Turn off";

/** Why a Claude session did not start. */
export const CLAUDE_MEMORY_HELD = "Claude did not start: its own memory is still on, and Eesha Code's memory is on too. "
    + "In Settings, under Connectors, turn Claude's own memory off for Eesha Code's sessions - or set Eesha Code's memory to Off. Then send again.";

/** Whether a session on `provider` has to wait for the person's answer. */
export function claudeWaits(provider: string, choices: MemoryChoices): boolean {

    return CLAUDE_RUNTIMES.includes(provider) && choices.access !== "off" && !choices.claudeMemoryOff;
}

/**
 * What Eesha Code adds to a runtime's environment for memory - see
 * `ProviderDeps.sessionEnv`. Throws while a Claude session has to wait.
 * With Eesha Code's memory off, Claude's own is left as it is.
 */
export function memoryEnv(provider: string, choices: MemoryChoices): Record<string, string> {

    if (!CLAUDE_RUNTIMES.includes(provider) || choices.access === "off")
        return {};

    if (!choices.claudeMemoryOff)
        throw new Error(CLAUDE_MEMORY_HELD);

    return { ...CLAUDE_MEMORY_OFF };
}

/**
 * The folders Claude keeps its own memory of this project in, while that
 * memory is on - what a Claude session may read although `~/.claude` is
 * never allowed. Claude names the folder after the project's path, with
 * every other sign than a letter or a digit turned into "-". One project
 * is one git repository, its worktrees included, so the repository's
 * folder is named beside the working folder.
 */
export function claudeMemoryFolders(
    provider: string,
    choices: MemoryChoices,
    workingFolder: string,
    home: string = os.homedir()
): string[] {

    if (!CLAUDE_RUNTIMES.includes(provider) || choices.access !== "off")
        return [];

    const projects = new Set([path.resolve(workingFolder), repositoryOf(workingFolder) ?? path.resolve(workingFolder)]);

    return [...projects].map(project =>
        path.join(home, ".claude", "projects", project.replace(/[^A-Za-z0-9]/g, "-"), "memory"));
}

/** The main folder of the git repository a folder is in - for a worktree, the repository it was made from. */
function repositoryOf(folder: string): string | undefined {

    for (let at = path.resolve(folder); ; at = path.dirname(at)) {

        const git = path.join(at, ".git");

        try {

            if (fs.statSync(git).isDirectory())
                return at;

            // A worktree's `.git` is a file: "gitdir: <repository>/.git/worktrees/<name>".
            const main = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(fs.readFileSync(git, "utf8"))?.[1];

            return main ? path.resolve(at, main) : at;

        } catch {

            // No `.git` here: the folder above is next.
        }

        if (path.dirname(at) === at)
            return undefined;
    }
}
