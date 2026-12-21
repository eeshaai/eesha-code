import { describe, expect, it } from "vitest";

import type { ChatRow, ChatRowAsk, SpecPhaseView, SpecTreeRow } from "../../server/protocol";
import { askText, chatsOfSpec, countsLine, listedFolders, type ListedSpec, phaseIdOf, phaseLabel, phaseLines, workItemFacts } from "../sideViewFacts";

/*
 * What the Sessions and Specs views of the panel on the left work out:
 * where each phase of a spec is, whether a spec waits for you, and the
 * work item card's lines.
 */

const PHASES: SpecPhaseView[] = [
    { id: "requirements", label: "Requirements", status: "done" },
    { id: "design", label: "Design", status: "next" },
    { id: "tasks", label: "Tasks", status: "upcoming" },
    { id: "implement", label: "Implementation", status: "upcoming" }
];

function spec(row: Partial<SpecTreeRow> = {}, folder?: string): ListedSpec {

    return { row: { name: "login", style: "kiro", phase: "design", working: false, waiting: false, root: ".kiro/specs", phases: PHASES, ...row }, ...(folder ? { folder } : {}) };
}

type Chat = Pick<ChatRow, "workspace" | "spec" | "waiting" | "working">;

function chat(phase: string, more: Partial<Chat> = {}): Chat {

    return { workspace: "ws", spec: { spec: "login", phase }, working: false, ...more };
}

const states = (lines: ReturnType<typeof phaseLines>) => lines.map(line => `${line.label}:${line.state}`);

describe("where each phase of a spec is", () => {

    it("is done, now, or not started, from the server's list", () => {

        expect(states(phaseLines(spec().row, []))).toEqual(["Requirements:done", "Design:current", "Tasks:later", "Implementation:later"]);
    });

    it("says working on the phase to run now while the spec works", () => {

        expect(states(phaseLines(spec({ working: true }).row, []))).toContain("Design:working");
    });

    it("says working on the phase to run now while its chat works", () => {

        expect(states(phaseLines(spec().row, [chat("design", { working: true })]))).toContain("Design:working");
    });

    it("puts needs you on the phase whose chat asked, even a done one", () => {

        expect(states(phaseLines(spec().row, [chat("requirements", { waiting: "Is this right?" })])))
            .toEqual(["Requirements:waiting", "Design:current", "Tasks:later", "Implementation:later"]);
    });

    it("reads a wave chat as its phase's chat", () => {

        const implementing = PHASES.map(phase => ({ ...phase, status: phase.id === "implement" ? "next" as const : "done" as const }));

        expect(phaseIdOf("implement@wave:2")).toBe("implement");
        expect(states(phaseLines(spec({ phases: implementing }).row, [chat("implement@wave:2", { waiting: "Run the tests?" })]))).toContain("Implementation:waiting");
    });

    it("puts needs you on the phase to run now when only the server knows the spec waits", () => {

        expect(states(phaseLines(spec({ waiting: true }).row, []))).toContain("Design:waiting");
    });

    it("draws the spec's own phases, whatever its style names them", () => {

        const speckit: SpecPhaseView[] = [{ id: "specify", label: "Specify", status: "next" }, { id: "plan", label: "Plan", status: "upcoming" }];

        expect(states(phaseLines(spec({ phases: speckit }).row, []))).toEqual(["Specify:current", "Plan:later"]);
        expect(phaseLines(spec({ phases: [] }).row, [])).toEqual([]);
    });
});

describe("a spec's chats and whether it waits", () => {

    it("takes only the spec's own chats: this workspace, this folder", () => {

        const chats: Chat[] = [
            chat("design"),
            chat("design", { workspace: "other" }),
            { workspace: "ws", spec: { spec: "login", phase: "design", folder: "D:/work/api" }, working: false },
            { workspace: "ws", spec: { spec: "signup", phase: "design" }, working: false }
        ];

        expect(chatsOfSpec(chats, "ws", spec())).toHaveLength(1);
        expect(chatsOfSpec(chats, "ws", spec({}, "D:\\work\\api\\"))).toHaveLength(1);
    });
});

