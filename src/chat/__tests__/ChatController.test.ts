import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentSessions, AskDesk, type AgentSession } from "../../core/agent";
import type { AgentEvent, CompactResult } from "../../core/agent/AgentSession";
import { keepCommandList } from "../../core/agent/commandListFile";
import { AnswerBook, askCard, createPermissionGate, type GateCall } from "../../core/agent/permissions";
import { createJail } from "../../core/agent/providers/pathJail";
import { chatEventsPath } from "../../core/events/eventFile";
import type { PluginHost } from "../../core/plugins/PluginHost";
import type { SavedAnswer } from "../../core/models/permissionCard";
import { COMPACTED_KIND, type ToChatHost, type ToChatView } from "../../shared/chatMessages";
import type { AiPick } from "../../sdd/config/sddConfig";
import { type ChatHost, type ChatNotice, type PhaseOwner, TURN_FAILED, TURN_STOPPED } from "../chatHost";
import { APPLIED_PREFIX, ChatController, PICK_PREFIX } from "../ChatController";

/*
 * The chat's send path with a fake host: no server and no
 * agent. `runCall` is replaced, so a turn here is one the test
 * starts, talks through and ends by hand. What is under test is what
 * the chat sends to the runtime and when it carries a conversation on,
 * reopens it, or refuses.
 */

vi.mock("../../sdd/phase/runPhase", async () => {

    const actual = await vi.importActual<typeof import("../../sdd/phase/runPhase")>("../../sdd/phase/runPhase");

    return { ...actual, runCall: vi.fn() };
});

// The pickers' lists start runtime CLIs - never in a test.
vi.mock("../aiChoice", async () => {

    const actual = await vi.importActual<typeof import("../aiChoice")>("../aiChoice");

    return {
        ...actual,
        modelsOf: vi.fn(async () => undefined),
        refreshModels: vi.fn(async () => true),
        toolsOf: vi.fn(async () => []),
        providerIds: vi.fn(async () => ["ghcp", "claude"]),
        aiChoiceMessage: vi.fn(async () => ({ providers: ["ghcp", "claude"] }))
    };
});

// Claude's saved conversations are on this machine - never read here.
vi.mock("../../core/agent/providers/claudeRewind", async () => {

    const actual = await vi.importActual<typeof import("../../core/agent/providers/claudeRewind")>("../../core/agent/providers/claudeRewind");

    return { ...actual, claudeCutPoint: vi.fn(), forkClaudeConversation: vi.fn() };
});

// Kiro is never started here: whether a runtime is Kiro v3, and its cut, are stand-ins.
vi.mock("../../core/agent/providers/kiroSessions", async () => {

    const actual = await vi.importActual<typeof import("../../core/agent/providers/kiroSessions")>("../../core/agent/providers/kiroSessions");

    return { ...actual, isKiroV3: vi.fn(() => false), cutKiroConversation: vi.fn() };
});

import { runCall } from "../../sdd/phase/runPhase";
import { claudeCutPoint, forkClaudeConversation } from "../../core/agent/providers/claudeRewind";
import { cutKiroConversation, isKiroV3 } from "../../core/agent/providers/kiroSessions";
import { lastSession, parseEvents } from "../../core/events/runEvents";
import { listChats } from "../chatHistory";
import { CARRY_PREFIX, TITLES_KEY } from "../ChatController";
import { FILES_ONLY_LINE } from "../chatController/sending";
import type { SentFile } from "../../shared/composeFiles";
import { snapshot } from "../turnSnapshot";
import { diffStamp } from "../../view/diff/partApply";

const runSessionMock = vi.mocked(runCall);
const cutPointMock = vi.mocked(claudeCutPoint);
const forkMock = vi.mocked(forkClaudeConversation);

type Call = Parameters<typeof runCall>[0];
type Hooks = Parameters<typeof runCall>[1];

let workspace: string;

beforeEach(() => {

    runSessionMock.mockReset();
    cutPointMock.mockReset();
    forkMock.mockReset();

    workspace = fs.mkdtempSync(path.join(os.tmpdir(), "chat-controller-"));
});

