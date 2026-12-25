// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "../../__tests__/homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * What a phone session gets from the real server: its API through the
 * server's own address, and a live view like a browser tab's. The chat
 * itself is a stand-in, the same one EeshaServer.test.ts uses.
 */

const { FakeChat, made } = vi.hoisted(() => {

    const made: InstanceType<typeof FakeChat>[] = [];

    class FakeChat {

        working = false;

        /** The open question - what the real chat's `waitingAsk` answers. */
        waitingAsk?: { askId: string; text: string; permission?: unknown };

        /** What the real chat's `waiting` answers: the open question's words. */
        get waiting(): string | undefined { return this.waitingAsk?.text; }

        openAsk(askId: string): { askId: string; text: string; permission?: unknown } | undefined {

            return this.waitingAsk?.askId === askId ? this.waitingAsk : undefined;
        }

        /** The answers sent from the session list: the ask's id and the words. */
        outsideAnswers: [string, string][] = [];

        /** As the real chat: the question closes, and its page gets the answer line. */
        async answerOutside(askId: string, answer: string): Promise<"done" | "gone"> {

            if (!this.openAsk(askId))
                return "gone";

            this.outsideAnswers.push([askId, answer]);
            this.waitingAsk = undefined;
            this.surface?.post({ type: "log", text: `${answer}\n`, stream: "stdout", meta: { kind: "answer", askId } });

            return "done";
        }

        started = false;

        surface?: { post(message: unknown): void };

        received: unknown[] = [];

        closed = false;

        foldersChangedCalls = 0;

        constructor(public host: unknown, public chatId: string) {

            made.push(this);
        }

        attach(surface: { post(message: unknown): void }): void { this.surface = surface; }

        detach(surface?: unknown): void { if (!surface || surface === this.surface) this.surface = undefined; }

        receive(message: unknown): void { this.received.push(message); }

        /** What `title()` answers - a test sets it to play a runtime naming the chat. */
        named?: string;

        title(): string { return this.named ?? `Chat ${this.chatId}`; }

        async close(): Promise<void> { this.closed = true; }

        async foldersChanged(): Promise<boolean> { this.foldersChangedCalls++; return true; }

        savedAnswersChangedCalls = 0;

        async savedAnswersChanged(): Promise<void> { this.savedAnswersChangedCalls++; }

        settingsChangedCalls = 0;

        async settingsChanged(): Promise<void> { this.settingsChangedCalls++; }

        /** The strip of background work - drawn again after a settings change. */
        postBackground(): void { /* nothing to draw */ }

        /** What `exportText()` answers - a test sets it. */
        exported?: { title: string; text: string };

        exportText(): { title: string; text: string } | undefined { return this.exported; }

        /** What `deleteChats` was asked: the chat ids and the question. */
        deleteCalls: { chatIds: readonly string[]; question: string }[] = [];

        async deleteChats(chatIds: readonly string[], question: string): Promise<void> { this.deleteCalls.push({ chatIds, question }); }

        /** The lines put across its thread - see `backgroundLine`. */
        lines: string[] = [];

        backgroundLine(text: string): void { this.lines.push(text); }

        /** The session it holds - none here. */
        held(): undefined { return undefined; }
    }

    return { FakeChat, made };
});

vi.mock("../../../chat/ChatController", () => ({ ChatController: FakeChat, TITLES_KEY: "chat.titles", PICK_PREFIX: "chat.pick:" }));

// A runtime's version is asked by starting its program: never in a test.
vi.mock("../../runtimeVersion", () => ({ runtimeVersion: async (id: string) => `${id} 9.9.9` }));

import { EeshaServer } from "../../EeshaServer";
import { FileStore } from "../../fileStore";
import { writeSession } from "../../sessions";
import { saveWorkspace } from "../../workspaces";
import { serverRelayHost } from "../serverHost";

const KEY = "f".repeat(48);

let server: EeshaServer;

function temporaryFolder(): string {

    return fs.mkdtempSync(path.join(os.tmpdir(), "eesha-relay-host-"));
}

beforeEach(async () => {

    made.length = 0;

    const webRoot = temporaryFolder();

    fs.writeFileSync(path.join(webRoot, "index.html"), "<html></html>");

    server = new EeshaServer({
        port: 0,
        theme: "dark",
        key: KEY,
        webRoot,
        workerPath: "unused",
        logPlace: "the log",
        store: new FileStore(path.join(temporaryFolder(), "state.json")),
        onStop: vi.fn<() => void>(),
        onRestart: vi.fn<() => void>(),
        idleMs: 50
    });

    await server.listen();
});

afterEach(async () => {

    await server.close();
});

describe("the server, as a phone session gets it", () => {

    it("answers an API call through the server's own address, with the key", async () => {

        const host = serverRelayHost(server, () => "SJ-DESKTOP");
        const answer = await host.call("/api/chats", {});

        expect(answer.status).toBe(200);
        expect(answer.body).toHaveProperty("chats");
        expect(host.name()).toBe("SJ-DESKTOP");
    });

    it("opens a live view that draws a chat, and sends into it", async () => {

        const chatId = "c" + "1".repeat(31);
        const folder = temporaryFolder();

        writeSession(chatId, { folders: [folder], scratch: false });

        const host = serverRelayHost(server);
        const events: Record<string, unknown>[] = [];
        let ended = 0;

        const close = host.openView("relay-0123456789abcdef01234567", chatId, data => events.push(data as Record<string, unknown>), () => ended++);

        expect(events[0]).toMatchObject({ type: "eesha.hello", view: "relay-0123456789abcdef01234567" });
        expect(server.tabs.has("relay-0123456789abcdef01234567")).toBe(true);

        const sent = await host.call("/api/chat", { view: "relay-0123456789abcdef01234567", message: { type: "send", text: "hello from the phone" } });

        expect(sent.status).toBe(200);
        expect(made.at(-1)!.received).toContainEqual({ type: "send", text: "hello from the phone" });

        close();

        expect(server.tabs.has("relay-0123456789abcdef01234567")).toBe(false);
        expect(ended).toBe(0);
    });

    it("says so when the server ends the view", async () => {

        const host = serverRelayHost(server);
        let ended = 0;

        host.openView("relay-aaaaaaaaaaaaaaaaaaaaaaaa", undefined, () => undefined, () => ended++);

        await server.close();

        expect(ended).toBe(1);
    });

    it("starts a session only in one of the workspaces' folders", async () => {

        const folder = temporaryFolder();

        await saveWorkspace(server.store, { name: "api", folders: [folder] });

        const host = serverRelayHost(server);

        expect((await host.call("/api/session", { folder: temporaryFolder() })).status).toBe(403);
        expect((await host.call("/api/session", { folders: [folder] })).status).toBe(403);
        expect((await host.call("/api/session", { folder, text: "x" })).status).toBe(403);

        const made = await host.call("/api/session", { folder });

        expect(made.status).toBe(200);
        expect(made.body).toHaveProperty("chatId");
    });
});
