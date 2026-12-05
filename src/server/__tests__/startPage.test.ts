// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { type ChatRow, folderKey } from "../protocol";
import { chatFolder, chatPlace, chatTip, defaultsText, lastChat, recentList, startFolders, stateWord, waitingChats } from "../../web/startView";

const chat = (chatId: string, at: number, more: Partial<ChatRow> = {}): ChatRow => ({ chatId, title: chatId, at, folders: [], working: false, ...more });

describe("start page", () => {

    it("lists the waiting sessions newest first", () => {

        const chats = [chat("a", 1, { waiting: "Run it?" }), chat("b", 3), chat("c", 2, { waiting: "Delete?" })];

        expect(waitingChats(chats).map(one => one.chatId)).toEqual(["c", "a"]);
    });

    it("shows the newest sessions, leaves out archived ones, keeps pinned ones", () => {

        const chats = [chat("a", 1), chat("b", 4, { mark: "archived" }), chat("c", 3, { mark: "pinned" }), chat("d", 2)];

        expect(recentList(chats).map(one => one.chatId)).toEqual(["c", "d", "a"]);
        expect(recentList(chats, 1).map(one => one.chatId)).toEqual(["c"]);
        expect(lastChat(chats)?.chatId).toBe("c");
        expect(lastChat([])).toBeUndefined();
    });

    it("leaves the phase chats nobody typed in out of the recent sessions", () => {

        const chats = [chat("wave", 3, { spec: { spec: "login", phase: "implement@wave:1" } }), chat("design", 2, { spec: { spec: "login", phase: "design" }, typed: true }), chat("a", 1)];

        expect(recentList(chats).map(one => one.chatId)).toEqual(["design", "a"]);
        expect(lastChat(chats)?.chatId).toBe("design");
    });

    it("names a session's folder by its alias, its name, or No folder", () => {

        const aliases = new Map([["d:\\api", "Backend"]]);

        expect(chatFolder(chat("a", 1, { folders: ["D:\\api"] }), aliases)).toBe("Backend");
        expect(chatFolder(chat("a", 1, { folders: ["C:\\work\\web"] }), aliases)).toBe("web");
        expect(chatFolder(chat("a", 1))).toBe("No workspace");
    });

    it("names a session's workspace, or No workspace - never a folder's name for a session in no workspace", () => {

        const workspaces = [{ name: "Billing", folders: ["D:\\app"] }, { id: "12", name: "12 Login", folders: ["D:\\app"] }];

        expect(chatPlace(chat("a", 1, { workspace: "12", folders: ["D:\\app"] }), workspaces)).toBe("12 Login");
        expect(chatPlace(chat("a", 1, { workspace: folderKey("D:\\app"), folders: ["D:\\app"] }), workspaces)).toBe("Billing");
        expect(chatPlace(chat("a", 1, { folders: ["C:\\work\\subagent-demo"] }), workspaces)).toBe("No workspace");
        expect(chatPlace(chat("a", 1, { workspace: "gone", folders: ["D:\\app"] }), workspaces)).toBe("No workspace");
    });

    it("puts the full title and every folder in a session row's hover text", () => {

        expect(chatTip(chat("Fix the login", 1, { folders: ["D:\\api", "D:\\web"] }))).toBe("Fix the login\nD:\\api\nD:\\web");
        expect(chatTip(chat("hi", 1))).toBe("hi");
    });

    it("says waiting before working", () => {

        expect(stateWord({ working: true, waiting: "?" })).toBe("waiting");
        expect(stateWord({ working: true })).toBe("working");
        expect(stateWord({ working: false })).toBeUndefined();
    });

    it("lists every workspace's main folder with its sessions counted, and no folder of a session in no workspace", () => {

        const chats = [
            chat("a", 1, { folders: ["D:\\api"], workspace: folderKey("D:\\api") }),
            chat("b", 2, { folders: ["D:\\api"], workspace: folderKey("D:\\api"), mark: "archived" }),
            chat("loose", 2, { folders: ["D:\\tools"] }),
            chat("c", 3)
        ];

        const folders = startFolders(chats, [{ name: "api", folders: ["D:\\api"] }, { name: "web", folders: ["D:\\web"] }]);

        expect(folders.map(one => [one.label, one.count])).toEqual([["api", 2], ["web", 0]]);
    });

    it("shows a workspace's runtime and model only when it has them", () => {

        const saved = [{ name: "api", folders: ["D:\\api"], runtime: "Claude", model: "Sonnet 5.5" }, { name: "web", folders: ["D:\\web"] }];

        expect(defaultsText("d:/api", saved)).toBe("Claude · Sonnet 5.5");
        expect(defaultsText("D:\\web", saved)).toBeUndefined();
        expect(defaultsText(undefined, saved)).toBeUndefined();
    });
});

describe("a folder with more than one workspace", () => {

    it("lists the folder once by its newest workspace, counts all their sessions, and leaves archived ones out", () => {

        const api = "D:\\api";
        const chats = [chat("a", 1, { folders: [api], workspace: folderKey(api) }), chat("b", 2, { folders: [api], workspace: "d:\\api::b" })];
        const first = { name: "12 Login page", folders: [api], created: 1 };
        const second = { id: "d:\\api::b", name: "13 Logout", folders: [api], created: 2 };

        expect(startFolders(chats, [first, second])).toEqual([{ path: api, label: "13 Logout", count: 2 }]);
        expect(startFolders(chats, [first, { ...second, archived: true as const }])).toEqual([{ path: api, label: "12 Login page", count: 1 }]);
        expect(defaultsText(api, [{ ...first, runtime: "claude" }, { ...second, runtime: "kiro" }])).toBe("kiro");
    });
});