afterEach(() => {

    // Retried: on Windows a git process can still hold a folder for a moment.
    fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A host with nothing behind it but memory. */
function fakeHost() {

    const values = new Map<string, unknown>();
    const notes: string[] = [];
    const sessions = new AgentSessions();

    const host: ChatHost = {
        store: {
            get: <T>(key: string) => values.get(key) as T | undefined,
            update: async (key: string, value: unknown) => {

                if (value === undefined)
                    values.delete(key);
                else
                    values.set(key, value);
            }
        },
        ai: { workspaceFolder: () => undefined, warn: () => undefined },
        logPlace: "The test log",
        workspace: () => workspace,
        folders: () => [workspace],

        // The working folder only, as it is when the test asks.
        changeFolders: () => {

            const folder = host.workspace();

            return folder ? [folder] : [];
        },
        historyKey: () => workspace,
        scratchFolder: folder => path.join(folder, ".scratch"),
        plugins: () => ({}) as PluginHost,
        sessions: () => sessions,
        searchFiles: async () => [],
        searchPaths: async () => [],
        pathReferences: async () => ({ lines: [] }),
        systemInstructions: () => undefined,
        note: text => { notes.push(text); },
        askText: async () => undefined,
        confirm: async () => true,
        openFile: () => undefined,
        showDiff: async () => undefined,
        showTurnDiff: async () => undefined,
        showReview: async () => undefined,
        trash: async () => undefined,
        announceAsk: () => undefined,
        holder: () => undefined,
        show: () => undefined,
        changed: async () => undefined,
        renamed: () => undefined,
        deleted: () => undefined,
        copied: () => undefined,
        notify: () => undefined,
        permissions: { saved: () => [], remove: () => false }
    };

    return { host, values, notes, sessions };
}

/** A chat drawn on a surface that keeps what it was sent. */
function chatOn(host: ChatHost, chatId = "chat-1") {

    const posted: ToChatView[] = [];

    const chat = new ChatController(host, chatId);

    chat.attach({ post: message => { posted.push(message); } });

    return {
        chat,
        posted,
        send: (text: string, extra: Partial<Extract<ToChatHost, { type: "send" }>> = {}) =>
            chat.receive({ type: "send", text, ...extra }),
        logs: () => posted.filter((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log").map(one => one.text)
    };
}

/** A session the registry can hold, as a runtime's would be. */
function liveSession(id: string) {

    const sent: unknown[] = [];
    const answers: [string, string][] = [];
    let disposed = false;

    const session: AgentSession = {
        id,
        status: "working",
        send: async message => { sent.push(message); },
        sendAndWait: async () => undefined,
        abort: async () => undefined,
        dispose: async () => { disposed = true; },
        on: () => () => undefined,
        respond: async (askId: string, answer: string) => { answers.push([askId, answer]); }
    };

    return { session, sent, answers, disposed: () => disposed };
}

/**
 * The next turn: it stays open until the test ends it. Its session id is
 * reported at once, as a runtime reports it on start.
 */
function nextTurn(sessionId: string) {

    let finish: (success: boolean) => void = () => undefined;
    let call: Call | undefined;
    let hooks: Hooks | undefined;

    const killed = vi.fn();

    runSessionMock.mockImplementationOnce((given, host) => {

        call = given;
        hooks = host;

        host.registerKill?.(killed);
        host.onSession?.(sessionId);

        return new Promise(resolve => {

            finish = success => resolve({ success, sessionId });
        });
    });

    return {
        killed,
        call: () => call,
        hooks: () => hooks,
        finish: (success = true) => finish(success)
    };
}

/** Waits up to about 20 seconds; git calls can be slow when many test files run at once. */
async function until(check: () => boolean): Promise<void> {

    for (let tries = 0; tries < 2000 && !check(); tries++)
        await new Promise(resolve => setTimeout(resolve, 10));

    expect(check()).toBe(true);
}

/** Lets a handled message settle. */
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

/*
 * A message nobody typed just then (see `server/background`): Eesha
 * Code's own - a wakeup, a job's end - goes in marked and is drawn as a
 * line, not as the person's; a schedule's is the person's own words.
 */
describe("a message nobody typed just then", () => {

    it("sends Eesha Code's own message as written, marked, and has its line drawn in its place", async () => {

        const { host } = fakeHost();
        const pathReferences = vi.fn(async () => ({ lines: ["should not be asked"] }));

        host.pathReferences = pathReferences;

        const { chat, posted } = chatOn(host);
        const turn = nextTurn("s1");
        const text = "Automatic message from Eesha Code, not from the person.\n> not a path\n@vitest/expect";

        expect(chat.wake("Background job \"tests\" ended - exit code 1.", text, "job", "C:\\jobs\\j-1.log")).toBe(true);

        await until(() => turn.call() !== undefined);

        expect(turn.call()!.prompt).toBe(text);
        expect(turn.call()!.automatic).toBe(true);
        expect(pathReferences).not.toHaveBeenCalled();

        // The runtime logs the message: the line it carries is the one drawn.
        turn.hooks()!.onOutput!(`${text}\n`, "stdout", { kind: "prompt" });

        const prompt = posted.find((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && one.meta?.kind === "prompt");

        expect(prompt?.meta).toMatchObject({ automatic: "Background job \"tests\" ended - exit code 1.", detail: "C:\\jobs\\j-1.log" });

        turn.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));
    });

    it("sends a schedule's message as the person typed it, under a line across the thread", async () => {

        const { host } = fakeHost();
        const { chat, posted } = chatOn(host);
        const turn = nextTurn("s1");

        chat.wake("Started by schedule \"Morning\" (weekdays at 09:00).", "Check the open PRs.", "schedule");

        await until(() => turn.call() !== undefined);

        expect(turn.call()!.prompt).toBe("Check the open PRs.");
        expect(turn.call()!.automatic).toBeUndefined();
        expect(posted.find(one => one.type === "log" && one.meta?.kind === "background")).toMatchObject({
            text: "Started by schedule \"Morning\" (weekdays at 09:00).\n"
        });

        turn.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));
    });

    it("sends nothing while a turn runs, so the caller tries again later", async () => {

        const { host } = fakeHost();
        const { chat, send } = chatOn(host);
        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        expect(chat.wake("Wakeup", "Automatic message from Eesha Code, not from the person.", "ai")).toBe(false);
        expect(runSessionMock).toHaveBeenCalledTimes(1);

        turn.finish();
    });

    /* The person's send still reads its files when the job's end comes: the job's end must not be lost. */
    it("starts its turn at once, so a message the person sends at the same moment cannot push it out", async () => {

        const { host } = fakeHost();
        const { chat, send } = chatOn(host);
        const turn = nextTurn("s1");
        const text = "Automatic message from Eesha Code, not from the person. Your background job ended.";

        send("typed just then");

        expect(chat.wake("Background job \"tests\" ended - exit code 0.", text, "job")).toBe(true);
        expect(chat.working).toBe(true);

        await until(() => turn.call() !== undefined);
        await settle();

        expect(turn.call()!.prompt).toBe(text);
        expect(runSessionMock).toHaveBeenCalledTimes(1);

        turn.finish();
        await until(() => !chat.working);
    });

    /* So the AI knows what is out even after compaction, and can stop what the message makes useless. */
    it("puts the chat's background work still out under a message the person sends, not under its own", async () => {

        const { host } = fakeHost();
        const out = "Background work still out in this chat (Eesha Code adds this line, the person did not type it): job j-1 \"tests\", running for 2 min.";
        const backgroundOut = vi.fn(() => out);

        host.backgroundOut = backgroundOut;

        const { chat, send, posted } = chatOn(host);
        const first = nextTurn("s1");

        send("forget the tests, fix the parser");
        await until(() => first.call() !== undefined);

        expect(first.call()!.prompt).toBe(`forget the tests, fix the parser\n\n${out}`);

        // The thread shows the message as typed; the line is under "Also sent to the agent".
        expect(first.call()!.shown).toBe("forget the tests, fix the parser");
        first.hooks()!.onOutput!(`${first.call()!.prompt}\n`, "stdout", { kind: "prompt" });
        expect(posted.find((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && one.meta?.kind === "prompt")?.meta?.sentWith).toEqual([out]);

        first.finish();
        await until(() => !chat.working);

        backgroundOut.mockClear();

        const second = nextTurn("s1");

        chat.wake("Background job \"tests\" ended - exit code 0.", "Automatic message from Eesha Code, not from the person.", "job");
        await until(() => second.call() !== undefined);

        expect(backgroundOut).not.toHaveBeenCalled();
        expect(second.call()!.prompt).toBe("Automatic message from Eesha Code, not from the person.");

        second.finish();
        await until(() => !chat.working);
    });

    it("tells the host the person sent a message once it starts a turn or reaches the running one - not for its own, not for a refused one", async () => {

        const { host } = fakeHost();
        const personSent = vi.fn();

        host.personSent = personSent;

        const { chat, send } = chatOn(host);
        const first = nextTurn("s1");

        // Refused: the first turn has no conversation yet.
        send("one");
        send("too soon");
        await until(() => first.call() !== undefined);
        await settle();

        expect(personSent).toHaveBeenCalledTimes(1);

        first.finish();
        await until(() => !chat.working);

        const second = nextTurn("s1");

        chat.wake("Background job \"tests\" ended - exit code 0.", "Automatic message from Eesha Code, not from the person.", "job");
        await until(() => second.call() !== undefined);

        expect(personSent).toHaveBeenCalledTimes(1);

        second.finish();
        await until(() => !chat.working);
    });

    it("tells the host once a turn is over, so what waited for the chat goes now", async () => {

        const { host } = fakeHost();
        const turnOver = vi.fn();

        host.turnOver = turnOver;

        const { chat, send } = chatOn(host);
        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        expect(turnOver).not.toHaveBeenCalled();

        turn.finish();
        await until(() => turnOver.mock.calls.length === 1);

        expect(chat.working).toBe(false);
    });

    it("draws a background line, with the file its Output button opens", () => {

        const { host } = fakeHost();
        const { chat, posted } = chatOn(host);

        chat.backgroundLine("Background job \"tests\" stopped by you after 2 min.", "C:\\jobs\\j-1.log");

        expect(posted.at(-1)).toMatchObject({
            type: "log", stream: "system", text: "Background job \"tests\" stopped by you after 2 min.\n",
            meta: { kind: "background", detail: "C:\\jobs\\j-1.log" }
        });
    });
});

describe("the chat's send path", () => {

    it("starts a new conversation on the first message, in the working folder", async () => {

        const { host } = fakeHost();
        const { send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("hello");

        await until(() => turn.call() !== undefined);

        expect(turn.call()!.prompt).toBe("hello");
        expect(turn.call()!.continueSession).toBeUndefined();
        expect(turn.call()!.verbatim).toBe(true);
        expect(turn.hooks()!.workspace).toBe(workspace);

        turn.finish();

        await until(() => posted.some(one => one.type === "busy" && !one.running));
    });

    it("carries the conversation on with the next message", async () => {

        const { host } = fakeHost();
        const { send, posted } = chatOn(host);

        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);
        first.finish();
        await until(() => posted.filter(one => one.type === "busy" && !one.running).length === 1);

        const second = nextTurn("s1");

        send("two");
        await until(() => second.call() !== undefined);

        expect(second.call()!.prompt).toBe("two");
        expect(second.call()!.continueSession).toBe("s1");

        second.finish();
    });

    it("reopens the conversation when the model changed since the last turn", async () => {

        const { host, values, sessions } = fakeHost();
        const { send, posted, logs } = chatOn(host);

        values.set(PICK_PREFIX + "chat-1", { provider: "ghcp", model: "model-a" });

        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);

        const live = liveSession("s1");

        sessions.hold("chat", live.session);
        first.finish();
        await until(() => posted.filter(one => one.type === "busy" && !one.running).length === 1);

        values.set(PICK_PREFIX + "chat-1", { provider: "ghcp", model: "model-b" });

        const second = nextTurn("s1");

        send("two");
        await until(() => second.call() !== undefined);

        expect(logs()).toContain("Model changed from model-a to model-b - reopening the conversation.\n");
        expect(live.disposed()).toBe(true);
        expect(second.call()!.ai.args.model).toBe("model-b");

        second.finish();
    });

    it("reopens the conversation when the tools pick changed since the last turn", async () => {

        const { host, values } = fakeHost();
        const { send, posted, logs } = chatOn(host);

        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);
        first.finish();
        await until(() => posted.filter(one => one.type === "busy" && !one.running).length === 1);

        // What the first turn opened with, as the chat wrote it down.
        expect(values.get(APPLIED_PREFIX + "chat-1")).toBeDefined();

        values.set(APPLIED_PREFIX + "chat-1", "something else");

        const second = nextTurn("s1");

        send("two");
        await until(() => second.call() !== undefined);

        expect(logs()).toContain("Tools or MCP servers changed - reopening the conversation with them.\n");

        second.finish();
    });

    it("keeps a started chat on the runtime it started on", async () => {

        const { host, values } = fakeHost();
        const { send, posted } = chatOn(host);

        values.set(PICK_PREFIX + "chat-1", { provider: "claude" });

        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);

        expect(first.call()!.ai.args.provider).toBe("claude");

        first.finish();
        await until(() => posted.filter(one => one.type === "busy" && !one.running).length === 1);

        // The pick is cleared - the settings' default (Copilot) would win.
        values.delete(PICK_PREFIX + "chat-1");

        const second = nextTurn("s1");

        send("two");
        await until(() => second.call() !== undefined);

        expect(second.call()!.ai.args.provider).toBe("claude");
        expect(values.get(PICK_PREFIX + "chat-1")).toMatchObject({ provider: "claude" });

        second.finish();
    });

    it("sends a message typed while the agent works into the running turn", async () => {

        const { host, sessions } = fakeHost();
        const { send, logs } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        const live = liveSession("s1");

        sessions.hold("chat", live.session);

        send("and also this");

        await until(() => live.sent.length === 1);

        expect(live.sent[0]).toEqual({ prompt: "and also this" });
        expect(logs()).toContain("and also this\n");
        expect(runSessionMock).toHaveBeenCalledTimes(1);

        turn.finish();
    });

    it("says so when a message comes before the first turn has its conversation", async () => {

        const { host, notes } = fakeHost();
        const { send } = chatOn(host);

        // A turn that has not reported its session yet.
        let finish: () => void = () => undefined;

        runSessionMock.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ success: true }); }));

        send("one");
        await until(() => runSessionMock.mock.calls.length === 1);

        send("two");
        await until(() => notes.length === 1);

        expect(notes[0]).toBe("Still starting - send it again in a moment.");

        finish();
    });

    it("stops a running turn: the cancel flag first, then every registered stop", async () => {

        const { host } = fakeHost();
        const { chat, send, posted, logs } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        // The second one is ignored: the turn is already stopping.
        chat.receive({ type: "cancel" });
        chat.receive({ type: "cancel" });
        await settle();

        expect(turn.hooks()!.isCancelled!()).toBe(true);
        expect(turn.killed).toHaveBeenCalledTimes(1);
        expect(logs().filter(line => line === "Stopped.\n")).toHaveLength(1);
        expect(posted.filter(one => one.type === "busy").at(-1)).toMatchObject({ running: true, doing: "stopping" });

        turn.finish(false);
        await until(() => logs().some(line => /^The turn ended \d+\.\ds after Stop\.\n$/.test(line)));
    });

    it("stops before the agent is called when Stop comes while the last turn's files are still listed", async () => {

        const { host } = fakeHost();
        const { chat, send, posted } = chatOn(host);

        const calls = runSessionMock.mock.calls.length;

        // Never ends by itself: only Stop can end this wait.
        chat.settling = new Promise<void>(() => undefined);

        send("one");
        await until(() => chat.busy);

        chat.receive({ type: "cancel" });
        await until(() => !chat.busy);

        expect(runSessionMock.mock.calls.length).toBe(calls);
        expect(posted.some(one => one.type === "unsent")).toBe(true);
    });

    it("hands an answer to the session that asked", async () => {

        const { host, sessions } = fakeHost();
        const { chat, send, posted, logs } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        const live = liveSession("s1");

        sessions.hold("chat", live.session);

        chat.receive({ type: "answer", askId: "q1", answer: "yes" });

        await until(() => live.answers.length === 1);

        expect(live.answers[0]).toEqual(["q1", "yes"]);
        expect(logs()).toContain("yes\n");

        turn.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));
    });

    /*
     * The Other sessions popup answers a card without opening the chat.
     * It must end the same as a click on the card in the chat's own page:
     * the gate reads the same words, and the thread gets the same line.
     */
    describe("an answer from the session list", () => {

        /** A running turn stopped on a real card from our own permission check, for `npm test`. */
        async function stoppedOnCard() {

            const { host, sessions } = fakeHost();
            const shown = chatOn(host);
            const turn = nextTurn("s1");

            shown.send("one");
            await until(() => turn.call() !== undefined);

            const gate = createPermissionGate({
                provider: "claude",
                acp: false,
                chatId: "chat-1",
                workingFolder: workspace,
                level: () => "manual",
                book: new AnswerBook(path.join(workspace, "permissions.json")),
                addFolder: () => undefined
            });

            const call: GateCall = { tool: "Bash", what: "command", command: "npm test" };
            const decision = gate.decide(call, createJail(workspace));

            if (decision.verdict !== "ask")
                throw new Error("Manual should ask about a command.");

            // The question reaches the chat the way a runtime's line does.
            const desk = new AskDesk(event => {

                if (event.kind === "ask")
                    turn.hooks()!.onOutput!(`${event.prompt}\n`, "stdout", { kind: "ask", askId: event.askId, prompt: event.prompt, permission: event.permission });

            }, () => "p1");

            const gateAnswer = askCard(request => desk.ask(request, "test"), gate, call, decision.card, "npm test");

            const live = liveSession("s1");
            const respond = vi.fn(async (askId: string, answer: string) => desk.respond(askId, answer));

            live.session.respond = respond;
            sessions.hold("chat", live.session);

            return { ...shown, turn, gateAnswer, respond, desk };
        }

        it("keeps the open card, so the session list can show what it wants", async () => {

            const { chat, turn, posted } = await stoppedOnCard();

            expect(chat.waitingAsk).toMatchObject({
                askId: "p1",
                permission: { tool: "Bash", input: "npm test", card: { type: "command", shown: "npm test" } }
            });

            turn.finish();
            await until(() => posted.some(one => one.type === "busy" && !one.running));
        });

        it("resolves the card through the normal path, and the chat's page sees it answered", async () => {

            const { chat, turn, posted, gateAnswer, respond } = await stoppedOnCard();

            expect(await chat.answerOutside("p1", "Allow once")).toBe("done");

            // The gate read it as the card's own Allow once.
            expect(await gateAnswer).toEqual({ allow: true, note: "allowed once by you" });
            expect(respond).toHaveBeenCalledWith("p1", "Allow once");

            // The same answer line a click on the page writes: drawn on the
            // page showing the chat, which closes the card, and kept in the file.
            const line = { type: "log", text: "Allow once\n", stream: "stdout", meta: { kind: "answer", askId: "p1" } };

            expect(posted).toContainEqual(line);
            expect(chat.waitingAsk).toBeUndefined();
            expect(parseEvents(fs.readFileSync(chatEventsPath(workspace, "chat-1"), "utf8")))
                .toContainEqual(expect.objectContaining({ kind: "answer", askId: "p1", text: "Allow once\n" }));

            turn.finish();
            await until(() => posted.some(one => one.type === "busy" && !one.running));
        });

        it("says gone for a card answered already, and for one it never had", async () => {

            const { chat, turn, posted, gateAnswer, respond } = await stoppedOnCard();

            expect(await chat.answerOutside("p1", "Deny")).toBe("done");
            expect(await gateAnswer).toEqual({ allow: false, note: "denied by you" });

            expect(await chat.answerOutside("p1", "Allow once")).toBe("gone");
            expect(await chat.answerOutside("p-unknown", "Deny")).toBe("gone");

            // Neither reached the session.
            expect(respond).toHaveBeenCalledTimes(1);

            turn.finish();
            await until(() => posted.some(one => one.type === "busy" && !one.running));
        });

        it("says gone while the page's own answer to the same card is on its way", async () => {

            const { chat, turn, posted, gateAnswer, respond, desk } = await stoppedOnCard();

            // The page's answer is sent, and the session has not taken it yet.
            let release: () => void = () => undefined;

            respond.mockImplementationOnce(async (askId, answer) => {

                await new Promise<void>(resolve => { release = resolve; });

                desk.respond(askId, answer);
            });

            chat.receive({ type: "answer", askId: "p1", answer: "Deny" });
            await until(() => respond.mock.calls.length === 1);

            expect(chat.waitingAsk?.askId).toBe("p1");
            expect(await chat.answerOutside("p1", "Allow once")).toBe("gone");
            expect(respond).toHaveBeenCalledTimes(1);

            // The page's answer is the one the card gets.
            release();

            expect(await gateAnswer).toEqual({ allow: false, note: "denied by you" });

            turn.finish();
            await until(() => posted.some(one => one.type === "busy" && !one.running));
        });
    });

    it("puts the log place in a failure the runtime gave no reason for", async () => {

        const { host } = fakeHost();
        const { send, logs } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        turn.finish(false);

        await until(() => logs().some(line => line.includes("The test log has the full log.")));
    });

    it("refuses to send with no working folder", async () => {

        const { host, notes } = fakeHost();

        host.workspace = () => undefined;

        const { send } = chatOn(host);

        send("one");
        await until(() => notes.length === 1);

        expect(notes[0]).toBe("Open a folder first - the session works in the workspace.");
        expect(runSessionMock).not.toHaveBeenCalled();
    });

    it("tells the view a message never went, so its Sending… line turns into Not sent", async () => {

        const { host, notes } = fakeHost();

        host.workspace = () => undefined;

        const { send, posted } = chatOn(host);

        send("one");
        await until(() => notes.length === 1);
        await settle();

        expect(posted.filter(one => one.type === "unsent")).toHaveLength(1);
    });

    it("tells the view nothing more when the turn logged the message's prompt line", async () => {

        const { host } = fakeHost();
        const { send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        // What the runtime logs once the message has gone.
        turn.hooks()!.onOutput!("one\n", "stdout", { kind: "prompt" });

        turn.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));
        await settle();

        expect(posted.some(one => one.type === "unsent")).toBe(false);
    });

    it("tells the view nothing more for a message that went into the running turn", async () => {

        const { host, sessions } = fakeHost();
        const { send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);
        turn.hooks()!.onOutput!("one\n", "stdout", { kind: "prompt" });

        const live = liveSession("s1");

        sessions.hold("chat", live.session);

        send("and also this");
        await until(() => live.sent.length === 1);
        await settle();

        expect(posted.some(one => one.type === "unsent")).toBe(false);

        turn.finish();
    });

    it("saves uploads under the scratch folder", async () => {

        const { host } = fakeHost();
        const { send } = chatOn(host);

        const turn = nextTurn("s1");

        send("look", { files: [{ kind: "upload", name: "note.txt", contentBase64: Buffer.from("hi").toString("base64") }] });

        await until(() => turn.call() !== undefined);

        const sent = turn.call()!.sentFiles ?? [];

        expect(sent).toHaveLength(1);
        expect(sent[0].path.startsWith(path.join(workspace, ".scratch", "attachments"))).toBe(true);

        turn.finish();
    });

    it("tells the agent to look at the files when a message is only files, and shows the message as typed", async () => {

        const { host } = fakeHost();
        const { send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("", { files: [{ kind: "upload", name: "shot.png", contentBase64: Buffer.from("hi").toString("base64") }] });

        await until(() => turn.call() !== undefined);

        expect(turn.call()!.prompt).toBe(FILES_ONLY_LINE);
        expect(turn.call()!.shown).toBe("");
        expect(turn.call()!.sentFiles).toHaveLength(1);

        turn.hooks()!.onOutput!("\n", "stdout", { kind: "prompt" });

        expect(posted.find((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && one.meta?.kind === "prompt")?.meta?.sentWith)
            .toEqual([FILES_ONLY_LINE]);

        turn.finish();
    });

});

