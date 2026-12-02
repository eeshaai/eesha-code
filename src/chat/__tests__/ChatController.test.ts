import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentSessions, type AgentSession } from "../../core/agent";
import { keepCommandList } from "../../core/agent/commandListFile";
import { chatEventsPath } from "../../core/events/eventFile";
import type { PluginHost } from "../../core/plugins/PluginHost";
import type { SavedAnswer } from "../../core/models/permissionCard";
import type { ToChatHost, ToChatView } from "../../shared/chatMessages";
import type { AiPick } from "../../sdd/config/sddConfig";
import { type ChatHost, type ChatNotice, type PhaseOwner, TURN_FAILED, TURN_STOPPED } from "../chatHost";
import { APPLIED_PREFIX, ChatController, PICK_PREFIX } from "../ChatController";
import { CARRY_ON_TEXT, FINISH_TURN_RULE } from "../finishTurn";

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
        const { chat, send } = chatOn(host);

        const turn = nextTurn("s1");

        send("one");
        await until(() => turn.call() !== undefined);

        chat.receive({ type: "cancel" });
        await settle();

        expect(turn.hooks()!.isCancelled!()).toBe(true);
        expect(turn.killed).toHaveBeenCalledTimes(1);

        turn.finish(false);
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

        // What the agent did in this turn.
        fs.writeFileSync(path.join(api, "a.ts"), "a\n");
        fs.writeFileSync(path.join(web, "w.ts"), "w\n");

        turn.finish();

        const changedLine = () => posted.find((one): one is Extract<ToChatView, { type: "log" }> =>
            one.type === "log" && one.meta?.kind === "files.changed");

        await until(() => changedLine() !== undefined);

        const line = changedLine()!;

        expect(line.text).toBe("Changed 2 files: api/a.ts, web/w.ts\n");
        expect(path.basename(line.meta!.changed!.root)).toBe("api");
        expect(line.meta!.changed!.files).toEqual([{ path: "a.ts", status: "added" }]);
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

        const { host } = fakeHost();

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
    it("writes down a variant's turn that was stopped or failed, and nothing of the kind for a normal chat", async () => {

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

        stopped.finish(false);
        await until(() => kinds(variant.posted).length === 1);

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

        // A normal chat: a stopped turn writes nothing of the kind.
        const normal = chatOn(noticed().host, "chat-2");
        const turn = nextTurn("s2");

        normal.send("one");
        await until(() => turn.call() !== undefined);

        normal.chat.receive({ type: "cancel" });
        await settle();

        turn.finish(false);
        await until(() => normal.posted.some(one => one.type === "busy" && !one.running));
        await settle();

        expect(kinds(normal.posted)).toEqual([]);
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
        options: { attachments?: { path: string; name?: string }[]; during?: () => void } = {}
    ) {

        const ended = () => on.posted.filter(one => one.type === "busy" && !one.running).length;
        const before = ended();

        const next = nextTurn(sessionId);

        on.send(text);
        await until(() => next.call() !== undefined);

        next.hooks()!.onOutput!(`${text}\n`, "stdout", { kind: "prompt", ...(options.attachments ? { attachments: options.attachments } : {}) });
        next.hooks()!.onOutput!(`About ${text}.\n`, "stdout", { kind: "message" });

        options.during?.();

        next.finish();

        await until(() => ended() === before + 1);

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

        // Its git snapshot runs in the folder until then.
        await until(() => on.posted.filter(one => one.type === "busy" && !one.running).length === ended + 1);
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

        expect(choiceOf(posted)!.levels).toEqual({ ghcp: { level: "auto", acp: false }, claude: { level: "auto", acp: false } });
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

        // Neither the chat's tools pick nor its standing instructions -
        // and no finish_turn rule with the finishTurn flag off.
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
 * finish_turn (see finishTurn.ts): a turn that ended normally while the
 * agent never said it was done gets Eesha Code's "carry on" message, in
 * the same turn and conversation, at most three times.
 */
describe("finish_turn - a turn that ended in the middle of the work", () => {

    /** A chat whose runtime holds its sessions, telling the test each notice. The finishTurn flag is on. */
    function held(unattended = false) {

        const { host, sessions } = fakeHost();
        const notices: ChatNotice[] = [];

        host.notify = (_chat, notice) => { notices.push(notice); };
        host.finishTurnOn = () => true;

        if (unattended)
            host.unattended = () => true;

        // The conversation stays open between calls, as `keep: true` holds it.
        sessions.hold("chat", liveSession("s1").session);

        return { host, notices, ...chatOn(host) };
    }

    /** Starts a turn; our tool server lists its tools to the session it opens. */
    async function started(chat: ChatController, send: (text: string) => void, first: ReturnType<typeof nextTurn>, offered = true) {

        send("build the login page");
        await until(() => first.call() !== undefined);

        if (offered)
            chat.finishTurnOffered();
    }

    it("asks the agent to carry on in the same turn and conversation, and ends when it calls finish_turn", async () => {

        const { chat, send, posted, notices } = held();
        const first = nextTurn("s1");
        const second = nextTurn("s1");

        await started(chat, send, first);
        first.finish();

        await until(() => second.call() !== undefined);

        expect(second.call()).toMatchObject({ prompt: CARRY_ON_TEXT, verbatim: true, automatic: true, continueSession: "s1", keep: true });

        // Still the same turn: busy, and no notice yet.
        expect(chat.working).toBe(true);
        expect(notices).toEqual([]);

        // The thread draws Eesha Code's line in place of the message.
        second.hooks()!.onOutput!(`${CARRY_ON_TEXT}\n`, "stdout", { kind: "prompt" });

        expect(posted.find((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && one.meta?.kind === "prompt")?.meta?.automatic)
            .toBe("The agent ended its turn without calling finish_turn. Eesha Code asked it to carry on (1 of 3).");

        expect(chat.finishTurn({ status: "done" })).toEqual({ text: "Noted. End your turn now." });

        second.finish();
        await until(() => notices.length === 1);

        expect(notices).toEqual([{ kind: "ended", outcome: "done" }]);
        expect(runSessionMock).toHaveBeenCalledTimes(2);
        expect(posted.filter(one => one.type === "busy" && !one.running)).toHaveLength(1);
    });

    it("gives up after three, says so in the thread and the notice", async () => {

        const { chat, send, logs, notices } = held();
        const calls = [nextTurn("s1"), nextTurn("s1"), nextTurn("s1"), nextTurn("s1")];

        await started(chat, send, calls[0]);

        for (const call of calls) {

            await until(() => call.call() !== undefined);
            call.finish();
        }

        await until(() => notices.length === 1);

        expect(runSessionMock).toHaveBeenCalledTimes(4);
        expect(notices).toEqual([{ kind: "ended", outcome: "gaveUp", reason: "The agent stopped 3 times without finishing." }]);
        expect(logs()).toContain("The agent stopped 3 times without finishing. Eesha Code stopped asking it to carry on.\n");
    });

    it("sends nothing more when the agent waits for the person or is blocked, and says which", async () => {

        const { chat, send, logs, notices } = held();
        const first = nextTurn("s1");

        await started(chat, send, first);
        chat.finishTurn({ status: "waiting" });
        first.finish();

        await until(() => notices.length === 1);

        expect(notices[0]).toEqual({ kind: "ended", outcome: "waiting" });
        expect(logs()).toContain("The agent is waiting for your answer.\n");

        const second = nextTurn("s1");

        send("go on");
        await until(() => second.call() !== undefined);

        chat.finishTurn({ status: "blocked", reason: "The API key is missing." });
        second.finish();

        await until(() => notices.length === 2);

        expect(notices[1]).toEqual({ kind: "ended", outcome: "blocked", reason: "The API key is missing." });
        expect(logs()).toContain("The agent is blocked: The API key is missing.\n");
        expect(runSessionMock).toHaveBeenCalledTimes(2);
    });

    it("refuses a finish_turn call it cannot read, so the agent calls again", () => {

        const { chat } = held();

        expect(chat.finishTurn({ status: "blocked" })).toMatchObject({ isError: true });
        expect(chat.finishTurn({ status: "finished" })).toMatchObject({ isError: true });
        expect(chat.finishTurn(undefined)).toMatchObject({ isError: true });
    });

    it("sends nothing when the session never loaded our tools: it could not have called finish_turn", async () => {

        const { chat, send, notices } = held();
        const first = nextTurn("s1");

        await started(chat, send, first, false);
        first.finish();

        await until(() => notices.length === 1);

        expect(notices[0]).toEqual({ kind: "ended", outcome: "done" });
        expect(runSessionMock).toHaveBeenCalledTimes(1);
    });

    it("sends nothing after Stop, and nothing after a failed turn", async () => {

        const { chat, send, posted, notices } = held();
        const first = nextTurn("s1");

        await started(chat, send, first);
        chat.receive({ type: "cancel" });
        await settle();

        first.finish();
        await until(() => posted.some(one => one.type === "busy" && !one.running));
        await settle();

        expect(runSessionMock).toHaveBeenCalledTimes(1);
        expect(notices).toEqual([]);

        const second = nextTurn("s1");

        send("again");
        await until(() => second.call() !== undefined);
        chat.finishTurnOffered();

        second.finish(false);
        await until(() => notices.length === 1);

        expect(notices[0]).toEqual({ kind: "ended", outcome: "failed" });
        expect(runSessionMock).toHaveBeenCalledTimes(2);
    });

    it("starts the count again when the person sends a message into the running turn", async () => {

        const { chat, send, posted, notices } = held();
        const calls = [nextTurn("s1"), nextTurn("s1"), nextTurn("s1")];

        await started(chat, send, calls[0]);
        calls[0].finish();

        await until(() => calls[1].call() !== undefined);

        // The person speaks while the first "carry on" runs.
        send("use pnpm, not npm");
        await settle();

        calls[1].finish();
        await until(() => calls[2].call() !== undefined);

        calls[2].hooks()!.onOutput!(`${CARRY_ON_TEXT}\n`, "stdout", { kind: "prompt" });

        expect(posted.filter((one): one is Extract<ToChatView, { type: "log" }> => one.type === "log" && one.meta?.kind === "prompt").at(-1)?.meta?.automatic).toContain("(1 of 3)");

        chat.finishTurn({ status: "done" });
        calls[2].finish();

        await until(() => notices.length === 1);
    });

    it("with the finishTurn flag off, gives neither the rule nor a carry on, and stops at once when it is turned off", async () => {

        const { host, chat, send, notices } = held();

        host.finishTurnOn = () => false;

        const first = nextTurn("s1");

        await started(chat, send, first);

        expect(first.call()!.ai.args.systemInstructions).toBeUndefined();

        first.finish();
        await until(() => notices.length === 1);

        expect(notices[0]).toEqual({ kind: "ended", outcome: "done" });
        expect(runSessionMock).toHaveBeenCalledTimes(1);

        // On when the turn starts, off before it ends: the session got the
        // rule and the tool, but no "carry on" goes out.
        host.finishTurnOn = () => true;

        const second = nextTurn("s1");

        send("go on");
        await until(() => second.call() !== undefined);
        chat.finishTurnOffered();

        expect(second.call()!.ai.args.systemInstructions).toBe(FINISH_TURN_RULE);

        host.finishTurnOn = () => false;
        second.finish();

        await until(() => notices.length === 2);

        expect(notices[1]).toEqual({ kind: "ended", outcome: "done" });
        expect(runSessionMock).toHaveBeenCalledTimes(2);
    });

    it("gives an evaluation's variant neither the rule nor a carry on", async () => {

        const { chat, send, notices } = held(true);
        const first = nextTurn("s1");

        await started(chat, send, first);

        expect(first.call()!.ai.args.systemInstructions).toBeUndefined();

        first.finish();
        await until(() => notices.length === 1);

        expect(runSessionMock).toHaveBeenCalledTimes(1);
    });

    it("tells a chat's session the rule after its own standing instructions", async () => {

        const { host, chat, send } = held();

        host.systemInstructions = () => "Be brief.";

        const first = nextTurn("s1");

        await started(chat, send, first);

        expect(first.call()!.ai.args.systemInstructions).toBe(`Be brief.\n\n${FINISH_TURN_RULE}`);

        chat.finishTurn({ status: "done" });
        first.finish();
        await until(() => !chat.working);
    });

    it("draws no finish_turn call, by any runtime's name for it", async () => {

        const { chat, send, posted } = held();
        const first = nextTurn("s1");

        await started(chat, send, first);

        const hooks = first.hooks()!;

        hooks.onOutput!("finish_turn\n", "stdout", { kind: "tool.start", tool: "mcp__eesha-connectors__finish_turn" });
        hooks.onOutput!("finish_turn\n", "stdout", { kind: "tool.end", tool: "finish_turn" });
        hooks.onOutput!("Reading a.ts\n", "stdout", { kind: "tool.start", tool: "Read" });

        expect(posted.filter(one => one.type === "log" && one.meta?.kind?.startsWith("tool.")).map(one => one.type === "log" ? one.meta?.tool : undefined))
            .toEqual(["Read"]);

        chat.finishTurn({ status: "done" });
        first.finish();
        await until(() => !chat.working);
    });

    describe("in an implementation chat", () => {

        let plan: string;

        beforeEach(() => {

            plan = path.join(workspace, "tasks.md");
            fs.writeFileSync(plan, "- [ ] 1 First\n- [ ] 2 Second\n- [ ] 3 Third\n");
        });

        const wave = (chat: ChatController) => chat.runOwned({
            session: "implement@wave:1",
            prompt: "Do tasks 1 to 3",
            title: "implement",
            attachments: [],
            plan,
            ai: { uses: "ai@1", args: { provider: "claude" } }
        });

        it("stops at the first carry on that ticks no new box", async () => {

            const { chat, notices } = held();
            const first = nextTurn("s1");
            const second = nextTurn("s1");

            const ran = wave(chat);

            await until(() => first.call() !== undefined);
            chat.finishTurnOffered();
            first.finish();

            await until(() => second.call() !== undefined);

            expect(second.call()).toMatchObject({ prompt: CARRY_ON_TEXT, verbatim: true, automatic: true, plan, continueSession: "s1" });
            expect(second.call()!.shown).toBeUndefined();

            second.finish();

            expect(await ran).toEqual({ success: true, sessionId: "s1" });
            expect(runSessionMock).toHaveBeenCalledTimes(2);
            expect(notices).toEqual([{ kind: "ended", outcome: "gaveUp", reason: "The agent stopped without finishing, and ticked no new box after it was asked to carry on." }]);
        });

        it("goes on while each carry on ticks a box", async () => {

            const { chat, notices } = held();
            const calls = [nextTurn("s1"), nextTurn("s1"), nextTurn("s1")];

            const ran = wave(chat);

            await until(() => calls[0].call() !== undefined);
            chat.finishTurnOffered();
            calls[0].finish();

            await until(() => calls[1].call() !== undefined);
            fs.writeFileSync(plan, "- [x] 1 First\n- [ ] 2 Second\n- [ ] 3 Third\n");
            calls[1].finish();

            await until(() => calls[2].call() !== undefined);
            fs.writeFileSync(plan, "- [x] 1 First\n- [x] 2 Second\n- [x] 3 Third\n");
            chat.finishTurn({ status: "done" });
            calls[2].finish();

            await ran;

            expect(runSessionMock).toHaveBeenCalledTimes(3);
            expect(notices).toEqual([{ kind: "ended", outcome: "done" }]);
        });
    });
});
