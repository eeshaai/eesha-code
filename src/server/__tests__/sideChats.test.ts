// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { describe, expect, it } from "vitest";

import { AgentSessions } from "../../core/agent";
import { AnswerBook } from "../../core/agent/permissions";
import type { GateCall } from "../../core/agent/permissions/gate";
import { createJail } from "../../core/agent/providers/pathJail";
import { type KiroMessage, turnEndOf } from "../../core/agent/providers/kiroSessions";
import { eventsRoot } from "../../core/events/eventFile";
import type { RunEvent } from "../../core/events/runEvents";
import type { ChatController } from "../../chat/ChatController";
import { Connectors } from "../connectors/base/Connectors";
import { SIGN_IN_CONNECTORS } from "../connectors/list";
import { memoryConnector } from "../memory/connector";
import { sideMessage } from "../eeshaServer/sideRoutes";
import { FileStore } from "../fileStore";
import { Memory } from "../memory/Memory";
import { MemoryStore } from "../memory/memoryStore";
import type { HostServer } from "../ServerChatHost";
import { readSession, sessionIds, writeSession } from "../sessions";
import { SIDE_NOTE, SideChatHost } from "../SideChatHost";
import { firstHeld, readSides, type SavedSideChat, sideDir, sideEventFiles, sideEventsPath, sideOfChat, writeSides } from "../sideChats";

/*
 * Side chats: where the copy is cut, what is saved, and what the agent may do
 * in one.
 */

function temporaryFolder(): string {

    return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "eesha-side-")));
}

const side = (chatId: string, index: number, part?: number): SavedSideChat =>
    ({ chatId, index, ...(part !== undefined ? { part } : {}), text: `message ${index}`, at: 1, provider: "kiro" });

describe("where the copy ends", () => {

    const said = (messageId: string, text: string): KiroMessage => ({ role: "user", text, messageId });
    const answered = (text: string): KiroMessage => ({ role: "agent", text, messageId: `a-${text}` });

    const talk = [said("u1", "first"), answered("one"), said("u2", "second"), answered("two"), said("steer-9", "and this"), answered("three"), said("u3", "third"), answered("four")];

    it("is the clicked message's own turn", () => {

        expect(turnEndOf(talk, ["first", "second", "and this", "third"], 0)).toBe("u1");
        expect(turnEndOf(talk, ["third"], 0)).toBe("u3");
    });

    it("takes in what was sent while that turn ran", () => {

        expect(turnEndOf(talk, ["second", "and this", "third"], 0)).toBe("steer-9");
        expect(turnEndOf(talk, ["and this", "third"], 0)).toBe("steer-9");
    });

    it("finds an earlier message when Kiro has not saved the running turn's yet", () => {

        expect(turnEndOf(talk, ["third", "running now"], 1)).toBe("u3");
        expect(turnEndOf([...talk, said("u4", "running now")], ["third", "running now"], 1)).toBe("u3");
    });

    it("is nothing for a message that is not there any more", () => {

        expect(turnEndOf(talk, ["compacted away", "first", "second", "and this", "third"], 0)).toBeUndefined();
        expect(turnEndOf([], ["first"], 0)).toBeUndefined();
    });
});

describe("the saved side chats", () => {

    it("are kept in the order of their messages, and found by their own id", () => {

        writeSides("main-a", [side("side-3", 2), side("side-2", 0, 1), side("side-1", 0)]);

        expect(readSides("main-a").map(one => one.chatId)).toEqual(["side-1", "side-2", "side-3"]);
        expect(sideOfChat("side-2")).toEqual({ mainId: "main-a", side: side("side-2", 0, 1) });
        expect(sideOfChat("main-a")).toBeUndefined();
        expect(sideEventFiles()).toContain(sideEventsPath("main-a", "side-3"));
    });

    it("leave nothing behind when the last one goes", () => {

        writeSides("main-b", [side("side-b", 0)]);

        const events = sideEventsPath("main-b", "side-b");

        fs.mkdirSync(path.dirname(events), { recursive: true });
        fs.writeFileSync(events, "");

        writeSides("main-b", []);

        expect(fs.existsSync(sideDir("main-b"))).toBe(false);
        expect(fs.existsSync(eventsRoot(sideDir("main-b")))).toBe(false);
        expect(readSides("main-b")).toEqual([]);
    });

    it("skip what cannot be read", () => {

        fs.mkdirSync(sideDir("main-c"), { recursive: true });
        fs.writeFileSync(path.join(sideDir("main-c"), "side.json"), JSON.stringify({ chats: [side("side-c", 0), { chatId: "../x", index: 0 }, null, 4] }));

        expect(readSides("main-c").map(one => one.chatId)).toEqual(["side-c"]);
        expect(readSides("../main-c")).toEqual([]);
    });
});