describe("the Compact button", () => {

    /**
     * A held session whose compact says what the test gives it while it
     * runs, then answers `result`. `gate`: compact waits for it, so a
     * test can look while it runs.
     */
    function compactingSession(id: string, said: AgentEvent[], result: CompactResult, gate?: Promise<void>) {

        const handlers = new Set<(event: AgentEvent) => void>();
        const asked: (boolean | undefined)[] = [];

        const session: AgentSession = {
            ...liveSession(id).session,
            on: handler => { handlers.add(handler); return () => { handlers.delete(handler); }; },
            compact: async summarise => {

                asked.push(summarise);

                for (const event of said)
                    for (const handler of [...handlers])
                        handler(event);

                await gate;

                return result;
            }
        };

        return { session, asked, listening: () => handlers.size };
    }

    /** A chat whose first turn opened session `s1`, now held and idle. */
    async function heldChat(session: AgentSession) {

        const { host, sessions, notes } = fakeHost();
        const on = chatOn(host);

        const first = nextTurn("s1");

        on.send("one");
        await until(() => first.call() !== undefined);

        sessions.hold("chat", session);
        first.finish();
        await until(() => on.posted.filter(one => one.type === "busy" && !one.running).length === 1);

        return { ...on, notes };
    }

    const compactedLines = (posted: ToChatView[]) =>
        posted.filter((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && one.meta?.kind === COMPACTED_KIND);

    it("puts the runtime's own line in the thread, its new reading in the log, and its summary in a file", async () => {

        const held = compactingSession("s1", [
            { name: "summary", raw: {}, kind: "notice", text: "Kiro compacted the conversation into a summary.", compaction: { summary: "## Overview\nShort." } },
            { name: "context", raw: {}, kind: "notice", text: "Context 1% used", context: { used: 1, size: 100, percentOnly: true } }
        ], { ok: true });

        const { chat, posted } = await heldChat(held.session);

        // The session registry's own listener.
        const before = held.listening();

        chat.receive({ type: "compact" });
        await until(() => compactedLines(posted).length === 1);

        const line = compactedLines(posted);

        expect(line).toHaveLength(1);
        expect(line[0].text).toBe("Kiro compacted the conversation into a summary.\n");
        expect(line[0].meta?.ok).toBe(true);
        expect(fs.readFileSync(line[0].meta!.detail!, "utf8")).toBe("## Overview\nShort.");

        // The reading went out as a turn's would, so the meter moves.
        expect(posted.some(one => one.type === "log" && one.meta?.context?.used === 1)).toBe(true);
        expect(line[0].meta?.newReading).toBe(true);

        // Stopped listening once it ended.
        expect(held.listening()).toBe(before);
    });

    it("says the meter waits for the next message when the runtime sent no reading", async () => {

        const held = compactingSession("s1", [], { ok: true });
        const { chat, posted } = await heldChat(held.session);

        chat.receive({ type: "compact" });
        await until(() => compactedLines(posted).length === 1);

        expect(compactedLines(posted)[0].text)
            .toBe("Conversation compacted - the conversation so far is now a summary. The context meter updates with your next message.\n");
        expect(compactedLines(posted)[0].meta?.newReading).toBeUndefined();
    });

    it("keeps the line that holds the summary when a bare one follows it", async () => {

        const held = compactingSession("s1", [
            { name: "summary", raw: {}, kind: "notice", text: "Kiro compacted the conversation into a summary.", compaction: { summary: "Short." } },
            { name: "compaction_update", raw: {}, kind: "notice", text: "Conversation compacted.", compaction: {} }
        ], { ok: true });

        const { chat, posted } = await heldChat(held.session);

        chat.receive({ type: "compact" });
        await until(() => compactedLines(posted).length === 1);

        const line = compactedLines(posted)[0];

        expect(line.text).toContain("Kiro compacted the conversation into a summary.");
        expect(fs.readFileSync(line.meta!.detail!, "utf8")).toBe("Short.");
    });

    it("offers the summary when room could not be made for free, and asks for it when chosen", async () => {

        const held = compactingSession("s1", [], { ok: false, reason: "Too little.", offerSummary: true });
        const { chat, posted } = await heldChat(held.session);

        chat.receive({ type: "compact" });
        await until(() => compactedLines(posted).length === 1);

        expect(compactedLines(posted)[0].text).toBe("Not compacted. Too little.\n");
        expect(compactedLines(posted)[0].meta?.offerSummary).toBe(true);

        chat.receive({ type: "compact", summarise: true });
        await until(() => compactedLines(posted).length === 2);

        expect(held.asked).toEqual([false, true]);
    });

    it("says why when it did not compact", async () => {

        const held = compactingSession("s1", [], { ok: false, reason: "Kiro is busy." });
        const { chat, posted } = await heldChat(held.session);

        chat.receive({ type: "compact" });
        await until(() => compactedLines(posted).length === 1);

        const line = compactedLines(posted);

        expect(line[0].text).toBe("Not compacted. Kiro is busy.\n");
        expect(line[0].meta?.ok).toBe(false);
    });

    it("tells the page while it runs, and refuses a message meanwhile", async () => {

        let open: () => void = () => undefined;
        const gate = new Promise<void>(resolve => { open = resolve; });

        const held = compactingSession("s1", [], { ok: true }, gate);
        const { chat, posted, notes } = await heldChat(held.session);

        chat.receive({ type: "compact" });

        await until(() => posted.some(one => one.type === "compacting" && one.on));

        chat.receive({ type: "send", text: "two" });

        await until(() => posted.some(one => one.type === "unsent" && one.text === "two"));
        expect(notes).toContain("Compacting the conversation - send your message once it is done.");

        open();
        await until(() => compactedLines(posted).length === 1);

        expect(posted.filter(one => one.type === "compacting").map(one => (one as { on: boolean }).on)).toEqual([true, false]);
    });
});

describe("a folder change", () => {

    it("lets the held session go and says the next message reopens the conversation", async () => {

        const { host, sessions } = fakeHost();
        const { chat, send, posted, logs } = chatOn(host);

        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);

        const live = liveSession("s1");

        sessions.hold("chat", live.session);
        first.finish();
        await until(() => posted.filter(one => one.type === "busy" && !one.running).length === 1);

        expect(await chat.foldersChanged()).toBe(true);

        expect(live.disposed()).toBe(true);
        expect(logs()).toContain("Folders changed - the next message reopens the conversation with them.\n");

        // The next message carries the conversation on, reopened.
        const second = nextTurn("s1");

        send("two");
        await until(() => second.call() !== undefined);

        expect(second.call()!.continueSession).toBe("s1");

        second.finish();
    });

    it("is refused while a turn runs", async () => {

        const { host, notes } = fakeHost();
        const { chat, send } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        expect(await chat.foldersChanged()).toBe(false);
        expect(notes).toContain("Still working - stop the agent first, then change the folders.");

        turn.finish();
    });
});

describe("a settings change", () => {

    // The settings page: the chat on screen shows a flag or a
    // runtime list change without being opened again.
    it("sends the flags and the runtime pickers again", async () => {

        const { host } = fakeHost();
        const { chat, posted } = chatOn(host);

        const before = posted.length;

        await chat.settingsChanged();

        const sent = posted.slice(before).map(one => one.type);

        expect(sent).toContain("features");
        expect(sent).toContain("aiChoice");
    });

    // An evaluation's variant: its setup is given when it is made, never picked in its column.
    it("keeps a variant's setup: a pick that still arrives changes nothing", async () => {

        const { host, values } = fakeHost();

        host.unattended = () => true;
        values.set(PICK_PREFIX + "chat-1", { provider: "claude" });

        const { chat, posted } = chatOn(host);
        const before = posted.length;

        chat.receive({ type: "setAiChoice", pick: { provider: "ghcp" } });

        await until(() => posted.slice(before).some(one => one.type === "aiChoice"));

        expect(values.get(PICK_PREFIX + "chat-1")).toEqual({ provider: "claude" });
        expect(posted.slice(before).find(one => one.type === "aiChoice")).toMatchObject({ locked: true });
    });
});

describe("export", () => {

    it("is the Handover file's text once someone wrote in the chat, and nothing before", async () => {

        const { host } = fakeHost();
        const { chat, send } = chatOn(host);

        expect(chat.exportText()).toBeUndefined();

        const turn = nextTurn("s1");

        send("explain the parser");
        await until(() => turn.call() !== undefined);

        // What a real turn writes: the message, then the answer.
        turn.hooks()!.onOutput!("explain the parser\n", "stdout", { kind: "prompt" });
        turn.hooks()!.onOutput!("It splits on spaces.\n", "stdout", { kind: "message" });

        turn.finish();
        await settle();

        const exported = chat.exportText();

        expect(exported?.title).toBe("explain the parser");
        expect(exported?.text).toContain("# Handover: explain the parser");
        expect(exported?.text).toContain("### Person\nexplain the parser");
        expect(exported?.text).toContain("### Agent\nIt splits on spaces.");
    });
});

