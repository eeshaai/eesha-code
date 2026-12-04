// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, describe, expect, it } from "vitest";

import { chatAboutPlace, repoRootOf } from "../chatAbout";
import { type Workspace, workspaceKey } from "../protocol";

/*
 * File explorer's Chat about this: the repository a path is in, and which
 * workspace a session about it goes to.
 */

const top = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-chat-about-"));
const repo = path.join(top, "shop-api");
const deep = path.join(repo, "src", "cart");

fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
fs.mkdirSync(deep, { recursive: true });
fs.writeFileSync(path.join(deep, "cart.ts"), "export {};\n");

afterAll(() => fs.rmSync(top, { recursive: true, force: true }));

describe("the repository a path is in", () => {

    it("is the nearest folder up with .git, from a file or a folder", () => {

        expect(repoRootOf(path.join(deep, "cart.ts"))).toBe(repo);
        expect(repoRootOf(deep)).toBe(repo);
        expect(repoRootOf(repo)).toBe(repo);
    });

    it("is a worktree too, where .git is a file", () => {

        const worktree = path.join(top, "shop-api-wt");

        fs.mkdirSync(worktree);
        fs.writeFileSync(path.join(worktree, ".git"), "gitdir: elsewhere\n");

        expect(repoRootOf(worktree)).toBe(worktree);
    });

    it("is the folder itself, or a file's folder, when no repository holds it", () => {

        const loose = path.join(top, "notes");

        fs.mkdirSync(loose);
        fs.writeFileSync(path.join(loose, "a.md"), "a\n");

        expect(repoRootOf(loose)).toBe(loose);
        expect(repoRootOf(path.join(loose, "a.md"))).toBe(loose);
    });
});

describe("which workspace Chat about this goes to", () => {

    const named = (name: string, more: Partial<Workspace> = {}): Workspace => ({ name, folders: [repo], ...more });

    it("is new when no workspace is named like the repository", () => {

        expect(chatAboutPlace([named("Login bug")], repo)).toEqual({ root: repo, name: "shop-api", state: "new" });
    });

    it("is the one named like the repository, in any letter case, whose main folder is it", () => {

        const found = named("Shop-API");

        expect(chatAboutPlace([found], repo)).toEqual({ root: repo, name: "Shop-API", state: "there", key: workspaceKey(found) });
    });

    it("is not one with that name on another folder", () => {

        expect(chatAboutPlace([named("shop-api", { folders: [path.join(top, "other")] })], repo).state).toBe("new");
    });

    it("is never a work item's workspace", () => {

        const linked = named("shop-api", { link: { id: "ado#1", title: "Bug", url: "https://x" } as Workspace["link"] });
        const worktree = named("shop-api", { worktree: { repo, path: deep } as Workspace["worktree"] });

        expect(chatAboutPlace([linked, worktree], repo).state).toBe("new");
    });

    it("is an archived one, to bring back, when no open one fits - an open one wins", () => {

        const archived = named("shop-api", { id: "old", archived: true });
        const open = named("shop-api", { id: "new" });

        expect(chatAboutPlace([archived], repo)).toMatchObject({ state: "archived", key: workspaceKey(archived) });
        expect(chatAboutPlace([archived, open], repo)).toMatchObject({ state: "there", key: workspaceKey(open) });
    });
});
