import { describe, expect, it } from "vitest";

import type { ChatRow, SpecPhaseView, SpecTreeRow } from "../../server/protocol";
import type { ListedFolder } from "../sideViewFacts";
import { chatsInTree, openTo, recentSpecs, specsWith, specTree } from "../specsPane/tree";

/*
 * The tree of the Specs view: spec name > repos > stages > sessions.
 */

const PHASES: SpecPhaseView[] = [
    { id: "requirements", label: "Requirements", status: "done", file: "requirements.md", written: true },
    { id: "design", label: "Design", status: "next", file: "design.md" },
    { id: "tasks", label: "Tasks", status: "upcoming", file: "tasks.md" },
    { id: "implement", label: "Implementation", status: "upcoming", plan: true }
];

function row(name: string, more: Partial<SpecTreeRow> = {}): SpecTreeRow {

    return { name, style: "kiro", native: "kiro", working: false, waiting: false, root: ".kiro/specs", phases: PHASES, ...more };
}

/** The main folder's specs have no folder of their own, as `listedFolders` gives them. */
function folder(path: string, rows: SpecTreeRow[], main = false): ListedFolder {

    return { folder: path, specs: rows.map(one => ({ row: one, ...(main ? {} : { folder: path }) })) };
}

type Chat = Pick<ChatRow, "chatId" | "at" | "workspace" | "spec" | "waiting" | "working">;

function chat(chatId: string, at: number, spec: string, phase: string, more: Partial<Chat> = {}): Chat {

    return { chatId, at, workspace: "ws", spec: { spec, phase }, working: false, ...more };
}

const WEB = "D:/web";
const API = "D:/api";