describe("the changed-files bar across several repositories", () => {

    /** A git repository with one committed file, in its own folder under the test's workspace. */
    function repoIn(name: string): string {

        const root = path.join(fs.realpathSync(workspace), name);

        fs.mkdirSync(root);

        const run = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

        run("init", "-q");
        run("config", "user.email", "test@example.com");
        run("config", "user.name", "Test");
        run("config", "core.autocrlf", "false");

        fs.writeFileSync(path.join(root, "kept.txt"), "kept\n");

        run("add", "-A");
        run("commit", "-q", "-m", "start");

        return root;
    }

    it("says the turn is over before its changed files are listed", async () => {

        const api = repoIn("api");

        const { host } = fakeHost();

        host.workspace = () => api;
        host.changeFolders = () => [api];

        const { send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("change it");
        await until(() => turn.call() !== undefined);

        // Only a turn that ran a tool has its files listed.
        turn.hooks()!.onOutput!("write a.ts\n", "stdout", { kind: "tool.start", tool: "write" });
        fs.writeFileSync(path.join(api, "a.ts"), "a\n");

        turn.finish(false);

        const changedAt = () => posted.findIndex(one => one.type === "log" && one.meta?.kind === "files.changed");

        await until(() => changedAt() >= 0);

        // Listing the files can take minutes on a large repository: the
        // chat must not say "Working" all that time.
        expect(posted.findIndex(one => one.type === "busy" && !one.running)).toBeLessThan(changedAt());
    });

    it("lists no files for a turn that ran no tool", async () => {

        const api = repoIn("api");

        const { host } = fakeHost();

        host.workspace = () => api;
        host.changeFolders = () => [api];

        const { chat, send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("just answer");
        await until(() => turn.call() !== undefined);

        // Not the agent's - it only wrote an answer.
        fs.writeFileSync(path.join(api, "mine.ts"), "mine\n");

        turn.finish();

        await until(() => posted.some(one => one.type === "busy" && !one.running));
        await chat.settled();

        expect(posted.some(one => one.type === "log" && one.meta?.kind === "files.changed")).toBe(false);
    });

    it("lists one turn's files from every watched repository on one line, and undoes in the one named", async () => {

        const api = repoIn("api");
        const web = repoIn("web");

        const { host } = fakeHost();

        host.workspace = () => api;
        host.changeFolders = () => [api, web];

        const trashed: string[] = [];

        host.trash = async file => { trashed.push(file); fs.rmSync(file); };

        const { chat, send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("change both");
        await until(() => turn.call() !== undefined);

        // What the agent did in this turn - with a tool, as it always does.
        turn.hooks()!.onOutput!("write\n", "stdout", { kind: "tool.start", tool: "write" });
        fs.writeFileSync(path.join(api, "a.ts"), "a\n");
        fs.writeFileSync(path.join(web, "w.ts"), "w\n");

        turn.finish();

        const changedLine = () => posted.find((one): one is Extract<ToChatView, { type: "log" }> =>
            one.type === "log" && one.meta?.kind === "files.changed");

        await until(() => changedLine() !== undefined);

        const line = changedLine()!;

        expect(line.text).toBe("Changed 2 files: api/a.ts, web/w.ts\n");
        expect(path.basename(line.meta!.changed!.root)).toBe("api");
        // With the lines the file gained and lost, for the Changes tab.
        expect(line.meta!.changed!.files).toEqual([{ path: "a.ts", status: "added", added: 1, removed: 0 }]);
        expect(line.meta!.changedMore).toHaveLength(1);
        expect(path.basename(line.meta!.changedMore![0].root)).toBe("web");

        await until(() => posted.some(one => one.type === "busy" && !one.running));

        chat.receive({ type: "undoFiles", changed: line.meta!.changedMore![0], paths: ["w.ts"] });

        await until(() => trashed.length === 1);

        expect(trashed[0]).toBe(path.join(web, "w.ts"));
        expect(fs.existsSync(path.join(api, "a.ts"))).toBe(true);
    });

    it("refuses an undo in a repository the chat does not watch", async () => {

        const api = repoIn("api");
        const other = repoIn("other");

        const { host } = fakeHost();

        host.workspace = () => api;
        host.changeFolders = () => [api];

        fs.writeFileSync(path.join(other, "x.ts"), "x\n");

        const trashed: string[] = [];

        host.trash = async file => { trashed.push(file); };

        const { chat } = chatOn(host);

        chat.receive({
            type: "undoFiles",
            changed: { root: other, before: "t0", after: "t1", files: [{ path: "x.ts", status: "added" }] },
            paths: ["x.ts"]
        });

        // Long enough for the git calls behind the check to finish.
        await new Promise(resolve => setTimeout(resolve, 1500));

        expect(trashed).toEqual([]);
        expect(fs.existsSync(path.join(other, "x.ts"))).toBe(true);
    });

    it("hands Review all every file inside a watched repository", async () => {

        const api = repoIn("api");
        const other = repoIn("other");

        const { host } = fakeHost();

        host.workspace = () => api;
        host.changeFolders = () => [api];

        const shown: { root: string; file: string; absolute: string }[][] = [];

        host.showReview = async files => { shown.push(files.map(one => ({ root: one.changed.root, file: one.file, absolute: one.absolute }))); };

        const { chat } = chatOn(host);

        chat.receive({
            type: "reviewFiles",
            changes: [
                { root: api, before: "t0", after: "t1", files: [{ path: "a.ts", status: "added" }, { path: "../escape.ts", status: "modified" }] },
                { root: other, before: "t0", after: "t1", files: [{ path: "x.ts", status: "added" }] }
            ]
        });

        await until(() => shown.length === 1);

        // The path out of the repository and the repository not watched are left out.
        expect(shown[0]).toEqual([{ root: api, file: "a.ts", absolute: path.join(api, "a.ts") }]);
    });

    it("hands one turn's diff only a file inside a watched repository", async () => {

        const api = repoIn("api");
        const other = repoIn("other");

        const { host, notes } = fakeHost();

        host.workspace = () => api;
        host.changeFolders = () => [api];

        const shown: { root: string; before: string; after: string; file: string }[] = [];

        host.showTurnDiff = async (changed, file) => { shown.push({ root: changed.root, before: changed.before, after: changed.after, file }); };

        const { chat } = chatOn(host);

        chat.receive({ type: "diffTurn", changed: { root: other, before: "t0", after: "t1" }, path: "x.ts" });
        chat.receive({ type: "diffTurn", changed: { root: api, before: "t0", after: "t1" }, path: "../escape.ts" });
        chat.receive({ type: "diffTurn", changed: { root: api, before: "t0", after: "t1" }, path: "a.ts" });

        await until(() => shown.length === 1);

        // Long enough for the refused ones too, had they gone through.
        await new Promise(resolve => setTimeout(resolve, 300));

        expect(shown).toEqual([{ root: api, before: "t0", after: "t1", file: "a.ts" }]);

        // The refused ones say why.
        expect(notes).toContain(`Cannot show the change to x.ts: its repository, ${other}, is not in this session any more.`);
    });

    it("undoes one block of a file's AI diff, refuses it once the file changed, and shows the diff again either way", async () => {

        const api = repoIn("api");
        const file = path.join(api, "f.txt");

        const { host, notes } = fakeHost();

        host.workspace = () => api;
        host.changeFolders = () => [api];

        const shown: string[] = [];

        host.showDiff = async (_changed, one) => { shown.push(one); };

        const { chat } = chatOn(host);

        // Before the turn, and what the agent did: two blocks changed.
        const old = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
        const now = "1\nTWO\n3\n4\n5\n6\n7\nEIGHT\n9\n";

        fs.writeFileSync(file, old);
        const before = await snapshot(api);
        fs.writeFileSync(file, now);
        const changed = { root: api, before, after: await snapshot(api) };

        const undoPart = (stamp: string, picked = { removed: [8], added: [8] }) =>
            chat.receive({ type: "undoPart", changed, path: "f.txt", picked, stamp });

        // Not what the page should send: nothing happens.
        undoPart(diffStamp(old, now), { removed: [], added: [] });

        undoPart(diffStamp(old, now));

        await until(() => shown.length === 1);

        expect(fs.readFileSync(file, "utf8")).toBe("1\nTWO\n3\n4\n5\n6\n7\n8\n9\n");
        expect(shown).toEqual(["f.txt"]);

        // The same stamp again: the file is no longer what that diff showed.
        undoPart(diffStamp(old, now), { removed: [2], added: [2] });

        await until(() => shown.length === 2);

        expect(notes).toContain("The file changed after the diff was drawn. Look at it again.");
        expect(fs.readFileSync(file, "utf8")).toBe("1\nTWO\n3\n4\n5\n6\n7\n8\n9\n");
    });
});

describe("notices for the host", () => {

    function noticed() {

        const { host } = fakeHost();
        const notices: ChatNotice[] = [];

        host.notify = (_chat, notice) => { notices.push(notice); };

        return { host, notices };
    }

    it("tells the host when a turn ends, done or failed", async () => {

        const { host, notices } = noticed();
        const { send, posted } = chatOn(host);

        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);

        first.finish();
        await until(() => notices.length === 1);

        expect(notices[0]).toEqual({ kind: "ended", outcome: "done" });

        const second = nextTurn("s1");

        send("two");
        await until(() => second.call() !== undefined);

        second.finish(false);
        await until(() => notices.length === 2);

        expect(notices[1]).toEqual({ kind: "ended", outcome: "failed" });
        expect(posted.filter(one => one.type === "busy" && !one.running)).toHaveLength(2);
    });

    it("tells the host nothing for a turn the person stopped", async () => {

        const { host, notices } = noticed();
        const { chat, send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        chat.receive({ type: "cancel" });
        await settle();

        turn.finish(false);
        await until(() => posted.some(one => one.type === "busy" && !one.running));
        await settle();

        expect(notices).toEqual([]);
    });

    // An evaluation's variant: the report reads from its chat file how a turn ended.
    it("writes down a variant's turn that was stopped or failed, and only a stopped one for a normal chat", async () => {

        const kinds = (posted: ToChatView[]) =>
            posted.flatMap(one => one.type === "log" && one.meta?.kind?.startsWith("turn.") ? [one.meta.kind] : []);

        const { host } = noticed();

        host.unattended = () => true;

        const variant = chatOn(host);

        // Stopped.
        const stopped = nextTurn("s1");

        variant.send("one");
        await until(() => stopped.call() !== undefined);

        variant.chat.receive({ type: "cancel" });
        await settle();

        // Written when Stop was asked, before the turn ended.
        expect(kinds(variant.posted)).toEqual([TURN_STOPPED]);

        stopped.finish(false);
        await until(() => variant.posted.some(one => one.type === "busy" && !one.running));

        // Failed.
        const failed = nextTurn("s1");

        variant.send("two");
        await until(() => failed.call() !== undefined);

        failed.finish(false);
        await until(() => kinds(variant.posted).length === 2);

        // Done: nothing written.
        const done = nextTurn("s1");

        variant.send("three");
        await until(() => done.call() !== undefined);

        done.finish();
        await until(() => variant.posted.filter(one => one.type === "busy" && !one.running).length === 3);
        await settle();

        expect(kinds(variant.posted)).toEqual([TURN_STOPPED, TURN_FAILED]);

        // A normal chat: a stopped turn is written down too - the status
        // line reads it to say "Stopped". A failed one is not.
        const normal = chatOn(noticed().host, "chat-2");
        const turn = nextTurn("s2");

        normal.send("one");
        await until(() => turn.call() !== undefined);

        normal.chat.receive({ type: "cancel" });

        // Stop pressed twice is still one line.
        normal.chat.receive({ type: "cancel" });
        await settle();

        turn.finish(false);
        await until(() => normal.posted.some(one => one.type === "busy" && !one.running));

        const broken = nextTurn("s2");

        normal.send("two");
        await until(() => broken.call() !== undefined);

        broken.finish(false);
        await until(() => normal.posted.filter(one => one.type === "busy" && !one.running).length === 2);
        await settle();

        expect(kinds(normal.posted)).toEqual([TURN_STOPPED]);
    });

    /*
     * `eesha stop` closes every chat and exits right after. The turn's own
     * end may never be written, so the stop line is written when the stop
     * is asked - before the turn has ended. Without it the chat read as
     * "Finished" after the server came back.
     */
    it("writes the stop line to the chat's file the moment the server closes the chat", async () => {

        const { host } = noticed();
        const { chat, send } = chatOn(host);
        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        const closing = chat.close();

        // The turn has not ended yet, and the line is already in the file.
        expect(turn.killed).toHaveBeenCalled();
        expect(parseEvents(fs.readFileSync(chatEventsPath(workspace, "chat-1"), "utf8")))
            .toContainEqual(expect.objectContaining({ kind: TURN_STOPPED }));

        turn.finish(false);
        await closing;
        await settle();
    });

    it("tells the host each question the agent asks, with its text", async () => {

        const { host, notices } = noticed();
        const { send } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        turn.hooks()!.onOutput!("Which store?\n", "stdout", { kind: "ask", askId: "q1", prompt: "Which store?" });

        expect(notices).toEqual([{ kind: "asked", text: "Which store?" }]);

        turn.finish();
        await until(() => notices.length === 2);
    });

    // The chat list marks a chat whose agent is stopped on a question.
    it("knows the questions still open until an answer line closes them, and none once the turn ends", async () => {

        const { host } = fakeHost();
        const { chat, send } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        expect(chat.waiting).toBeUndefined();

        // Two open at once: the newest is the one shown.
        turn.hooks()!.onOutput!("Which store?\n", "stdout", { kind: "ask", askId: "q1", prompt: "Which store?" });
        turn.hooks()!.onOutput!("Which file?\n", "stdout", { kind: "ask", askId: "q2", prompt: "Which file?" });

        expect(chat.waiting).toBe("Which file?");

        turn.hooks()!.onOutput!("b.ts\n", "stdout", { kind: "answer", askId: "q2" });

        expect(chat.waiting).toBe("Which store?");

        // q1 is never answered: the turn's end closes it.
        turn.finish();
        await until(() => !chat.working);

        expect(chat.waiting).toBeUndefined();

        // Drawn again from the file: its old question stays closed.
        chat.receive({ type: "ready" });
        await settle();

        expect(chat.waiting).toBeUndefined();
    });

    it("tells the host nothing for a chat drawn again from its file", async () => {

        const { host, notices } = noticed();
        const { chat, send } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        turn.hooks()!.onOutput!("Which store?\n", "stdout", { kind: "ask", askId: "q1", prompt: "Which store?" });
        turn.finish();
        await until(() => notices.length === 2);

        // A page reload: the thread is drawn again, the question with it.
        await chat.receive({ type: "ready" });

        expect(notices).toHaveLength(2);
    });
});

describe("the agent's plan", () => {

    it("is saved with the chat, so a reopened chat draws its last plan again", async () => {

        const { host } = fakeHost();
        const { chat, send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("fix it");
        await until(() => turn.call() !== undefined);

        const plan = [{ text: "Read the code", status: "completed" as const }, { text: "Fix it", status: "in_progress" as const }];

        turn.hooks()!.onOutput!("Plan: 1 of 2 done.\n", "system", { kind: "notice", plan });
        turn.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));

        const planned = () => posted.filter(one => one.type === "log" && one.meta?.plan);

        expect(planned()).toHaveLength(1);

        // A page reload: the thread is drawn again from the chat's file.
        await chat.receive({ type: "ready" });

        await until(() => planned().length === 2);

        expect((planned()[1] as Extract<ToChatView, { type: "log" }>).meta?.plan).toEqual(plan);
    });
});

describe("the saved lines of a reopened chat", () => {

    it("come between a start and an end mark, so the page draws them in one go", async () => {

        const { host } = fakeHost();
        const { chat, send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("fix it");
        await until(() => turn.call() !== undefined);

        turn.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));

        posted.length = 0;

        await chat.receive({ type: "ready" });

        const on = posted.findIndex(one => one.type === "replay" && one.on);
        const off = posted.findIndex(one => one.type === "replay" && !one.on);
        const between = posted.slice(on + 1, off);

        expect(on).toBeGreaterThanOrEqual(0);
        expect(between.length).toBeGreaterThan(0);
        expect(between.every(one => one.type === "log")).toBe(true);
        expect(between).toContainEqual(expect.objectContaining({ type: "log", meta: expect.objectContaining({ kind: "prompt" }) }));
    });
});

describe("a file row of the context window", () => {

    it("opens a file the newest window lists, and no other path", async () => {

        const { host, notes } = fakeHost();

        const opened: [string, boolean | undefined][] = [];

        host.openFile = (file, listed) => { opened.push([file, listed]); };

        const { chat, send, posted } = chatOn(host);

        const turn = nextTurn("s1");

        send("hello");
        await until(() => turn.call() !== undefined);

        // Kiro's spelling of a path, and a file it found but did not load.
        const context = {
            used: 10, size: 100, percentOnly: true,
            parts: [{
                name: "Context files", tokens: 500, items: [
                    { name: "/c%3A/users/me/.kiro/steering/tech.md", tokens: 500 },
                    { name: "AGENTS.md", tokens: 0, note: "not loaded" },
                    { name: "knowledge", tokens: 5 }
                ]
            }]
        };

        turn.hooks()!.onOutput!("Context 10% used\n", "system", { kind: "notice", context });
        turn.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));

        await chat.receive({ type: "openContextFile", path: "c:/users/me/.kiro/steering/tech.md" });
        await chat.receive({ type: "openContextFile", path: "AGENTS.md" });

        expect(opened).toEqual([["c:/users/me/.kiro/steering/tech.md", true], ["AGENTS.md", true]]);

        // Not a file row, and a path the window never listed.
        await chat.receive({ type: "openContextFile", path: "knowledge" });
        await chat.receive({ type: "openContextFile", path: "c:/users/me/.ssh/id_rsa" });

        expect(opened).toHaveLength(2);
        expect(notes.filter(note => note === "That file is not in the context window any more.")).toHaveLength(2);
    });
});