describe("a phase chat's phase, in words", () => {

    it("takes the name the spec's style gives the phase, a wave as its phase", () => {

        const specs = [spec(), spec({ phases: [{ id: "implement", label: "Implementation", status: "next" }] }, "D:/work/api")];

        expect(phaseLabel(specs, "login", undefined, "design")).toBe("Design");
        expect(phaseLabel(specs, "login", "D:/work/api/", "implement@wave:2")).toBe("Implementation");
    });

    it("says the phase's id until the list is read, or when the spec has no such phase", () => {

        expect(phaseLabel(undefined, "login", undefined, "design")).toBe("design");
        expect(phaseLabel([spec()], "login", undefined, "review")).toBe("review");
        expect(phaseLabel([spec()], "signup", undefined, "design")).toBe("design");
    });
});

describe("what a waiting session wants, in a few words", () => {

    const card = (tool: string, text: string, outside?: true): ChatRowAsk =>
        ({ askId: "a1", kind: "permission", tool, text, answers: ["allow-once", "deny"], ...(outside ? { outside } : {}) }) as ChatRowAsk;

    it("quotes a plain question", () => {

        expect(askText({ askId: "a1", kind: "question" }, "Go on?")).toBe('Asks: "Go on?"');
        expect(askText(undefined, "Go on?")).toBe('Asks: "Go on?"');
    });

    it("names what a permission card is for, not the agent's long text", () => {

        expect(askText(card("edit", "notes.txt"), "The agent wants to write to notes.txt because...")).toBe("Wants to edit: notes.txt");
        expect(askText(card("command", "npm test"), "long")).toBe("Wants to run: npm test");
        expect(askText(card("read", "a.ts"), "long")).toBe("Wants to read: a.ts");
        expect(askText(card("web", "https://example.com"), "long")).toBe("Wants to open: https://example.com");
        expect(askText(card("edit", "D:/other/x.txt", true), "long")).toBe("Wants to reach outside the folders: D:/other/x.txt");
    });
});

describe("the work item card", () => {

    it("writes the number as the item's own site does, and says where it lives", () => {

        expect(workItemFacts({ kind: "workitem", id: "12345" })).toEqual({ number: "12345", where: "Azure DevOps" });
        expect(workItemFacts({ kind: "issue", id: "acme/web#12" })).toEqual({ number: "#12", where: "GitHub" });
    });

    it("counts the sessions and specs, the specs only once they are read", () => {

        expect(countsLine(3, 1)).toBe("3 sessions · 1 spec");
        expect(countsLine(1, 0)).toBe("1 session · 0 specs");
        expect(countsLine(2)).toBe("2 sessions");
    });
});

describe("listedFolders", () => {

    const row = (name: string, more: Partial<SpecTreeRow> = {}) => spec({ name, ...more }).row;

    it("keeps the server's order, and names the folder only on specs outside the main one", () => {

        expect(listedFolders([
            { folder: "D:/api", main: true, specs: [row("login")], notes: [] },
            { folder: "D:/web", main: false, specs: [row("login"), row("theme")], notes: [] }
        ]).map(one => [one.folder, one.specs.map(each => [each.row.name, each.folder])])).toEqual([
            ["D:/api", [["login", undefined]]],
            ["D:/web", [["login", "D:/web"], ["theme", "D:/web"]]]
        ]);
    });

    it("leaves out a folder with no specs of this workspace, but not one that could not be read", () => {

        expect(listedFolders([
            { folder: "D:/api", main: true, specs: [], notes: [] },
            { folder: "D:/web", main: false, specs: [row("old", { elsewhere: true })], notes: [] },
            { folder: "D:/gone", main: false, specs: [], notes: [], problem: "No such folder" }
        ])).toEqual([{ folder: "D:/gone", specs: [], problem: "No such folder" }]);
    });
});
