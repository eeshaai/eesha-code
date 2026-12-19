import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { kiroV3McpServer } from "../kiroV3AcpExtension";
import { answerText, type PermissionLevel } from "../../../models/permissionCard";
import type { AskPermission } from "../../../models/run";
import type { AgentSessionConfig, AskRequest } from "../../AgentSession";
import { AnswerBook, copilotToolCall, createPermissionGate, type GateCall, PermissionGate, UNANSWERED_NOTE } from "../../permissions";
import { createJail } from "../pathJail";
import { AcpAgentSession, gatedAcpAnswer } from "../AcpProvider";
import { CopilotAgentSession, sessionConfig } from "../CopilotProvider";

/*
 * Our own permission check, wired into a Copilot session and an ACP
 * agent's permission requests. The decisions
 * are `gate.test.ts`'s; this file proves each provider acts on them.
 */

function temporaryFolder(prefix: string): string {

    return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function gateFor(provider: string, acp: boolean, level: PermissionLevel): { gate: PermissionGate; root: string; home: string; book: AnswerBook } {

    const root = temporaryFolder("eesha-gated-root-");
    const home = temporaryFolder("eesha-gated-home-");
    const book = new AnswerBook(path.join(home, "permissions.json"));

    const gate = createPermissionGate({
        provider, acp, chatId: "chat-1", workingFolder: root, level: () => level, book, addFolder: () => undefined, home
    });

    return { gate, root, home, book };
}

/** A question answered at once with `answer`, and the requests it was asked. */
function answering(answer: string) {

    const asked: AskRequest[] = [];

    return { asked, ask: (request: AskRequest) => { asked.push(request); return { askId: "a1", answer: Promise.resolve(answer) }; } };
}

describe("a Copilot session with our own permission check", () => {

    type PreToolUse = (input: { toolName: string; toolArgs: unknown }) => Promise<{ permissionDecision?: string } | undefined>;
    type Handler = (request: unknown) => Promise<{ kind: string; feedback?: string }>;

    function copilot(level: PermissionLevel, answer?: string) {

        const { gate, root, home, book } = gateFor("ghcp", false, level);

        const told: AskPermission[] = [];
        const questions = answer === undefined ? undefined : answering(answer);

        const options = sessionConfig(
            { workingDirectory: root, env: {}, interactive: questions !== undefined } as unknown as AgentSessionConfig,
            undefined, undefined, questions?.ask, false, undefined,
            permission => told.push(permission),
            gate) as unknown as { hooks: { onPreToolUse: PreToolUse }; onPermissionRequest: Handler };

        return { options, told, asked: questions?.asked ?? [], root, home, book };
    }

    it("the pre-tool hook forces a request for a call that needs a card, and lets the rest through", async () => {

        const { options } = copilot("semi");

        expect(await options.hooks.onPreToolUse({ toolName: "powershell", toolArgs: { command: "npm test" } })).toEqual({ permissionDecision: "ask" });
        expect(await options.hooks.onPreToolUse({ toolName: "view", toolArgs: { path: "a.ts" } })).toBeUndefined();
    });

    it("the pre-tool hook refuses a protected path", async () => {

        const { options, home } = copilot("auto");

        expect(await options.hooks.onPreToolUse({ toolName: "view", toolArgs: { path: path.join(home, ".ssh", "id_rsa") } }))
            .toMatchObject({ permissionDecision: "deny" });
    });

    it("the request shows our card and saves our answer - never the runtime's own", async () => {

        const { options, asked, told, book } = copilot("semi", "This folder: npm test *");

        const result = await options.onPermissionRequest({ kind: "shell", fullCommandText: "npm test -- --run", toolCallId: "c1" });

        expect(result).toEqual({ kind: "approve-once", approvedInteractively: true });
        expect(asked[0].permission?.card?.title).toBe("copilot wants to run a command");
        expect(book.list()).toMatchObject([{ scope: "folder", pattern: "npm test *", agent: "ghcp" }]);
        expect(told.at(-1)?.note).toBe("allowed by your answer `npm test *` (this folder)");
    });

    it("a Deny reaches the agent with the reason", async () => {

        const { options } = copilot("semi", "Deny: not now");

        expect(await options.onPermissionRequest({ kind: "shell", fullCommandText: "npm test" }))
            .toEqual({ kind: "reject", feedback: "The person denied this tool call and said: not now" });
    });

    it("a card closed without an answer does not run the call, and the row says so", async () => {

        const { gate, root } = gateFor("ghcp", false, "semi");
        const told: AskPermission[] = [];

        const options = sessionConfig(
            { workingDirectory: root, env: {}, interactive: true } as unknown as AgentSessionConfig,
            undefined, undefined, () => ({ askId: "a1", answer: Promise.reject(new Error("turn stopped")) }),
            false, undefined, permission => told.push(permission), gate) as unknown as { onPermissionRequest: Handler };

        expect(await options.onPermissionRequest({ kind: "shell", fullCommandText: "npm test", toolCallId: "c1" }))
            .toEqual({ kind: "user-not-available" });
        expect(told).toEqual([expect.objectContaining({ note: UNANSWERED_NOTE, refused: true })]);
    });

    it("asking to run outside the sandbox is a once-only card", async () => {

        const { options, asked } = copilot("semi", "Allow once");

        await options.onPermissionRequest({ kind: "shell", fullCommandText: "npm i", requestSandboxBypass: true });

        expect(asked[0].permission?.card?.type).toBe("once");
    });

    it("a completed call tells the check's afterTool, with the call's arguments and outcome", () => {

        let emit: (event: unknown) => void = () => undefined;

        const sdk = { sessionId: "copilot-1", on: (handler: (event: unknown) => void) => { emit = handler; return () => undefined; } };
        const session = new CopilotAgentSession({} as never, sdk as never);

        const told: [GateCall, string][] = [];

        session.afterTool = (call, outcome) => told.push([call, outcome]);

        emit({ type: "tool.execution_start", data: { toolName: "powershell", toolCallId: "c1", arguments: { command: "npm test" } } });
        emit({ type: "tool.execution_complete", data: { toolCallId: "c1", success: false } });

        emit({ type: "tool.execution_start", data: { toolName: "view", toolCallId: "c2", arguments: { path: "a.ts" } } });
        emit({ type: "tool.execution_complete", data: { toolCallId: "c2", success: true } });

        // A completion whose start was never seen: no hook.
        emit({ type: "tool.execution_complete", data: { toolCallId: "c9", success: true } });

        expect(told).toEqual([
            [copilotToolCall("powershell", { command: "npm test" }), "failed"],
            [copilotToolCall("view", { path: "a.ts" }), "done"]
        ]);
        expect(told[0][0]).toMatchObject({ what: "command", command: "npm test" });
    });

    it("a broken afterTool never throws into the runtime", () => {

        const home = temporaryFolder("eesha-gated-home-");

        const gate = createPermissionGate({
            provider: "ghcp", acp: false, chatId: "chat-1", workingFolder: home, level: () => "auto",
            book: new AnswerBook(path.join(home, "permissions.json")), addFolder: () => undefined, home,
            afterTool: () => { throw new Error("broken"); }
        });

        expect(() => gate.afterTool?.({ tool: "powershell", what: "command", command: "ls" }, "done")).not.toThrow();
    });
});

describe("an ACP agent's request with our own permission check", () => {

    const OPTIONS = [
        { optionId: "a1", kind: "allow_once", name: "Yes" },
        { optionId: "a2", kind: "allow_always", name: "Always" },
        { optionId: "r1", kind: "reject_once", name: "No" }
    ];

    async function acp(level: PermissionLevel, toolCall: Record<string, unknown>, answer?: string, options = OPTIONS, ownTool = false) {

        const { gate, root, home, book } = gateFor("kiro", true, level);

        const told: AskPermission[] = [];
        const questions = answer === undefined ? undefined : answering(answer);

        const session = { allowedWithoutAsking: (permission: AskPermission) => told.push(permission) } as unknown as AcpAgentSession;

        const outcome = await gatedAcpAnswer({
            gate,
            jail: createJail(root),
            toolCall: toolCall as never,
            requested: toolCall as never,
            options,
            answer: undefined,
            params: {},
            ownTool,
            session,
            ask: questions?.ask
        });

        return { outcome, told, asked: questions?.asked ?? [], root, home, book };
    }

    it("Agent's Choice shows a card for every request, and a yes is the agent's allow once", async () => {

        const { outcome, asked } = await acp("agent", { kind: "read", title: "Read a.ts", locations: [] }, "Allow once");

        expect(asked).toHaveLength(1);
        expect(outcome).toEqual({ outcome: { outcome: "selected", optionId: "a1" } });
    });

    it("runs Eesha Code's own connector tools without a card, and shows one for another server's tool", async () => {

        // As kiro-cli 3.10.1 sends it: the server is named on the request, beside the tool call.
        const request = (serverName: string) => ({ _meta: { kiro: { toolId: "mcp_x", mcpTool: { version: 1, identity: { serverName, toolName: "design_guide" } } } } });

        expect(kiroV3McpServer(request("eesha-connectors"))).toBe("eesha-connectors");
        expect(kiroV3McpServer(request("other"))).toBe("other");
        expect(kiroV3McpServer({ toolCall: { title: "@eesha-connectors/design_guide" } })).toBeUndefined();

        const toolCall = { title: "@eesha-connectors/design_guide" };

        const own = await acp("semi", toolCall, "Deny", OPTIONS, true);

        expect(own.asked).toHaveLength(0);
        expect(own.outcome).toEqual({ outcome: { outcome: "selected", optionId: "a1" } });

        // The title alone is not enough.
        expect((await acp("semi", toolCall, "Deny")).asked).toHaveLength(1);
    });

    it("never picks the agent's 'always' answer, even when it is the only yes", async () => {

        const { outcome } = await acp("auto", { kind: "execute", rawInput: { command: "ls" } }, undefined,
            [{ optionId: "a2", kind: "allow_always", name: "Always" }, { optionId: "r1", kind: "reject_once", name: "No" }]);

        expect(outcome).toEqual({ outcome: { outcome: "cancelled" } });
    });

    it("a no is the agent's reject once, and the row says who denied it", async () => {

        const { outcome, told } = await acp("semi", { kind: "execute", rawInput: { command: "rm -rf x" } }, "Deny");

        expect(outcome).toEqual({ outcome: { outcome: "selected", optionId: "r1" } });
        expect(told.at(-1)).toMatchObject({ note: "denied by you", refused: true });
    });

    it("a card closed without an answer cancels the call, and the row says so", async () => {

        const { gate, root } = gateFor("kiro", true, "semi");
        const told: AskPermission[] = [];
        const session = { allowedWithoutAsking: (permission: AskPermission) => told.push(permission) } as unknown as AcpAgentSession;
        const toolCall = { kind: "execute", rawInput: { command: "rm -rf x" } };

        const outcome = await gatedAcpAnswer({
            gate,
            jail: createJail(root),
            toolCall: toolCall as never,
            requested: toolCall as never,
            options: OPTIONS,
            answer: undefined,
            params: {},
            session,
            ask: () => ({ askId: "a1", answer: Promise.reject(new Error("turn stopped")) })
        });

        expect(outcome).toEqual({ outcome: { outcome: "cancelled" } });
        expect(told).toEqual([expect.objectContaining({ note: UNANSWERED_NOTE, refused: true })]);
    });

    it("Semi Auto lets an edit through without a card, and says so on the row", async () => {

        // Relative: read against the session's working folder.
        const { outcome, asked, told } = await acp("semi", { kind: "edit", title: "Edit", locations: [{ path: "a.ts" }] }, "Deny");

        expect(asked).toHaveLength(0);
        expect(outcome).toEqual({ outcome: { outcome: "selected", optionId: "a1" } });
        expect(told[0].note).toBe("auto-allowed (Semi Auto)");
    });

    it("Kiro's Review changes accepts a file in a folder added from a card this turn, and still refuses one outside", async () => {

        const { gate, root } = gateFor("kiro", true, "semi");
        const jail = createJail(root);

        const other = temporaryFolder("eesha-gated-other-");

        fs.mkdirSync(path.join(other, ".git"));

        // The write's card, answered with Add folder.
        const write: GateCall = { tool: "Write file", what: "edit", paths: [path.join(other, "bla.ts")], writes: true };
        const decision = gate.decide(write, jail);

        if (decision.verdict !== "ask")
            throw new Error("expected a card");

        expect(gate.answer(write, decision.card, answerText({ choice: "addFolder", folder: other })).allow).toBe(true);

        // The jail still holds only the folder the session started with.
        const review = async (file: string) => gatedAcpAnswer({
            gate,
            jail,
            toolCall: { toolCallId: "turn_approval_1", title: "Review changes" } as never,
            requested: undefined,
            options: OPTIONS,
            answer: { optionId: "a1", paths: [file], line: "accepted" },
            params: {},
            session: undefined,
            ask: undefined
        });

        expect(await review(path.join(other, "bla.ts"))).toEqual({ outcome: { outcome: "selected", optionId: "a1" } });
        expect(await review(path.join(temporaryFolder("eesha-gated-far-"), "x.ts"))).toEqual({ outcome: { outcome: "selected", optionId: "r1" } });
    });
});