describe("the compose box's slash commands", () => {

    it("sends the runtime's kept list when the chat opens, and again after each turn, read from its file", async () => {

        const { host } = fakeHost();
        const { chat, send, posted } = chatOn(host);

        const lists = () => posted.filter((one): one is Extract<ToChatView, { type: "commands" }> => one.type === "commands");

        await chat.receive({ type: "ready" });
        await until(() => lists().length === 1);

        // No session has sent a list yet: nothing to offer.
        expect(lists()[0].commands).toEqual([]);

        const choice = posted.find((one): one is Extract<ToChatView, { type: "aiChoice" }> => one.type === "aiChoice");

        // What a session start does - see commandListFile.ts. The test's
        // home is a throwaway folder.
        await keepCommandList(choice!.current.provider, [{ name: "compact", description: "Shrink the chat" }]);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        turn.finish();
        await until(() => lists().length === 2);

        expect(lists()[1].commands).toEqual([{ name: "compact", description: "Shrink the chat" }]);
    });
});

describe("deleting a chat", () => {

    it("deletes the chat's file, then tells the host, so the server drops what it kept for it", async () => {

        const { host } = fakeHost();
        const deleted: string[] = [];

        host.deleted = chatId => { deleted.push(chatId); };

        const file = chatEventsPath(workspace, "chat-old");

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "");

        const { chat } = chatOn(host);

        await chat.receive({ type: "deleteChat", chatId: "chat-old" });

        expect(fs.existsSync(file)).toBe(false);
        expect(deleted).toEqual(["chat-old"]);
    });

    it("drops every setting kept for the chat, and no other chat's", async () => {

        const { host, values } = fakeHost();

        const file = chatEventsPath(workspace, "chat-old");

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "");

        for (const prefix of ["chat.pick:", "chat.toolset:", "chat.applied:", "chat.carry:"]) {

            values.set(prefix + "chat-old", "x");
            values.set(prefix + "chat-kept", "x");
        }

        const { chat } = chatOn(host);

        await chat.receive({ type: "deleteChat", chatId: "chat-old" });

        await vi.waitFor(() =>
            expect([...values].filter(([key, value]) => key.endsWith("chat-old") && value !== undefined)).toEqual([]));
        expect([...values].filter(([key]) => key.endsWith("chat-kept"))).toHaveLength(4);
    });

    it("tells the host nothing when the person backs out", async () => {

        const { host } = fakeHost();
        const deleted: string[] = [];

        host.confirm = async () => false;
        host.deleted = chatId => { deleted.push(chatId); };

        const { chat } = chatOn(host);

        await chat.receive({ type: "deleteChat", chatId: "chat-old" });

        expect(deleted).toEqual([]);
    });

    /** A chat file with nothing in it, for the chat on screen. */
    function emptyFile(chatId: string): string {

        const file = chatEventsPath(workspace, chatId);

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "");

        return file;
    }

    it("on screen: asks the host to send the tab to the workspace page once the file is gone, and moves on to a new chat", async () => {

        const { host } = fakeHost();
        const file = emptyFile("chat-old");
        const goneWhenLeft: boolean[] = [];

        host.leaveDeleted = () => { goneWhenLeft.push(!fs.existsSync(file)); };

        const { chat, posted } = chatOn(host, "chat-old");

        chat.receive({ type: "deleteChat", chatId: "chat-old" });

        // The list is sent last.
        await until(() => posted.some(one => one.type === "history"));

        expect(goneWhenLeft).toEqual([true]);
        expect(chat.chatId).not.toBe("chat-old");

        // Nothing was written into the deleted file afterwards.
        expect(fs.existsSync(file)).toBe(false);
    });

    it("on screen, with a host that cannot send the tab anywhere: a new chat takes its place on screen", async () => {

        const { host } = fakeHost();

        emptyFile("chat-old");

        const { chat, posted } = chatOn(host, "chat-old");

        chat.receive({ type: "deleteChat", chatId: "chat-old" });

        await until(() => posted.some(one => one.type === "history"));

        expect(posted).toContainEqual({ type: "chat", chatId: chat.chatId });
        expect(chat.chatId).not.toBe("chat-old");
    });

    it("on screen, when the file cannot be deleted: the tab stays, and a new chat says why", async () => {

        const { host } = fakeHost();
        let left = false;

        host.leaveDeleted = () => { left = true; };

        // A folder where the file should be: it cannot be removed as a file.
        fs.mkdirSync(chatEventsPath(workspace, "chat-old"), { recursive: true });

        const { chat, posted, logs } = chatOn(host, "chat-old");

        chat.receive({ type: "deleteChat", chatId: "chat-old" });

        await until(() => logs().some(line => line.includes("Could not delete the session")));

        expect(left).toBe(false);
        expect(posted).toContainEqual({ type: "chat", chatId: chat.chatId });
        expect(logs().at(-1)).toContain("Could not delete the session");
    });
});

describe("deleting several chats at once", () => {

    /** Chat files with one message each - the history list leaves out a chat with nothing said. */
    function chatFiles(...chatIds: string[]): string[] {

        return chatIds.map(chatId => {

            const file = chatEventsPath(workspace, chatId);

            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, [
                { kind: "open", at: 1000, runId: `chat:${chatId}` },
                { kind: "prompt", at: 1000, ownerId: "chat", text: `hello from ${chatId}` }
            ].map(event => JSON.stringify(event)).join("\n") + "\n");

            return file;
        });
    }

    it("asks once with the host's question, then deletes them all and tells the host of each", async () => {

        const { host } = fakeHost();
        const deleted: string[] = [];
        const asked: string[] = [];

        host.confirm = async text => { asked.push(text); return true; };
        host.deleted = chatId => { deleted.push(chatId); };

        const files = chatFiles("chat-a", "chat-b");

        const { chat } = chatOn(host);

        // A chat that is gone already is left out.
        await chat.deleteChats(["chat-a", "chat-b", "chat-gone"], "Delete all 2 chats in 'api'?");

        expect(asked).toEqual(["Delete all 2 chats in 'api'?"]);
        expect(files.map(file => fs.existsSync(file))).toEqual([false, false]);
        expect(deleted).toEqual(["chat-a", "chat-b"]);
    });

    it("deletes nothing, and asks nothing, when one of them is open somewhere else", async () => {

        const { host, notes } = fakeHost();
        const deleted: string[] = [];
        let asked = false;

        host.confirm = async () => { asked = true; return true; };
        host.deleted = chatId => { deleted.push(chatId); };

        const files = chatFiles("chat-a", "chat-held");

        const { chat } = chatOn(host);

        host.holder = chatId => chatId === "chat-held" ? chat : undefined;

        await chat.deleteChats(["chat-a", "chat-held"], "Delete all 2 chats in 'api'?");

        expect(asked).toBe(false);
        expect(deleted).toEqual([]);
        expect(files.map(file => fs.existsSync(file))).toEqual([true, true]);
        expect(notes.at(-1)).toContain("Nothing was deleted");
    });

    it("deletes nothing when the person backs out", async () => {

        const { host } = fakeHost();
        const deleted: string[] = [];

        host.confirm = async () => false;
        host.deleted = chatId => { deleted.push(chatId); };

        const files = chatFiles("chat-a", "chat-b");

        const { chat } = chatOn(host);

        await chat.deleteChats(["chat-a", "chat-b"], "Delete all 2 chats in 'api'?");

        expect(deleted).toEqual([]);
        expect(files.map(file => fs.existsSync(file))).toEqual([true, true]);
    });

    it("with the chat on screen among them: asks the host to send the tab to the workspace page once all are gone", async () => {

        const { host } = fakeHost();
        const files = chatFiles("chat-a", "chat-b");
        const goneWhenLeft: boolean[][] = [];

        host.leaveDeleted = () => { goneWhenLeft.push(files.map(file => !fs.existsSync(file))); };

        const { chat } = chatOn(host, "chat-a");

        await chat.deleteChats(["chat-a", "chat-b"], "Delete all 2 chats in 'api'?");

        expect(goneWhenLeft).toEqual([[true, true]]);
        expect(chat.chatId).not.toBe("chat-a");
        expect(fs.existsSync(files[0])).toBe(false);
    });
});