describe("the spec tree", () => {

    it("lists a name once, with every repo that has it", () => {

        const lines = specTree([folder(WEB, [row("checkout"), row("login")], true), folder(API, [row("checkout")])], [], "ws", [], "alpha");

        expect(lines.map(line => [line.name, line.repos.map(repo => [repo.folder, repo.inFolder])])).toEqual([
            ["checkout", [[WEB, undefined], [API, API]]],
            ["login", [[WEB, undefined]]]
        ]);
    });

    it("puts the pinned specs first", () => {

        const lines = specTree([folder(WEB, [row("a"), row("b"), row("c")], true)], [], "ws", ["c", "gone"], "alpha");

        expect(lines.map(line => [line.name, line.pinned])).toEqual([["c", true], ["a", false], ["b", false]]);
    });

    it("says the style only in a repo that has more than one", () => {

        const lines = specTree([folder(WEB, [row("a"), row("b", { native: undefined, style: "eesha" })], true), folder(API, [row("a")])], [], "ws", [], "alpha");

        expect(lines.map(line => line.repos.map(repo => repo.style))).toEqual([["Kiro", undefined], ["eesha"]]);
    });

    it("lists every stage, and marks the ones whose file is not there", () => {

        const [line] = specTree([folder(WEB, [row("a")], true)], [], "ws", [], "alpha");

        expect(line!.repos[0]!.stages.map(stage => [stage.label, stage.state, stage.missing])).toEqual([
            ["Requirements", "done", false],
            ["Design", "current", true],
            ["Tasks", "later", true],
            ["Implementation", "later", true]
        ]);
    });

    it("lists a stage's sessions, newest first, the wave sessions under Implementation", () => {

        const done = PHASES.map(phase => ({ ...phase, status: phase.id === "implement" ? "next" as const : "done" as const, ...(phase.file ? { written: true as const } : {}) }));
        const chats = [chat("old", 1, "a", "design"), chat("new", 5, "a", "design"), chat("wave", 9, "a", "implement@wave:2"), chat("other", 7, "b", "design")];
        const [line] = specTree([folder(WEB, [row("a", { phases: done })], true)], chats, "ws", [], "alpha");

        expect(line!.repos[0]!.stages.map(stage => stage.sessions.map(one => one.chatId))).toEqual([[], ["new", "old"], [], ["wave"]]);

        // It has a session, so it has started.
        expect(line!.repos[0]!.stages[3]!.missing).toBe(false);
    });

    it("puts the sessions of an implementation the style does not list under the stage before it", () => {

        const phases: SpecPhaseView[] = [PHASES[0]!, { id: "tasks", label: "Tasks", status: "done", file: "tasks.md", written: true, plan: true }, { id: "implement", label: "Implementation", status: "next", plan: true, hidden: true }];
        const [line] = specTree([folder(WEB, [row("a", { phases })], true)], [chat("wave", 9, "a", "implement@wave:1", { working: true })], "ws", [], "alpha");

        expect(line!.repos[0]!.stages.map(stage => [stage.id, stage.state, stage.sessions.length])).toEqual([["requirements", "done", 0], ["tasks", "working", 1]]);
    });

    it("says a closed line has a session that waits, before one that works", () => {

        const chats = [chat("works", 1, "a", "design", { working: true }), { ...chat("waits", 2, "a", "design", { waiting: "Which one?" }), spec: { spec: "a", phase: "design", folder: API } }];
        const [line] = specTree([folder(WEB, [row("a")], true), folder(API, [row("a")])], chats, "ws", [], "alpha");

        expect(line!.look).toBe("waiting");
        expect(line!.repos.map(repo => repo.look)).toEqual(["working", "waiting"]);
        expect(line!.repos.map(repo => repo.stages[1]!.state)).toEqual(["working", "waiting"]);
    });

    it("puts the most recent on top: a changed file or a message in a session, whichever is later", () => {

        const folders = [folder(WEB, [row("a", { modified: 5 }), row("b", { modified: 9 }), row("c", { modified: 1 })], true)];
        const chats = [chat("late", 20, "c", "design")];

        expect(specTree(folders, chats, "ws", [], "recent").map(line => line.name)).toEqual(["c", "b", "a"]);
        expect(specTree(folders, chats, "ws", ["a"], "recent").map(line => line.name)).toEqual(["a", "c", "b"]);
        expect(specTree(folders, chats, "ws", [], "alpha").map(line => line.name)).toEqual(["a", "b", "c"]);
    });

    it("opens the lines that lead to the page on screen, in its own repo", () => {

        const lines = specTree([folder(WEB, [row("a")], true), folder(API, [row("a")])], [], "ws", [], "alpha");
        const inApi = lines[0]!.repos[1]!.key;

        expect(openTo(lines, { spec: "a", folder: API, stage: "design" })).toEqual(["a", inApi, `${inApi}|design`]);
        expect(openTo(lines, { spec: "gone", stage: "design" })).toEqual([]);
        expect(openTo(lines, undefined)).toEqual([]);
    });

    it("knows which sessions it has a line for: not those of a spec that is gone", () => {

        const chats = [chat("here", 1, "a", "design"), chat("orphan", 2, "gone", "design")] as ChatRow[];

        expect([...chatsInTree([folder(WEB, [row("a")], true)], chats, "ws")]).toEqual(["here"]);
    });

    it("finds specs by a word in the name, small or capital letters", () => {

        const lines = specTree([folder(WEB, [row("Checkout-v2"), row("login")], true)], [], "ws", [], "alpha");

        expect(specsWith(lines, " check ").map(line => line.name)).toEqual(["Checkout-v2"]);
        expect(specsWith(lines, "").length).toBe(2);
        expect(specsWith(lines, "zzz")).toEqual([]);
    });
});

describe("specs older than 28 days", () => {

    const DAY = 24 * 60 * 60 * 1000;
    const NOW = 100 * DAY;

    const lines = specTree([folder(WEB, [
        row("fresh", { modified: NOW - 2 * DAY }),
        row("old", { modified: NOW - 40 * DAY }),
        row("old-pinned", { modified: NOW - 40 * DAY }),
        row("no-date")
    ], true)], [], "ws", ["old-pinned"], "alpha");

    it("leaves out the old ones, but not a pinned one or one with no date", () => {

        const { shown, older } = recentSpecs(lines, NOW);

        expect(shown.map(line => line.name).sort()).toEqual(["fresh", "no-date", "old-pinned"]);
        expect(older).toBe(1);
    });

    it("keeps the spec on screen however old it is", () => {

        expect(recentSpecs(lines, NOW, "old").older).toBe(0);
    });

    it("counts a session's newer message as something new in the spec", () => {

        const withChat = specTree([folder(WEB, [row("old", { modified: NOW - 40 * DAY })], true)], [chat("c1", NOW - DAY, "old", "design")], "ws", [], "alpha");

        expect(recentSpecs(withChat, NOW).older).toBe(0);
    });
});
