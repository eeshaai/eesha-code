// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { claudeMemoryFolders } from "../memory/claudeMemory";
import type { MemoryChoices } from "../protocol";

/* Which folders a Claude session may read and change although `~/.claude` is never allowed. */

const own: MemoryChoices = { access: "off", askOnSave: false, use: {} };

const home = path.join(os.tmpdir(), "some-home");

const memoryOf = (project: string) =>
    path.join(home, ".claude", "projects", project.replace(/[^A-Za-z0-9]/g, "-"), "memory");

function folder(): string {

    return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-claude-memory-")));
}

describe("Claude's own memory folders", () => {

    it("are this project's only, and none for another runtime or while Claude uses Eesha Code's memory", () => {

        const work = folder();

        fs.mkdirSync(path.join(work, ".git"));

        expect(claudeMemoryFolders("claude-cli", own, work, home)).toEqual([memoryOf(work)]);
        expect(claudeMemoryFolders("kiro-cli", own, work, home)).toEqual([]);
        expect(claudeMemoryFolders("claude-cli", { access: "write", askOnSave: false, use: { claude: "eesha" } }, work, home)).toEqual([]);
        expect(claudeMemoryFolders("claude-cli", { access: "write", askOnSave: false, use: { claude: "own" } }, work, home)).toEqual([memoryOf(work)]);
    });

    it("name the repository a folder or a worktree belongs to", () => {

        const repo = folder();
        const worktree = folder();
        const inside = path.join(repo, "src");

        fs.mkdirSync(path.join(repo, ".git"));
        fs.mkdirSync(inside);
        fs.writeFileSync(path.join(worktree, ".git"), `gitdir: ${repo.replace(/\\/g, "/")}/.git/worktrees/one\n`);

        expect(claudeMemoryFolders("claude", own, inside, home)).toEqual([memoryOf(inside), memoryOf(repo)]);
        expect(claudeMemoryFolders("claude", own, worktree, home)).toEqual([memoryOf(worktree), memoryOf(repo)]);
    });
});