describe("going back to an earlier message", () => {

    /** A git repository with one committed file, as the working folder. */
    function repo(): string {

        const root = path.join(fs.realpathSync(workspace), "work");

        fs.mkdirSync(root);

        const run = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

        run("init", "-q");
        run("config", "user.email", "test@example.com");
        run("config", "user.name", "Test");
        run("config", "core.autocrlf", "false");

        fs.writeFileSync(path.join(root, "kept.txt"), "kept\n");

        run("add", "-A");
        run("commit", "-q", "-m", "start");

        return root;
    }

    /**
     * One whole turn: the message's line as `ai@1` writes it, an answer,
     * whatever `during` does to the files, then the end.
     */
    async function turn(
        on: ReturnType<typeof chatOn>,
        sessionId: string,
        text: string,
        options: { files?: SentFile[]; attachments?: { path: string; name?: string }[]; during?: () => void } = {}
    ) {

        const ended = () => on.posted.filter(one => one.type === "busy" && !one.running).length;
        const before = ended();

        const next = nextTurn(sessionId);

        on.send(text, options.files ? { files: options.files } : {});
        await until(() => next.call() !== undefined);

        next.hooks()!.onOutput!(`${text}\n`, "stdout", { kind: "prompt", ...(options.attachments ? { attachments: options.attachments } : {}) });
        next.hooks()!.onOutput!(`About ${text}.\n`, "stdout", { kind: "message" });

        // The agent changes files with a tool; only then are they listed.
        if (options.during)
            next.hooks()!.onOutput!("write\n", "stdout", { kind: "tool.start", tool: "write" });

        options.during?.();

        next.finish();

        await until(() => ended() === before + 1);

        // "Working" goes off before the turn's files are listed.
        await on.chat.settled();

        return next;
    }

    const fileOf = (chatId: string) => parseEvents(fs.readFileSync(chatEventsPath(workspace, chatId), "utf8"));

    const promptsIn = (chatId: string) => fileOf(chatId).filter(event => event.kind === "prompt").map(event => event.text);

    it("on Claude: keeps a copy, cuts the thread and the conversation, puts the files back and refills the box", async () => {

        const root = repo();
        const { host, values } = fakeHost();

        host.workspace = () => root;

        const trashed: string[] = [];

        host.trash = async file => { trashed.push(file); fs.rmSync(file); };

        const copies: [string, string][] = [];

        host.copied = (from, to) => { copies.push([from, to]); };

        values.set(PICK_PREFIX + "chat-1", { provider: "claude" });

        const on = chatOn(host);
        const spec = path.join(root, "kept.txt");

        await turn(on, "s1", "first", { during: () => fs.writeFileSync(path.join(root, "a.txt"), "a\n") });

        await turn(on, "s1", "second", {
            attachments: [{ path: spec, name: "kept.txt" }],
            during: () => {

                fs.writeFileSync(path.join(root, "kept.txt"), "changed\n");
                fs.writeFileSync(path.join(root, "b.txt"), "b\n");
            }
        });

        await turn(on, "s1", "third");

        cutPointMock.mockResolvedValue({ kind: "at", upTo: "u-answer-1" });
        forkMock.mockResolvedValue({ sessionId: "s1-cut" });

        // What it would do, first.
        on.chat.receive({ type: "goBackCheck", prompt: { index: 1, text: "second" } });

        await until(() => on.posted.some(one => one.type === "goBackInfo"));

        const info = on.posted.find((one): one is Extract<ToChatView, { type: "goBackInfo" }> => one.type === "goBackInfo")!;

        expect(info.files).toEqual(["b.txt", "kept.txt"]);
        expect(info.about).toMatch(/^Claude's conversation is cut at the same point/);
        expect(cutPointMock).toHaveBeenCalledWith("s1", root, ["second\n", "third\n"]);

        // Nothing changed yet.
        expect(promptsIn("chat-1")).toEqual(["first\n", "second\n", "third\n"]);
        expect(forkMock).not.toHaveBeenCalled();

        on.chat.receive({ type: "goBack", prompt: { index: 1, text: "second" }, restoreFiles: true });

        await until(() => on.posted.some(one => one.type === "refill"));

        const refill = on.posted.find((one): one is Extract<ToChatView, { type: "refill" }> => one.type === "refill")!;

        expect(refill.text).toBe("second");
        expect(refill.files).toEqual([{ path: spec, name: "kept.txt" }]);

        // The conversation was cut where the thread was.
        expect(forkMock).toHaveBeenCalledWith("s1", root, "u-answer-1", "first");
        expect(promptsIn("chat-1")).toEqual(["first\n"]);
        // On the runtime and model the conversation was on.
        expect(lastSession(fileOf("chat-1"), "chat")).toEqual({
            sessionId: "s1-cut", provider: "claude", model: lastSession(fileOf(copies[0][1]), "chat")!.model
        });

        // The copy keeps everything, under its own name.
        expect(copies).toHaveLength(1);
        expect(copies[0][0]).toBe("chat-1");

        const copyId = copies[0][1];

        expect(promptsIn(copyId)).toEqual(["first\n", "second\n", "third\n"]);
        expect((values.get(TITLES_KEY) as Record<string, string>)[copyId]).toBe("first (before going back)");
        expect(values.get(PICK_PREFIX + copyId)).toEqual({ provider: "claude" });
        expect(listChats(workspace).map(chat => chat.id).sort()).toEqual(["chat-1", copyId].sort());

        // The files as they were when "second" was sent.
        expect(fs.readFileSync(path.join(root, "kept.txt"), "utf8")).toBe("kept\n");
        expect(trashed).toEqual([path.join(root, "b.txt")]);
        expect(fs.existsSync(path.join(root, "a.txt"))).toBe(true);

        expect(on.logs().some(text => text.startsWith("Went back to before your message.")
            && text.includes("Claude's conversation was cut at the same point.")
            && text.includes("Put back 2 files: b.txt, kept.txt."))).toBe(true);

        // The next message carries the cut conversation on.
        const next = nextTurn("s1-cut");

        on.send("second, again");
        await until(() => next.call() !== undefined);

        expect(next.call()!.continueSession).toBe("s1-cut");
        expect(next.call()!.prompt).toBe("second, again");

        const ended = on.posted.filter(one => one.type === "busy" && !one.running).length;

        next.finish();

        // Its git snapshot runs in the folder until then - after
        // "Working" goes off.
        await until(() => on.posted.filter(one => one.type === "busy" && !one.running).length === ended + 1);
        await on.chat.settled();
    });

    it("anywhere else: starts the next message fresh, with what was said before as a file", async () => {

        const { host, values } = fakeHost();

        values.set(PICK_PREFIX + "chat-1", { provider: "ghcp" });

        const on = chatOn(host);

        await turn(on, "g1", "one");
        await turn(on, "g1", "two");

        on.chat.receive({ type: "goBack", prompt: { index: 1, text: "two" }, restoreFiles: false });

        await until(() => on.posted.some(one => one.type === "refill"));

        expect(cutPointMock).not.toHaveBeenCalled();
        expect(promptsIn("chat-1")).toEqual(["one\n"]);
        expect(lastSession(fileOf("chat-1"), "chat")).toBeUndefined();

        const carry = values.get(CARRY_PREFIX + "chat-1") as { path: string; lines: number };

        expect(carry.path).toBe(path.join(workspace, ".scratch", "handovers", path.basename(carry.path)));
        expect(fs.readFileSync(carry.path, "utf8")).toContain("one");

        expect(on.logs().some(text =>
            text.includes("The next message starts a new conversation, and what was said before goes with it as a file."))).toBe(true);

        const next = nextTurn("g2");

        on.send("two, better");
        await until(() => next.call() !== undefined);

        // Sent with the note in front; shown as typed.
        expect(next.call()!.continueSession).toBeUndefined();
        expect(next.call()!.prompt).toMatch(/^## Earlier in this chat\n/);
        expect(next.call()!.prompt).toContain(`\`.scratch/handovers/${path.basename(carry.path)}\``);
        expect(next.call()!.prompt.endsWith("## My message\n\ntwo, better")).toBe(true);
        expect(next.call()!.shown).toBe("two, better");

        next.finish();

        // The new conversation has it now.
        await until(() => values.get(CARRY_PREFIX + "chat-1") === undefined);
    });

    it("on Kiro v3: cuts Kiro's conversation and carries on from the copy", async () => {

        const { host, values } = fakeHost();

        values.set(PICK_PREFIX + "chat-1", { provider: "ghcp" });

        // This runtime stands in for a Kiro v3 one.
        vi.mocked(isKiroV3).mockImplementation((_settings, runtime) => runtime === "ghcp");
        vi.mocked(cutKiroConversation).mockResolvedValue({ kind: "forked", sessionId: "k1-cut" });

        try {

            const on = chatOn(host);

            await turn(on, "k1", "one");
            await turn(on, "k1", "two");

            on.chat.receive({ type: "goBack", prompt: { index: 1, text: "two" }, restoreFiles: false });

            await until(() => on.posted.some(one => one.type === "refill"));

            expect(cutPointMock).not.toHaveBeenCalled();
            expect(vi.mocked(cutKiroConversation)).toHaveBeenCalledWith("ghcp", "k1", workspace, ["two\n"], undefined);
            expect(promptsIn("chat-1")).toEqual(["one\n"]);
            expect(lastSession(fileOf("chat-1"), "chat")).toMatchObject({ sessionId: "k1-cut", provider: "ghcp" });
            expect(values.get(CARRY_PREFIX + "chat-1")).toBeUndefined();
            expect(on.logs().some(text => text.includes("Kiro's conversation was cut at the same point."))).toBe(true);

        } finally {

            vi.mocked(isKiroV3).mockImplementation(() => false);
        }
    });

    it("on Kiro v3, over a message that was only files: looks for the line sent with it, not for blank text", async () => {

        const { host, values } = fakeHost();

        values.set(PICK_PREFIX + "chat-1", { provider: "ghcp" });

        vi.mocked(isKiroV3).mockImplementation((_settings, runtime) => runtime === "ghcp");
        vi.mocked(cutKiroConversation).mockResolvedValue({ kind: "forked", sessionId: "k1-cut" });

        try {

            const on = chatOn(host);

            await turn(on, "k1", "one");
            await turn(on, "k1", "two");
            await turn(on, "k1", "", { files: [{ kind: "upload", name: "shot.png", contentBase64: "aGk=" }] });

            on.chat.receive({ type: "goBack", prompt: { index: 1, text: "two" }, restoreFiles: false });

            await until(() => on.posted.some(one => one.type === "refill"));

            expect(vi.mocked(cutKiroConversation)).toHaveBeenLastCalledWith("ghcp", "k1", workspace, ["two\n", FILES_ONLY_LINE], undefined);

        } finally {

            vi.mocked(isKiroV3).mockImplementation(() => false);
        }
    });

    it("goes back to a message that was only files, and puts its files back in the box", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);
        const shot = path.join(workspace, "shot.png");

        fs.writeFileSync(shot, "hi");

        await turn(on, "s1", "one");
        await turn(on, "s1", "", { files: [{ kind: "path", path: "shot.png" }], attachments: [{ path: shot, name: "shot.png" }] });

        // The view sends the text it shows, which is empty.
        on.chat.receive({ type: "goBack", prompt: { index: 1, text: "" }, restoreFiles: false });

        await until(() => on.posted.some(one => one.type === "refill"));

        expect(on.posted.find(one => one.type === "refill")).toEqual({ type: "refill", text: "", files: [{ path: shot, name: "shot.png" }] });
        expect(promptsIn("chat-1")).toEqual(["one\n"]);
    });

    it("on Kiro v3, going back to the first message: starts fresh, with nothing to carry", async () => {

        const { host, values } = fakeHost();

        values.set(PICK_PREFIX + "chat-1", { provider: "ghcp" });

        vi.mocked(isKiroV3).mockImplementation((_settings, runtime) => runtime === "ghcp");
        vi.mocked(cutKiroConversation).mockResolvedValue({ kind: "empty" });

        try {

            const on = chatOn(host);

            await turn(on, "k1", "one");

            on.chat.receive({ type: "goBack", prompt: { index: 0, text: "one" }, restoreFiles: false });

            await until(() => on.posted.some(one => one.type === "refill"));

            expect(lastSession(fileOf("chat-1"), "chat")).toBeUndefined();
            expect(values.get(CARRY_PREFIX + "chat-1")).toBeUndefined();

        } finally {

            vi.mocked(isKiroV3).mockImplementation(() => false);
        }
    });

    it("on Claude, when the message is not found in its conversation: starts fresh and says why", async () => {

        const { host, values } = fakeHost();

        values.set(PICK_PREFIX + "chat-1", { provider: "claude" });

        const on = chatOn(host);

        await turn(on, "s1", "one");
        await turn(on, "s1", "two");

        cutPointMock.mockResolvedValue({ kind: "unmatched", reason: "It may have been compacted." });

        on.chat.receive({ type: "goBack", prompt: { index: 1, text: "two" }, restoreFiles: false });

        await until(() => on.posted.some(one => one.type === "refill"));

        expect(forkMock).not.toHaveBeenCalled();
        expect(lastSession(fileOf("chat-1"), "chat")).toBeUndefined();
        expect(values.get(CARRY_PREFIX + "chat-1")).toBeDefined();
        expect(on.logs().some(text => text.includes("It may have been compacted."))).toBe(true);
    });

    it("an edited message: goes back, then sends the new text with the message's files", async () => {

        const { host, values } = fakeHost();

        values.set(PICK_PREFIX + "chat-1", { provider: "claude" });

        const on = chatOn(host);
        const spec = path.join(workspace, "spec.md");

        fs.writeFileSync(spec, "# Spec\n");

        await turn(on, "s1", "first", { attachments: [{ path: spec, name: "spec.md" }] });

        // The first message: nothing before it to keep.
        cutPointMock.mockResolvedValue({ kind: "empty" });

        const next = nextTurn("s2");

        on.chat.receive({ type: "goBack", prompt: { index: 0, text: "first" }, restoreFiles: false, text: "first, edited" });

        await until(() => next.call() !== undefined);

        expect(next.call()!.prompt).toBe("first, edited");
        expect(next.call()!.continueSession).toBeUndefined();
        expect(next.call()!.sentFiles).toEqual([expect.objectContaining({ path: spec })]);
        expect(on.posted.some(one => one.type === "refill")).toBe(false);
        expect(values.get(CARRY_PREFIX + "chat-1")).toBeUndefined();

        next.finish();
    });

    it("does nothing when the view's message is not the file's", async () => {

        const { host, notes } = fakeHost();
        const copies: string[] = [];

        host.copied = (_from, to) => { copies.push(to); };

        const on = chatOn(host);

        await turn(on, "g1", "one");

        on.chat.receive({ type: "goBack", prompt: { index: 0, text: "something else" }, restoreFiles: true });
        on.chat.receive({ type: "goBack", prompt: { index: 3, text: "one" }, restoreFiles: true });

        await until(() => notes.length === 2);

        expect(notes[0]).toMatch(/^That message is not in this session any more/);
        expect(copies).toEqual([]);
        expect(promptsIn("chat-1")).toEqual(["one\n"]);
    });

    it("refuses while the agent is working", async () => {

        const { host, notes } = fakeHost();
        const on = chatOn(host);

        await turn(on, "g1", "one");

        const busy = nextTurn("g1");

        on.send("two");
        await until(() => busy.call() !== undefined);

        on.chat.receive({ type: "goBack", prompt: { index: 0, text: "one" }, restoreFiles: false });

        await until(() => notes.length === 1);

        expect(notes[0]).toBe("Still working - stop the agent first, then go back.");

        busy.finish();
    });
});

