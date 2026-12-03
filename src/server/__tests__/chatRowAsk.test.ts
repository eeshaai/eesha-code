// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { AnswerBook, askCard, createPermissionGate, type GateCall } from "../../core/agent/permissions";
import { createJail } from "../../core/agent/providers/pathJail";
import type { PermissionCard } from "../../core/models/permissionCard";
import { isListAnswer, listAnswerText, rowAsk } from "../chatRowAsk";

/*
 * The Other sessions popup's view of a waiting session's question. The
 * cards come from our own permission check, so a change to its words
 * shows up here.
 */

function temporaryFolder(prefix: string): string {

    return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** The card our check puts up for this call, as the chat keeps it. */
function asked(call: GateCall, options: { acp?: boolean; input?: string } = {}) {

    const repo = temporaryFolder("eesha-row-ask-");
    const home = temporaryFolder("eesha-row-ask-home-");

    const gate = createPermissionGate({
        provider: options.acp ? "kiro" : "claude",
        acp: options.acp ?? false,
        chatId: "chat-1",
        workingFolder: repo,
        level: () => options.acp ? "agent" : "manual",
        book: new AnswerBook(path.join(temporaryFolder("eesha-row-ask-book-"), "permissions.json")),
        addFolder: () => undefined,
        home
    });

    const resolved = { ...call, ...(call.paths ? { paths: call.paths.map(one => path.isAbsolute(one) ? one : path.join(repo, one)) } : {}) };
    const decision = gate.decide(resolved, createJail(repo));

    if (decision.verdict !== "ask")
        throw new Error(`Expected a card for ${call.tool}.`);

    return {
        repo,
        card: decision.card,
        open: { askId: "p1", text: decision.card.title, permission: { tool: call.tool, ...(options.input ? { input: options.input } : {}), card: decision.card } }
    };
}

describe("the row's ask", () => {

    it("is a question with only its id for a plain question", () => {

        expect(rowAsk({ askId: "q1", text: "Which store?" })).toEqual({ askId: "q1", kind: "question" });
    });

    it("says a command card runs a command, and offers Allow once and Deny", () => {

        const { open } = asked({ tool: "Bash", what: "command", command: "npm test" });

        expect(rowAsk(open)).toEqual({ askId: "p1", kind: "permission", tool: "command", text: "npm test", answers: ["allow-once", "deny"] });
    });

    it("says a chained command, and one that can only be allowed once, run a command too", () => {

        expect(rowAsk(asked({ tool: "Bash", what: "command", command: "npm i && npm test" }).open))
            .toMatchObject({ tool: "command", text: "npm i && npm test", answers: ["allow-once", "deny"] });

        // Copilot asking to run outside its sandbox: the card has no remember choices.
        const once = asked({ tool: "shell", what: "command", command: "npm test", onceOnly: true });

        expect(once.card.type).toBe("once");
        expect(rowAsk(once.open)).toMatchObject({ tool: "command", text: "npm test", answers: ["allow-once", "deny"] });
    });

    it("names the file for an edit or a read, and how many more there are", () => {

        expect(rowAsk(asked({ tool: "Edit", what: "edit", paths: ["src/a.ts"] }).open)).toMatchObject({ tool: "edit", text: "src/a.ts" });

        expect(rowAsk(asked({ tool: "Edit", what: "edit", paths: ["src/a.ts", "src/b.ts", "src/c.ts"] }).open))
            .toMatchObject({ tool: "edit", text: "src/a.ts and 2 more" });

        // A read only asks on an ACP agent at Agent's Choice.
        expect(rowAsk(asked({ tool: "read", what: "read", paths: ["notes.md"], acpKind: "read" }, { acp: true }).open))
            .toMatchObject({ tool: "read", text: "notes.md" });
    });

    it("says what an edit card with no file wants, from the card's heading", () => {

        const { card, open } = asked({ tool: "Write", what: "edit" });

        expect(card.type).toBe("once");
        expect(rowAsk(open)).toMatchObject({ tool: "edit", text: "Write" });
    });

    it("gives the address for a web card", () => {

        expect(rowAsk(asked({ tool: "WebFetch", what: "web", url: "https://example.test/a" }).open))
            .toMatchObject({ tool: "web", text: "https://example.test/a" });

        expect(rowAsk(asked({ tool: "WebSearch", what: "web", search: "vitest mocks" }).open))
            .toMatchObject({ tool: "web", text: "vitest mocks" });
    });

    it("calls an MCP tool or any other tool other", () => {

        expect(rowAsk(asked({ tool: "mcp__ado__get", what: "mcp", server: "ado", mcpTool: "get" }).open))
            .toMatchObject({ tool: "other", text: "ado/get" });

        expect(rowAsk(asked({ tool: "Magic", what: "tool", name: "Magic" }).open)).toMatchObject({ tool: "other", text: "Magic" });
        expect(rowAsk(asked({ tool: "?", what: "unknown" }).open)).toMatchObject({ tool: "other", text: "?" });
    });

    it("marks a card about a path outside the session's folders, and gives that path", () => {

        const outside = temporaryFolder("eesha-row-ask-outside-");
        const file = path.join(outside, "notes.md");

        const read = asked({ tool: "Read", what: "read", paths: [file], writes: false });

        expect(read.card.type).toBe("outside");
        expect(rowAsk(read.open)).toEqual({ askId: "p1", kind: "permission", tool: "read", text: file, outside: true, answers: ["allow-once", "deny"] });

        expect(rowAsk(asked({ tool: "Edit", what: "edit", paths: [file] }).open)).toMatchObject({ tool: "edit", outside: true });
        expect(rowAsk(asked({ tool: "Bash", what: "command", command: `cat ${file}`, paths: [file] }).open)).toMatchObject({ tool: "command", outside: true });
    });

    it("keeps the text to one short line", () => {

        const long = `echo ${"x".repeat(300)}`;

        const text = (rowAsk(asked({ tool: "Bash", what: "command", command: long }).open) as { text: string }).text;

        expect(text.length).toBe(160);
        expect(text.endsWith("...")).toBe(true);
    });

    it("offers only Open for a card the runtime drew itself", () => {

        expect(rowAsk({ askId: "p2", text: "Allow?", permission: { tool: "shell", input: "npm test" } }))
            .toEqual({ askId: "p2", kind: "permission", tool: "other", text: "npm test", answers: [] });
    });
});

describe("an answer from the popup", () => {

    const card: PermissionCard = { type: "command", title: "claude wants to run a command", level: "Manual", shown: "npm test", scopes: ["session"], kind: "command" };

    it("is sent as the words the card's own buttons send, Deny with no reason", () => {

        expect(listAnswerText({ tool: "Bash", card }, "allow-once")).toBe("Allow once");
        expect(listAnswerText({ tool: "Bash", card }, "deny")).toBe("Deny");
    });

    it("is not sent for a question or a card the runtime drew itself", () => {

        expect(listAnswerText(undefined, "deny")).toBeUndefined();
        expect(listAnswerText({ tool: "shell", input: "npm test" }, "allow-once")).toBeUndefined();
    });

    it("takes only Allow once and Deny from the page", () => {

        expect(["allow-once", "deny"].every(isListAnswer)).toBe(true);
        expect(["allow_always", "Always: npm test", "once", undefined].some(isListAnswer)).toBe(false);
    });

    // An ACP agent: our Allow once is read as allow, once - the provider
    // turns that into the agent's own "allow once", never an "always".
    it("means allowed once to the gate on an ACP agent, and nothing is saved", async () => {

        const { open, repo } = asked({ tool: "execute", what: "command", command: "npm test", acpKind: "execute" }, { acp: true });

        const gate = createPermissionGate({
            provider: "kiro", acp: true, chatId: "chat-1", workingFolder: repo, level: () => "agent",
            book: new AnswerBook(path.join(temporaryFolder("eesha-row-ask-book-"), "permissions.json")),
            addFolder: () => undefined
        });

        const call: GateCall = { tool: "execute", what: "command", command: "npm test", acpKind: "execute" };

        const answer = await askCard(() => ({ askId: "p1", answer: Promise.resolve(listAnswerText(open.permission, "allow-once")!) }), gate, call, open.permission.card);

        expect(answer).toEqual({ allow: true, note: "allowed once by you" });
    });
});