describe("the first message a side chat can start from", () => {

    const prompt = { kind: "prompt", ownerId: "chat", at: 1, text: "x" } as RunEvent;
    const handover = { kind: "handover", ownerId: "chat", at: 1 } as RunEvent;

    it("is the first one, or the first after the newest handover", () => {

        expect(firstHeld([prompt, prompt])).toBe(0);
        expect(firstHeld([prompt, handover, prompt, prompt, handover])).toBe(3);
    });
});

describe("a side chat's host", () => {

    function setUp() {

        const folder = temporaryFolder();
        const changed: string[] = [];

        const memory = new Memory({ store: new MemoryStore(":memory:"), readChoices: () => ({ access: "off", askOnSave: false, claudeMemoryOff: false }) });

        const server = {
            store: new FileStore(path.join(temporaryFolder(), "state.json")),
            sessions: new AgentSessions(),
            answers: new AnswerBook(path.join(temporaryFolder(), "permissions.json")),
            connectors: new Connectors({ list: [...SIGN_IN_CONNECTORS, memoryConnector(memory)], folders: () => [], onSignIn: () => undefined, readConfig: () => ({}) }),
            memory,
            sideChanged: (mainId: string) => { changed.push(mainId); }
        } as unknown as HostServer;

        writeSession("main-host", { folders: [folder], scratch: false });

        const store = new FileStore(path.join(temporaryFolder(), "side-state.json"));
        const host = new SideChatHost(server, "main-host", side("side-host", 0), readSession("main-host")!, store);

        let letGo = 0;

        host.bind({ chatId: "side-host", letGo: async () => { letGo++; } } as unknown as ChatController);

        return { host, store, folder, changed, letGo: () => letGo };
    }

    it("works in the session's folders and saves nothing as a session", async () => {

        const { host, store, folder, changed } = setUp();
        const before = sessionIds();

        expect(host.folders()).toEqual([folder]);
        expect(host.store).toBe(store);
        expect(host.historyKey()).toBe(sideDir("main-host"));
        expect(host.changeFolders()).toEqual([]);

        await host.changed({} as ChatController);
        host.setFolders([temporaryFolder()]);

        expect(host.folders()).toEqual([folder]);
        expect(sessionIds()).toEqual(before);
        expect(changed).toEqual(["main-host"]);
    });

    it("only reads: a command, an edit, a connector and an unknown tool are refused with no card", () => {

        const { host, folder } = setUp();
        const gate = host.gate("kiro", folder)!;
        const jail = createJail(folder);

        expect(gate.readOnly).toBe(true);
        expect(gate.decide({ tool: "read", what: "read", paths: [path.join(folder, "a.ts")], writes: false }, jail).verdict).toBe("allow");

        for (const call of [
            { tool: "shell", what: "command", command: "ls" },
            { tool: "write", what: "edit", paths: [path.join(folder, "a.ts")], writes: true },
            { tool: "mcp", what: "mcp", server: "ado", mcpTool: "make", writes: true },
            { tool: "?", what: "unknown" }
        ] satisfies GateCall[])
            expect(gate.decide(call, jail)).toMatchObject({ verdict: "deny", note: "refused: a side chat only reads" });

        // Outside the session's folders not even a read.
        expect(gate.decide({ tool: "read", what: "read", paths: [path.join(temporaryFolder(), "a.ts")], writes: false }, jail).verdict).toBe("deny");
    });

    it("tells the agent it is a side chat", () => {

        expect(setUp().host.systemInstructions("kiro")).toContain(SIDE_NOTE);
    });

    it("takes the session's new folders before a message, and opens the conversation again", async () => {

        const { host, folder, letGo } = setUp();

        expect(await host.beforeTurn("kiro")).toBeUndefined();
        expect(letGo()).toBe(0);

        const more = temporaryFolder();

        writeSession("main-host", { folders: [folder, more], scratch: false });

        expect(await host.beforeTurn("kiro")).toBeUndefined();
        expect(host.folders()).toEqual([folder, more]);
        expect(letGo()).toBe(1);
    });
});

describe("what a side chat's page may send", () => {

    it("is messages and a model, never another runtime or a writing mode", () => {

        expect(sideMessage("kiro", { type: "send", text: "why?" })).toEqual({ type: "send", text: "why?" });
        expect(sideMessage("kiro", { type: "setAiChoice", pick: { provider: "claude", model: "haiku", mode: "vibe" } }))
            .toEqual({ type: "setAiChoice", pick: { provider: "kiro", model: "haiku", mode: "plan" } });

        // Claude's own Plan mode would make it write a plan.
        expect(sideMessage("claude", { type: "setAiChoice", pick: { provider: "kiro", mode: "plan" } }))
            .toEqual({ type: "setAiChoice", pick: { provider: "claude", mode: "default" } });

        for (const type of ["newChat", "compact", "handover", "goBack", "goBackCheck", "undoFiles", "setPermissionLevel", "deleteChat", "openChat"])
            expect(sideMessage("kiro", { type } as never)).toBeUndefined();
    });
});