describe("the Permissions picker and saved answers", () => {

    /** A host with a permission check, holding two saved answers. */
    function withPermissions() {

        const base = fakeHost();

        const saved: SavedAnswer[] = [
            { id: "1", kind: "edit", pattern: `${workspace.replace(/\\/g, "/")}/src/**`, scope: "folder", folder: workspace, savedAt: 1, agent: "claude" },
            { id: "2", kind: "mcp", pattern: "ado/*", scope: "always", savedAt: 2, agent: "ghcp" }
        ];

        const removed: string[] = [];

        const host: ChatHost = {
            ...base.host,
            permissions: {
                saved: () => saved.filter(one => !removed.includes(one.id)),
                remove: id => { removed.push(id); return true; }
            }
        };

        return { ...base, host, removed, saved };
    }

    const choiceOf = (posted: ToChatView[]) =>
        posted.filter((one): one is Extract<ToChatView, { type: "aiChoice" }> => one.type === "aiChoice").at(-1)?.choice;

    const listsOf = (posted: ToChatView[]) =>
        posted.filter((one): one is Extract<ToChatView, { type: "savedAnswers" }> => one.type === "savedAnswers");

    it("sends a level per runtime and how many answers are saved", async () => {

        const { host } = withPermissions();
        const { chat, posted } = chatOn(host);

        chat.receive({ type: "ready" });

        await until(() => choiceOf(posted) !== undefined);

        expect(choiceOf(posted)!.levels).toEqual({ ghcp: { level: "semi", acp: false }, claude: { level: "semi", acp: false } });
        expect(choiceOf(posted)!.savedAnswers).toBe(2);
    });

    it("saves a level the runtime offers, and refuses one it does not", async () => {

        const { host, values } = withPermissions();
        const { chat } = chatOn(host);

        chat.receive({ type: "setPermissionLevel", provider: "claude", level: "manual" });

        await until(() => (values.get("eesha.permissionLevels") as Record<string, string> | undefined)?.claude === "manual");

        // Agent's Choice is an ACP agent's level, not Claude's.
        chat.receive({ type: "setPermissionLevel", provider: "claude", level: "agent" });
        await settle();

        expect(values.get("eesha.permissionLevels")).toEqual({ claude: "manual" });
    });

    it("lists the saved answers in a person's words, and removes one", async () => {

        const { host, removed } = withPermissions();
        const { chat, posted } = chatOn(host);

        chat.receive({ type: "listSavedAnswers" });

        await until(() => listsOf(posted).length === 1);

        expect(listsOf(posted)[0]).toMatchObject({ chat: "New session", folder: workspace });
        expect(listsOf(posted)[0].answers.map(one => one.shown)).toEqual(["src/**", "ado · every tool"]);

        chat.receive({ type: "removeSavedAnswer", id: "1" });

        await until(() => listsOf(posted).length === 2);

        expect(removed).toEqual(["1"]);
        expect(listsOf(posted)[1].answers.map(one => one.id)).toEqual(["2"]);
    });

    it("sends the count again when a saved answer is added elsewhere - a card in this chat or another", async () => {

        const { host, saved } = withPermissions();
        const { chat, posted } = chatOn(host);

        chat.receive({ type: "ready" });

        await until(() => choiceOf(posted)?.savedAnswers === 2);

        saved.push({ id: "3", kind: "command", pattern: "npm run build *", scope: "always", savedAt: 3, agent: "claude" });

        await chat.savedAnswersChanged();

        expect(choiceOf(posted)!.savedAnswers).toBe(3);
    });
});

describe("a phase chat - one SDD made for a phase of a spec", () => {

    /** SDD's side, writing down what the chat asked of it. */
    function phaseOwner(refusal?: string, resumable = false, baselineFails = false) {

        const asked: { pick?: AiPick }[] = [];
        const events: string[] = [];

        const owner: PhaseOwner = {
            plugins: () => ({}) as PluginHost,
            ai: async pick => {

                asked.push({ ...(pick ? { pick } : {}) });

                return { uses: "ai@1", args: { provider: "claude", model: "spec-model", agentMode: "spec" } };
            },
            extras: async () => ({ refuseWrites: [path.join(workspace, "design.md")] }),
            refuse: () => refusal,
            resumable: () => resumable,
            started: () => { events.push("started"); },
            keepBaseline: async () => {

                events.push("baseline");

                if (baselineFails)
                    throw new Error("disk full");
            },
            ended: async success => { events.push(`ended ${success}`); }
        };

        return { owner, asked, events };
    }

    it("runs a turn SDD hands it with the phase's own call, and says a missing document in the thread", async () => {

        const { host } = fakeHost();
        const { chat, posted, logs } = chatOn(host);

        const turn = nextTurn("s1");

        const ran = chat.runOwned(
            {
                session: "requirements",
                prompt: "Write requirements.md",
                title: "requirements - demo",
                attachments: [{ name: "idea", path: "idea.md" }],
                target: "requirements.md",
                refuseWrites: [path.join(workspace, "design.md")],
                interactive: true,
                ai: { uses: "ai@1", args: { provider: "claude" } }
            },
            () => "The requirements phase reported success without writing 'requirements.md'.");

        await until(() => turn.call() !== undefined);

        // The chat's own name for the conversation, held after the turn.
        expect(turn.call()).toMatchObject({
            session: "chat",
            prompt: "Write requirements.md",
            title: "requirements - demo",
            target: "requirements.md",
            refuseWrites: [path.join(workspace, "design.md")],
            keep: true,
            interactive: true
        });
        expect(chat.working).toBe(true);

        turn.finish(true);

        expect(await ran).toEqual({ success: true, sessionId: "s1" });
        expect(chat.working).toBe(false);
        expect(chat.held()).toMatchObject({ sessionId: "s1", provider: "claude" });
        expect(logs()).toContain("The requirements phase reported success without writing 'requirements.md'.\n");
        expect(posted.some(one => one.type === "busy" && one.running === false)).toBe(true);
    });

    it("refuses a turn SDD hands it while another turn runs, doing nothing", async () => {

        const { host } = fakeHost();
        const { chat, send } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        expect(await chat.runOwned({ session: "x", prompt: "p", title: "t", attachments: [], ai: { uses: "ai@1", args: {} } }))
            .toEqual({ success: false });
        expect(runSessionMock).toHaveBeenCalledTimes(1);

        turn.finish();
    });

    it("runs a typed turn on the spec's AI with the phase's write block, and tells SDD when it starts and ends", async () => {

        const { host } = fakeHost();
        const { owner, asked, events } = phaseOwner();

        host.owner = () => owner;

        const { send } = chatOn(host);

        const turn = nextTurn("s1");

        send("tighten the third requirement");
        await until(() => turn.call() !== undefined);

        expect(asked).toEqual([{}]);
        expect(turn.call()).toMatchObject({
            prompt: "tighten the third requirement",
            verbatim: true,
            refuseWrites: [path.join(workspace, "design.md")],
            ai: { uses: "ai@1", args: { provider: "claude", model: "spec-model", agentMode: "spec" } }
        });

        // Neither the chat's tools pick nor its standing instructions.
        expect(turn.call()!.ai.args.systemInstructions).toBeUndefined();
        // The phase's document is put aside before the message goes, so
        // "What changed" shows what this turn did.
        expect(events).toEqual(["started", "baseline"]);

        turn.finish(true);

        await until(() => events.length === 3);

        expect(events).toEqual(["started", "baseline", "ended true"]);
    });

    it("still sends a typed turn when the phase's document could not be put aside", async () => {

        const { host } = fakeHost();
        const { owner, events } = phaseOwner(undefined, false, true);

        host.owner = () => owner;

        const { send } = chatOn(host);

        const turn = nextTurn("s1");

        send("tighten the third requirement");
        await until(() => turn.call() !== undefined);

        expect(events).toEqual(["started", "baseline"]);
        expect(turn.call()).toMatchObject({ prompt: "tighten the third requirement" });

        turn.finish(true);
    });

    it("keeps a typed turn on the runtime the phase chat started on", async () => {

        const { host } = fakeHost();
        const { owner, asked } = phaseOwner();

        host.owner = () => owner;

        const { send } = chatOn(host);

        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);
        first.finish();
        await settle();

        const second = nextTurn("s1");

        send("two");
        await until(() => second.call() !== undefined);
        second.finish();

        expect(asked[1]).toEqual({ pick: { provider: "claude" } });
        expect(second.call()!.continueSession).toBe("s1");
    });

    it("holds a typed turn back while another phase of the spec runs", async () => {

        const { host, notes } = fakeHost();
        const { owner, events } = phaseOwner("Still working on design of demo - wait for it, or stop it on the spec.");

        host.owner = () => owner;

        const { send } = chatOn(host);

        send("one");
        await until(() => notes.length === 1);

        expect(notes[0]).toBe("Still working on design of demo - wait for it, or stop it on the spec.");
        expect(runSessionMock).not.toHaveBeenCalled();
        expect(events).toEqual([]);
    });

    /* A job's end is kept by the caller and tried again - not dropped with a note. */
    it("holds Eesha Code's own message back while another phase of the spec runs", () => {

        const { host, notes } = fakeHost();
        const { owner, events } = phaseOwner("Still working on design of demo - wait for it, or stop it on the spec.");

        host.owner = () => owner;

        const { chat } = chatOn(host);

        expect(chat.wake("Background job \"tests\" ended - exit code 0.", "Automatic message from Eesha Code, not from the person.", "job")).toBe(false);
        expect(notes).toEqual([]);
        expect(runSessionMock).not.toHaveBeenCalled();
        expect(events).toEqual([]);
    });

    it("tells the spec when a turn is Eesha Code's own message, so a stopped plan stays stopped", async () => {

        const { host } = fakeHost();
        const { owner } = phaseOwner();
        const seen: boolean[] = [];

        host.owner = () => ({ ...owner, started: (_stop, automatic) => { seen.push(automatic === true); } });

        const { chat, send } = chatOn(host);
        const first = nextTurn("s1");

        send("one");
        await until(() => first.call() !== undefined);
        first.finish(true);
        await until(() => !chat.working);

        const second = nextTurn("s1");

        chat.wake("Background job \"tests\" ended - exit code 0.", "Automatic message from Eesha Code, not from the person.", "job");
        await until(() => second.call() !== undefined);
        second.finish(true);
        await until(() => !chat.working);

        expect(seen).toEqual([false, true]);
    });

    it("tells the host a turn is over only after the spec heard it ended", async () => {

        const { host } = fakeHost();
        const { owner, events } = phaseOwner();

        host.owner = () => owner;
        host.turnOver = () => { events.push("turnOver"); };

        const { send } = chatOn(host);
        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        turn.finish(true);
        await until(() => events.includes("turnOver"));

        expect(events).toEqual(["started", "baseline", "ended true", "turnOver"]);
    });

    /* A wave chat a stopped plan waits on offers Resume - on opening, and whenever SDD says it changed. */
    it("says whether to offer Resume when its tab opens it, and again when asked", async () => {

        const { host } = fakeHost();
        let waits = true;
        const { owner } = phaseOwner();

        host.owner = () => ({ ...owner, resumable: () => waits });

        const { chat, posted } = chatOn(host);
        const resumes = () => posted.filter(one => one.type === "resumable").map(one => (one as { on: boolean }).on);

        chat.receive({ type: "ready" });

        await until(() => resumes().length === 1);

        expect(resumes()).toEqual([true]);

        waits = false;
        chat.postResume();

        expect(resumes()).toEqual([true, false]);
    });

    it("never offers Resume in a chat of your own", async () => {

        const { host } = fakeHost();
        const { chat, posted } = chatOn(host);

        chat.receive({ type: "ready" });

        await until(() => posted.some(one => one.type === "resumable"));

        expect(posted.find(one => one.type === "resumable")).toEqual({ type: "resumable", on: false });
    });
});

describe("a turn the host holds back", () => {

    it("does not start, and the thread says why", async () => {

        const { host } = fakeHost();
        const asked: string[] = [];

        host.beforeTurn = async provider => { asked.push(provider); return "Claude did not start: its own memory is still on."; };

        const { send, posted } = chatOn(host);

        await send("hello");

        await until(() => posted.some(one => one.type === "busy" && one.running === false));

        expect(runSessionMock).not.toHaveBeenCalled();
        expect(asked).toHaveLength(1);
        expect(JSON.stringify(posted)).toContain("Claude did not start: its own memory is still on.");
    });

    it("starts when the host has nothing to say", async () => {

        const { host } = fakeHost();

        host.beforeTurn = async () => undefined;

        const turn = nextTurn("s-held-1");
        const { send } = chatOn(host);

        await send("hello");

        await until(() => turn.call() !== undefined);

        turn.finish(true);
    });
});

/*
 * A turn that failed - a network drop is the usual case: a message the
 * agent did nothing with goes back into the box, the failure is said
 * once, and a message sent meanwhile is not lost.
 */
describe("a turn that failed", () => {

    const fileOf = (chatId: string) => parseEvents(fs.readFileSync(chatEventsPath(workspace, chatId), "utf8"));

    const errorLines = (posted: ToChatView[]) => posted
        .filter((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && one.meta?.kind === "error")
        .map(one => one.text);

    /** A message whose turn the runtime ended with `error`, after `during`. */
    async function failedTurn(on: ReturnType<typeof chatOn>, text: string, error: string, during?: (hooks: Hooks) => void, attachments?: { path: string; name?: string }[]) {

        const ended = () => on.posted.filter(one => one.type === "busy" && !one.running).length;
        const before = ended();

        const next = nextTurn("s1");

        on.send(text);
        await until(() => next.call() !== undefined);

        const hooks = next.hooks()!;

        hooks.onOutput!(`${text}\n`, "stdout", { kind: "prompt", ...(attachments ? { attachments } : {}) });
        during?.(hooks);
        hooks.onOutput!(`${error}\n`, "stderr", { kind: "error" });
        hooks.onOutput!(`The agent could not finish: ${error}\n`, "stderr", undefined);

        next.finish(false);

        await until(() => ended() === before + 1);

        return next;
    }

    it("puts a message the agent did nothing with back into the box, out of the thread", async () => {

        const { host, notes } = fakeHost();
        const on = chatOn(host);
        const image = path.join(workspace, "image.png");

        await failedTurn(on, "one", "Your connection was interrupted.", undefined, [{ path: image, name: "image.png" }]);

        expect(on.posted.find(one => one.type === "refill")).toEqual({ type: "refill", text: "one", files: [{ path: image, name: "image.png" }] });
        expect(notes).toEqual(["The message did not go through. Your connection was interrupted. Your message is back in the box - send it again when ready."]);

        // Drawn again without it.
        const cleared = on.posted.map(one => one.type).lastIndexOf("clearLog");

        expect(cleared).toBeGreaterThanOrEqual(0);
        expect(errorLines(on.posted.slice(cleared))).toEqual([]);

        const kept = fileOf("chat-1");

        expect(kept.some(event => event.kind === "prompt")).toBe(false);
        expect(kept.some(event => event.kind === "error")).toBe(false);

        // The conversation is still the chat's, to carry on.
        expect(lastSession(kept, "chat")?.sessionId).toBe("s1");

        // Still in the chat list, named by it. The next one that fails takes its place.
        expect(listChats(workspace).find(chat => chat.id === "chat-1")?.title).toBe("one");

        await failedTurn(on, "two", "Your connection was interrupted.");

        expect(listChats(workspace).find(chat => chat.id === "chat-1")?.title).toBe("two");
        expect(fileOf("chat-1").filter(event => event.kind === "inBox")).toHaveLength(1);
        expect(drawnAgain(host)).toEqual([]);
    });

    it("keeps a chat in the list after going back to its first message", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        const first = nextTurn("s1");

        on.send("one");
        await until(() => first.call() !== undefined);
        first.hooks()!.onOutput!("one\n", "stdout", { kind: "prompt" });
        first.hooks()!.onOutput!("Done.\n", "stdout", { kind: "message" });
        first.finish();
        await until(() => on.posted.some(one => one.type === "busy" && !one.running));

        on.chat.receive({ type: "goBack", prompt: { index: 0, text: "one" }, restoreFiles: false });
        await until(() => on.posted.some(one => one.type === "refill"));

        expect(drawnAgain(host)).toEqual([]);
        expect(listChats(workspace).find(chat => chat.id === "chat-1")?.title).toBe("one");
    });

    /** A message whose runtime would not start: it never went, so it has no line of its own. */
    async function neverStarted(on: ReturnType<typeof chatOn>, go: () => void) {

        const unsent = () => on.posted.filter(one => one.type === "unsent").length;
        const before = unsent();

        const next = nextTurn("s1");

        go();
        await until(() => next.call() !== undefined);

        next.hooks()!.onOutput!("The agent could not finish: ACP connection closed\n", "stderr", undefined);
        next.finish(false);

        await until(() => unsent() === before + 1);
    }

    /** What a page opened now is sent: each message and error, in order. */
    function drawnAgain(host: ChatHost) {

        const again = chatOn(host);

        again.chat.replay();

        return again.posted
            .filter((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && (one.meta?.kind === "prompt" || one.meta?.kind === "error"))
            .map(one => [one.meta!.kind, one.text.split(".")[0].trim(), one.meta!.pending]);
    }

    it("keeps a message that never went, above its error, when the chat is drawn again", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        await neverStarted(on, () => on.send("one"));

        expect(drawnAgain(host)).toEqual([["prompt", "one", "failed"], ["error", "The message did not go through", undefined]]);

        // The next message fails too, and goes back into the box.
        await failedTurn(on, "two", "Access denied.");

        expect(drawnAgain(host)).toEqual([["prompt", "one", "failed"], ["error", "The message did not go through", undefined]]);
    });

    it("counts a message that never went as no message of the conversation", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        await neverStarted(on, () => on.send("one"));

        // It is in the chat list all the same: the list is the way back to it.
        expect(listChats(workspace).find(chat => chat.id === "chat-1")?.title).toBe("one");

        expect(on.chat.promptCount()).toBe(0);
        expect(on.chat.exportText()).toBeUndefined();
    });

    it("keeps an edited message that never went after going back", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        const first = nextTurn("s1");

        on.send("one");
        await until(() => first.call() !== undefined);
        first.hooks()!.onOutput!("one\n", "stdout", { kind: "prompt" });
        first.hooks()!.onOutput!("Done.\n", "stdout", { kind: "message" });
        first.finish();
        await until(() => on.posted.some(one => one.type === "busy" && !one.running));

        await neverStarted(on, () => on.chat.receive({ type: "goBack", prompt: { index: 0, text: "one" }, restoreFiles: false, text: "one, edited" }));

        expect(drawnAgain(host)).toEqual([["prompt", "one, edited", "failed"], ["error", "The message did not go through", undefined]]);
    });

    it("keeps the files of a message that never went, for Retry", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        await neverStarted(on, () => on.send("look", { files: [{ kind: "upload", name: "shot.png", contentBase64: Buffer.from("hi").toString("base64") }] }));

        const told = on.posted.find((one): one is Extract<ToChatView, { type: "unsent" }> => one.type === "unsent")!;

        expect(told.attachments?.map(file => file.name)).toEqual(["shot.png"]);
        expect(fileOf("chat-1").find(event => event.kind === "unsent")?.attachments).toEqual(told.attachments);
    });

    it("keeps a message the agent did something with, and says the failure once", async () => {

        const { host, notes } = fakeHost();
        const on = chatOn(host);

        await failedTurn(on, "one", "Your connection was interrupted.", hooks =>
            hooks.onOutput!("Looking at it.\n", "stdout", { kind: "message" }));

        expect(on.posted.some(one => one.type === "refill")).toBe(false);
        expect(notes).toEqual([]);
        expect(errorLines(on.posted)).toEqual(["Your connection was interrupted.\n"]);
        expect(fileOf("chat-1").some(event => event.kind === "prompt")).toBe(true);
    });

    it("tells the status line what it does before the message is sent, until the message's line", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        const next = nextTurn("s1");

        on.send("one");
        await until(() => next.call() !== undefined);

        const doing = () => on.posted.flatMap(one => one.type === "busy" && one.running ? [one.doing ?? ""] : []);

        expect(doing()).toEqual(["", "taking a snapshot of your files", "starting the session"]);

        next.hooks()!.onOutput!("one\n", "stdout", { kind: "prompt" });

        // Cleared: the log says the rest.
        expect(doing()).toEqual(["", "taking a snapshot of your files", "starting the session", ""]);

        next.finish();
        await until(() => on.posted.some(one => one.type === "busy" && !one.running));
    });

    it("tells a page opened before the message is sent when the turn started, and not after", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        const next = nextTurn("s1");
        const from = Date.now();

        on.send("one");
        await until(() => next.call() !== undefined);

        const lastBusy = () => on.posted.filter(one => one.type === "busy").at(-1) as { running: boolean; since?: number };

        // The page is reloaded: it has not drawn the message.
        await on.chat.ready();

        expect(lastBusy().running).toBe(true);
        expect(lastBusy().since).toBeGreaterThanOrEqual(from);

        next.hooks()!.onOutput!("one\n", "stdout", { kind: "prompt" });
        await on.chat.ready();

        // The message is in the log: the clock counts from its line.
        expect(lastBusy()).toEqual({ type: "busy", running: true });

        next.finish();
        await until(() => on.posted.some(one => one.type === "busy" && !one.running));
    });

    it("says it in its own words when the runtime drew no error line", async () => {

        const { host } = fakeHost();
        const on = chatOn(host);

        const next = nextTurn("s1");

        on.send("one");
        await until(() => next.call() !== undefined);

        next.hooks()!.onOutput!("The agent could not finish: quota used up\n", "stderr", undefined);
        next.finish(false);

        await until(() => on.posted.some(one => one.type === "busy" && !one.running));

        expect(errorLines(on.posted)).toEqual(["The message did not go through. quota used up\n"]);
    });

    it("holds a message sent after the runtime's turn ended until the chat's turn ends, then starts a turn with it", async () => {

        const { host, sessions } = fakeHost();
        const on = chatOn(host);

        const first = nextTurn("s1");

        on.send("one");
        await until(() => first.call() !== undefined);

        // The runtime's turn is over - it failed - but the chat's is not yet.
        const live = liveSession("s1");

        sessions.hold("chat", { ...live.session, status: "idle" });

        const second = nextTurn("s1");

        on.send("two");
        await settle();

        // Not sent into the session, where nothing would show its answer.
        expect(live.sent).toHaveLength(0);
        expect(runSessionMock).toHaveBeenCalledTimes(1);

        first.finish(false);

        await until(() => second.call() !== undefined);

        expect(second.call()!.prompt).toBe("two");
        expect(second.call()!.continueSession).toBe("s1");

        second.finish();
    });

    it("still sends a message into a turn the runtime is working on", async () => {

        const { host, sessions } = fakeHost();
        const on = chatOn(host);

        const first = nextTurn("s1");

        on.send("one");
        await until(() => first.call() !== undefined);

        const live = liveSession("s1");

        sessions.hold("chat", live.session);

        on.send("two");
        await until(() => live.sent.length === 1);

        expect(runSessionMock).toHaveBeenCalledTimes(1);

        first.finish();
    });
});
