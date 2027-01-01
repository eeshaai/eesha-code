// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../chat/turnSnapshot", () => ({ contentAt: vi.fn() }));

// Never start the system's real opener (Explorer, Finder) from a test.
vi.mock("../../core/process/openWithSystem", async importActual => ({
    ...await importActual<typeof import("../../core/process/openWithSystem")>(),
    openWithSystem: vi.fn(() => true),
    openFolder: vi.fn(() => true),
    showInFolder: vi.fn(() => true)
}));

import { AgentSessions } from "../../core/agent";
import { AnswerBook } from "../../core/agent/permissions";
import type { ChatController } from "../../chat/ChatController";
import { contentAt } from "../../chat/turnSnapshot";
import { openFolder, openWithSystem, showInFolder } from "../../core/process/openWithSystem";
import { insteadOfNote } from "../connectors/base/Connectors";
import { Connectors } from "../connectors/base/Connectors";
import { SIGN_IN_CONNECTORS } from "../connectors/list";
import { jobsConnector } from "../background/connector";
import { designConnector } from "../design/connector";
import { designNote } from "../design/guide";
import { memoryConnector } from "../memory/connector";
import { connector, type ConnectorsConfig } from "./connectorKit";
import type { Background } from "../background/Background";
import { APP_INSTRUCTIONS, BACKGROUND_NOTE, KIRO_PLACE, NO_FOLDER_NOTE } from "../instructions";
import { HOST_ASK_SYSTEM_PROMPT } from "../../core/agent/providers/askTool";
import { createJail } from "../../core/agent/providers/pathJail";
import { writeLevel } from "../../chat/permissionLevels";
import { sessionDirectories } from "../serverChatHost/sessionSetup";
import { openInApp, showFileInFolder } from "../serverChatHost/files";
import { claudeMemoryFolders } from "../memory/claudeMemory";
import { Memory } from "../memory/Memory";
import { MemoryStore } from "../memory/memoryStore";
import { designVersions } from "../designVersions";
import { ServerChatHost, HostServer, readShown } from "../ServerChatHost";
import { FileStore } from "../fileStore";
import { eeshaPath } from "../paths";
import { folderKey, KEEP_FOLDER, type MemoryChoices, type PromptRequest, type ToPage } from "../protocol";
import { readSession, writeSession } from "../sessions";
import { saveWorkspace } from "../workspaces";

/*
 * One chat's host in Eesha Code: what the chat asks of the program around
 * it, answered with files and page messages. The server is a stand-in
 * that records what was sent to the page.
 */

const contentAtMock = vi.mocked(contentAt);

function temporaryFolder(): string {

    return fs.mkdtempSync(path.join(os.tmpdir(), "eesha-host-"));
}

/** Memory is off unless a test turns it on, so the tests of other things see none of it. */
const MEMORY_OFF: MemoryChoices = { access: "off", askOnSave: false, use: {} };

function setUp(folders: string[], chatId = "chat-1", answer?: string, scratch = false, memoryChoices: MemoryChoices = MEMORY_OFF, workspace?: string) {

    const sent: ToPage[] = [];
    const asked: PromptRequest[] = [];
    const changed: string[] = [];
    const kept: string[] = [];

    /** The workspace pages a deleted chat's tab was sent to. */
    const leftFor: string[] = [];

    const memory = new Memory({ store: new MemoryStore(":memory:"), readChoices: () => memoryChoices });

    const server: HostServer = {
        store: new FileStore(path.join(temporaryFolder(), "state.json")),
        sessions: new AgentSessions(),
        answers: new AnswerBook(path.join(temporaryFolder(), "permissions.json")),
        workerPath: "unused",
        logPlace: "the log",
        connectors: new Connectors({ list: [...SIGN_IN_CONNECTORS, memoryConnector(memory), designConnector({ titles: () => new Map() })], folders: () => [], onSignIn: () => undefined, readConfig: () => ({ memory: { enabled: memoryChoices.access !== "off" } }) }),
        memory,
        cliPath: "unused",
        chatProof: () => "unused",
        toPage: (_chat, message) => { sent.push(message); },
        ask: async (_chat, prompt) => { asked.push(prompt); return answer; },
        shown: () => true,
        offer: async () => false,
        toAll: message => { sent.push(message); },
        holder: () => undefined,
        chatChanged: chat => { changed.push(chat.chatId); },
        renamed: () => undefined,
        chatDeleted: () => undefined,
        toWorkspacePage: (_chat, workspace) => { leftFor.push(workspace); },
        keepFolder: async folder => { kept.push(folder); },
        notify: () => undefined,
        phaseOwner: () => undefined,
        evalChanged: () => undefined,
        sideChanged: () => undefined,
        sideWentBack: () => undefined,
        sideGoBackNote: () => undefined
    };

    const host = new ServerChatHost(server, { folders, scratch, ...(workspace ? { workspace } : {}) });
    const chat = { chatId, reveal: vi.fn(), postMade: vi.fn() } as unknown as ChatController;

    host.bind(chat);

    return { host, chat, sent, asked, changed, kept, leftFor, server };
}

beforeEach(() => contentAtMock.mockReset());

/** What chat-1 is told about designs. */
const designs = (onlyPlace = false) => designNote(eeshaPath("sessions", "chat-1-artifacts"), onlyPlace);

describe("the chat on screen deleted", () => {

    it("sends its tab to the page of the workspace it is in", () => {

        const { host, leftFor } = setUp([temporaryFolder()], "chat-1", undefined, false, MEMORY_OFF, "ws-key");

        host.leaveDeleted();

        expect(leftFor).toEqual(["ws-key"]);
    });

    it("in no workspace, sends the tab nowhere - a new chat takes its place", () => {

        const { host, leftFor } = setUp([temporaryFolder()]);

        host.leaveDeleted();

        expect(leftFor).toEqual([]);
    });
});

describe("a copy made by going back", () => {

    it("gets the same folders, and works in the scratch folder of the chat it was copied from", async () => {

        const work = temporaryFolder();

        writeSession("chat-1", { folders: [work], scratch: true });

        const { host, chat } = setUp([work], "chat-1", undefined, true);

        host.copied("chat-1", "chat-copy");

        expect(readSession("chat-copy")).toEqual({ folders: [work], scratch: true, scratchOf: "chat-1" });

        // Opened later: its runtime conversation is under chat-1's scratch folder.
        (chat as { chatId: string }).chatId = "chat-copy";

        await host.changed(chat);

        expect(host.scratchFolder()).toBe(eeshaPath("scratch", "chat-1"));
        expect(host.workspace()).toBe(eeshaPath("scratch", "chat-1"));

        // A folder change keeps it there.
        host.setFolders([work]);

        expect(readSession("chat-copy")).toEqual({ folders: [work], scratch: true, scratchOf: "chat-1" });
    });

    it("of a copy, points at the first chat's scratch folder still", () => {

        writeSession("chat-copy", { folders: [], scratch: false, scratchOf: "chat-1" });

        const { host } = setUp([], "chat-copy");

        host.copied("chat-copy", "chat-copy-2");

        expect(readSession("chat-copy-2")).toEqual({ folders: [], scratch: false, scratchOf: "chat-1" });
    });
});

describe("folders", () => {

    it("works in the first folder and offers every folder to steering", () => {

        const [work, extra] = [temporaryFolder(), temporaryFolder()];

        const { host } = setUp([work, extra]);

        expect(host.workspace()).toBe(work);
        expect(host.folders()).toEqual([work, extra]);
        expect(host.historyKey()).toBeUndefined();
        expect(host.ai.workspaceFolder()).toBeUndefined();
        expect(host.scratchFolder()).toBe(eeshaPath("scratch", "chat-1"));
    });

    it("saves a folder change under the chat's id", () => {

        const [work, extra] = [temporaryFolder(), temporaryFolder()];

        const { host } = setUp([work]);

        host.setFolders([work, extra]);

        expect(host.folders()).toEqual([work, extra]);
        expect(readSession("chat-1")).toEqual({ folders: [work, extra], scratch: false });
    });

    it("gives a new chat no folder, and a chat opened again its own", async () => {

        const [work, old] = [temporaryFolder(), temporaryFolder()];

        const { host, chat, changed } = setUp([work], "chat-new");

        await host.changed(chat);

        expect(readSession("chat-new")).toEqual({ folders: [], scratch: false });
        expect(host.inScratch()).toBe(true);
        expect(changed).toEqual(["chat-new"]);

        writeSession("chat-old", { folders: [old], scratch: false });

        (chat as { chatId: string }).chatId = "chat-old";

        await host.changed(chat);

        expect(host.folders()).toEqual([old]);
        expect(host.inScratch()).toBe(false);
    });

    it("works in the scratch folder with no folder, made on the spot, and lists nothing from it", () => {

        const { host } = setUp([], "chat-bare");

        const scratch = eeshaPath("scratch", "chat-bare");

        expect(host.inScratch()).toBe(true);
        expect(host.workspace()).toBe(scratch);
        expect(fs.existsSync(scratch)).toBe(true);
        expect(host.folders()).toEqual([scratch]);
        expect(host.userFolders()).toEqual([]);
        expect(host.changeFolders()).toEqual([]);
    });

    it("stays in scratch once pinned there, with folders added later as extras whose changes are listed", () => {

        const extra = temporaryFolder();

        const { host } = setUp([], "chat-pinned");

        host.setFolders([extra], true);

        const scratch = eeshaPath("scratch", "chat-pinned");

        expect(host.workspace()).toBe(scratch);
        expect(host.folders()).toEqual([scratch, extra]);
        expect(host.userFolders()).toEqual([extra]);
        expect(host.changeFolders()).toEqual([extra]);
        expect(readSession("chat-pinned")).toEqual({ folders: [extra], scratch: true });
    });

    it("leaves scratch for the first folder picked while it is not pinned", () => {

        const work = temporaryFolder();

        const { host } = setUp([], "chat-free");

        host.setFolders([work]);

        expect(host.inScratch()).toBe(false);
        expect(host.workspace()).toBe(work);
        expect(host.changeFolders()).toEqual([work]);
    });
});

describe("files", () => {

    it("shows a file inside the chat's folders", () => {

        const work = temporaryFolder();

        fs.writeFileSync(path.join(work, "a.txt"), "hello");

        const { host, sent } = setUp([work]);

        host.openFile("a.txt");

        expect(sent).toEqual([{ type: "eesha.file", path: path.join(work, "a.txt"), text: "hello" }]);
    });

    it("has the tab say so for a file inside the chat's folders that is not text", () => {

        const work = temporaryFolder();

        fs.writeFileSync(path.join(work, "image.bin"), Buffer.from([1, 0, 2]));

        const { host, sent } = setUp([work]);

        host.openFile("image.bin");

        expect(sent).toEqual([{ type: "eesha.file", path: path.join(work, "image.bin"), asks: true }]);
    });

    it("hands a file outside the chat's folders to the system, and shows nothing of it in the page", () => {

        const [work, elsewhere] = [temporaryFolder(), temporaryFolder()];
        const outside = path.join(elsewhere, "notes.txt");

        fs.writeFileSync(outside, "not read");

        const { host, sent } = setUp([work]);

        vi.mocked(openWithSystem).mockClear();

        host.openFile(outside);

        expect(openWithSystem).toHaveBeenCalledWith(outside, expect.any(Function));
        expect(sent).toEqual([]);
    });

    it("never hands a program or script outside the folders to the system: its tab asks first", () => {

        const [work, elsewhere] = [temporaryFolder(), temporaryFolder()];

        for (const name of ["setup.exe", "run.ps1", "go.bat", "tool.js"])
            fs.writeFileSync(path.join(elsewhere, name), "x");

        const { host, sent } = setUp([work]);

        vi.mocked(openWithSystem).mockClear();

        for (const name of ["setup.exe", "run.ps1", "go.bat", "tool.js"])
            host.openFile(path.join(elsewhere, name));

        expect(openWithSystem).not.toHaveBeenCalled();
        expect(sent).toHaveLength(4);
        for (const message of sent)
            expect(message).toEqual({ type: "eesha.file", path: expect.any(String), asks: true });
    });

    it("has the tab ask first for a file over 2 MB, and offers its own app for one over 10 MB", () => {

        const work = temporaryFolder();
        const [large, huge] = [path.join(work, "large.txt"), path.join(work, "huge.txt")];

        fs.writeFileSync(large, "a".repeat(3 * 1024 * 1024));
        fs.writeFileSync(huge, "a".repeat(11 * 1024 * 1024));

        const { host, sent } = setUp([work]);

        host.openFile(large);
        host.openFile(huge);

        expect(sent[0]).toEqual({ type: "eesha.file", path: large, asks: true });
        expect(sent[1]).toEqual({ type: "eesha.file", path: huge, asks: true });

        expect(readShown(large)).toEqual({ problem: "This file is large (3.0 MB), so the page may be slow with it.", large: true });
        expect((readShown(large, true) as { text: string }).text).toHaveLength(3 * 1024 * 1024);
        expect(readShown(huge, true)).toEqual({ problem: "Too large to show here (11.0 MB).", unshown: true, app: true });
    });

    it("offers a picture's own app, opens it there, and never does either for a program", () => {

        const work = temporaryFolder();
        const [picture, program] = [path.join(work, "a.png"), path.join(work, "a.exe")];

        for (const file of [picture, program])
            fs.writeFileSync(file, Buffer.from([1, 0, 2]));

        const { host, sent } = setUp([work]);

        vi.mocked(openWithSystem).mockClear();

        host.openFile(picture);

        expect(sent).toEqual([{ type: "eesha.file", path: picture, asks: true }]);
        expect(readShown(picture)).toHaveProperty("app", true);
        expect(readShown(program)).toEqual({ problem: "Not a text file, so it cannot be shown here.", unshown: true });

        // A program is still shown in its folder.
        host.openFile(program);

        expect(sent[1]).toEqual({ type: "eesha.file", path: program, asks: true });
        expect(showFileInFolder(program)).toEqual({ ok: true });
        expect(showInFolder).toHaveBeenCalledWith(program, expect.any(Function));
        expect(showFileInFolder(path.join(work, "gone.exe"))).toHaveProperty("problem");

        expect(openInApp(program)).toHaveProperty("problem");
        expect(openInApp(work)).toEqual({ problem: "Not a file." });
        expect(openInApp("a.png")).toEqual({ problem: "Not a full file path." });
        expect(openWithSystem).not.toHaveBeenCalled();

        expect(openInApp(picture)).toEqual({ ok: true });
        expect(openWithSystem).toHaveBeenCalledWith(picture, expect.any(Function));
    });

    it("shows a text file in ~/.eesha in the page, and opens a folder there or in the workspace in Explorer", () => {

        const work = temporaryFolder();
        const { host, sent } = setUp([work]);
        const folder = eeshaPath("shown-test");
        const script = path.join(folder, "hook.ps1");

        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(script, "echo hi");

        vi.mocked(openWithSystem).mockClear();

        host.openFile(script);

        expect(openWithSystem).not.toHaveBeenCalled();
        expect(sent).toEqual([{ type: "eesha.file", path: script, text: "echo hi" }]);

        host.openFile(folder);

        fs.mkdirSync(path.join(work, "src"));
        host.openFile("src");

        expect(openFolder).toHaveBeenCalledWith(folder, expect.any(Function));
        expect(openFolder).toHaveBeenCalledWith(path.join(work, "src"), expect.any(Function));
        expect(openWithSystem).not.toHaveBeenCalled();
        expect(sent).toHaveLength(1);
    });

    it("finds a relative path in the chat's other folders and in its artifacts folder, the first folder first", () => {

        const [work, other] = [temporaryFolder(), temporaryFolder()];
        const { host, sent } = setUp([work, other], "chat-links");
        const artifacts = host.artifactsFolder()!;

        fs.mkdirSync(path.join(artifacts, "notes"), { recursive: true });
        fs.writeFileSync(path.join(work, "both.md"), "first");
        fs.writeFileSync(path.join(other, "both.md"), "second");
        fs.writeFileSync(path.join(other, "only.md"), "other");
        fs.writeFileSync(path.join(artifacts, "notes", "plan.md"), "plan");
        fs.writeFileSync(path.join(artifacts, "login.html"), "<p>x</p>");

        host.openFile("both.md");
        host.openFile("only.md");
        host.openFile("notes/plan.md");
        host.openFile(path.join(artifacts, "notes", "plan.md").replace(/\\/g, "/"));
        host.openFile("login.html");

        expect(sent).toEqual([
            { type: "eesha.file", path: path.join(work, "both.md"), text: "first" },
            { type: "eesha.file", path: path.join(other, "only.md"), text: "other" },
            { type: "eesha.file", path: path.join(artifacts, "notes", "plan.md"), text: "plan" },
            { type: "eesha.file", path: path.join(artifacts, "notes", "plan.md"), text: "plan" },
            { type: "eesha.design", path: path.join(artifacts, "login.html"), show: true }
        ]);
    });

    it("says when a file outside the folders is not there", () => {

        const [work, elsewhere] = [temporaryFolder(), temporaryFolder()];
        const missing = path.join(elsewhere, "gone.txt");

        const { host, sent } = setUp([work]);

        vi.mocked(openWithSystem).mockClear();

        host.openFile(missing);

        expect(openWithSystem).not.toHaveBeenCalled();
        expect(sent).toEqual([{ type: "eesha.file", path: missing, problem: `Could not find ${missing}.` }]);
    });

    it("shows a file outside the chat's folders when the context window lists it, and lets the page read only that one again", () => {

        const [work, elsewhere] = [temporaryFolder(), temporaryFolder()];

        const steering = path.join(elsewhere, "tech.md");

        fs.writeFileSync(steering, "use tabs");
        fs.writeFileSync(path.join(elsewhere, "secret.txt"), "no");

        const { host, sent } = setUp([work]);

        expect(host.mayShow(steering)).toBe(false);

        host.openFile(steering, true);

        expect(sent).toEqual([{ type: "eesha.file", path: steering, text: "use tabs" }]);
        expect(host.mayShow(steering)).toBe(true);
        expect(host.mayShow(path.join(elsewhere, "secret.txt"))).toBe(false);
    });

    it("diffs a changed file: before the turn against now", async () => {

        const work = temporaryFolder();

        fs.writeFileSync(path.join(work, "a.txt"), "new");

        contentAtMock.mockResolvedValue(Buffer.from("old"));

        const { host, sent } = setUp([work]);

        await host.showDiff({ root: work, before: "t1", after: "t2" }, "a.txt", path.join(work, "a.txt"));

        expect(contentAtMock).toHaveBeenCalledWith(work, "t1", "a.txt");
        expect(sent).toEqual([{ type: "eesha.diff", path: "a.txt", before: "old", after: "new", from: { root: work, before: "t1", after: "t2", file: "a.txt" } }]);
    });

    it("names the repository in the diff's title when the chat has several folders", async () => {

        const [api, web] = [temporaryFolder(), temporaryFolder()];

        fs.writeFileSync(path.join(web, "w.ts"), "new");

        contentAtMock.mockResolvedValue(Buffer.from("old"));

        const { host, sent } = setUp([api, web]);

        await host.showDiff({ root: web, before: "t1", after: "t2" }, "w.ts", path.join(web, "w.ts"));

        expect(sent).toEqual([{ type: "eesha.diff", path: `${path.basename(web)}/w.ts`, before: "old", after: "new", from: { root: web, before: "t1", after: "t2", file: "w.ts" } }]);
    });

    it("diffs an added file with no before, and a deleted one with an empty after", async () => {

        const work = temporaryFolder();

        fs.writeFileSync(path.join(work, "added.txt"), "all new");

        contentAtMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce(Buffer.from("was here"));

        const { host, sent } = setUp([work]);

        await host.showDiff({ root: work, before: "t1", after: "t2" }, "added.txt", path.join(work, "added.txt"));
        await host.showDiff({ root: work, before: "t1", after: "t2" }, "gone.txt", path.join(work, "gone.txt"));

        expect(sent).toEqual([
            { type: "eesha.diff", path: "added.txt", after: "all new", from: { root: work, before: "t1", after: "t2", file: "added.txt" } },
            { type: "eesha.diff", path: "gone.txt", before: "was here", after: "", from: { root: work, before: "t1", after: "t2", file: "gone.txt" } }
        ]);
    });

    it("diffs what one turn did from its two snapshots, not from the file as it is now", async () => {

        const work = temporaryFolder();

        fs.writeFileSync(path.join(work, "a.txt"), "changed again later");

        contentAtMock.mockResolvedValueOnce(Buffer.from("old")).mockResolvedValueOnce(Buffer.from("new"));

        const { host, sent } = setUp([work]);

        await host.showTurnDiff({ root: work, before: "t1", after: "t2" }, "a.txt");

        expect(contentAtMock).toHaveBeenNthCalledWith(1, work, "t1", "a.txt");
        expect(contentAtMock).toHaveBeenNthCalledWith(2, work, "t2", "a.txt");
        expect(sent).toEqual([{ type: "eesha.diff", path: "a.txt", before: "old", after: "new", turn: true, from: { root: work, before: "t1", after: "t2", file: "a.txt" } }]);
    });

    it("sends every file for Review all in one message, each with what Undo needs", async () => {

        const work = temporaryFolder();

        fs.writeFileSync(path.join(work, "a.txt"), "new");
        fs.writeFileSync(path.join(work, "added.txt"), "all new");

        contentAtMock.mockResolvedValueOnce(Buffer.from("old")).mockResolvedValueOnce(undefined);

        const { host, sent } = setUp([work]);

        const changed = { root: work, before: "t1", after: "t2", files: [{ path: "a.txt", status: "modified" as const }, { path: "added.txt", status: "added" as const }] };

        await host.showReview([
            { changed, file: "a.txt", absolute: path.join(work, "a.txt") },
            { changed, file: "added.txt", absolute: path.join(work, "added.txt") }
        ]);

        expect(sent).toEqual([{
            type: "eesha.review",
            files: [
                { path: "a.txt", file: "a.txt", status: "modified", changed, before: "old", after: "new" },
                { path: "added.txt", file: "added.txt", status: "added", changed, after: "all new" }
            ]
        }]);
    });

    it("moves a file an undo removes into Eesha Code's trash, not out of existence", async () => {

        const work = temporaryFolder();
        const file = path.join(work, "added.txt");

        fs.writeFileSync(file, "keep me");

        const { host } = setUp([work]);

        await host.trash(file);

        expect(fs.existsSync(file)).toBe(false);

        const trashed = fs.readdirSync(eeshaPath("trash")).map(folder => path.join(eeshaPath("trash"), folder, "added.txt"));

        expect(trashed.some(one => fs.existsSync(one) && fs.readFileSync(one, "utf8") === "keep me")).toBe(true);
    });
});

describe("questions and notices", () => {

    it("confirms only when the page answers with the action", async () => {

        expect(await setUp([temporaryFolder()], "c", "Delete").host.confirm("Delete it?", "Delete")).toBe(true);
        expect(await setUp([temporaryFolder()], "c", undefined).host.confirm("Delete it?", "Delete")).toBe(false);
    });

    it("offers to keep a folder once, and keeps it when the box stays ticked", async () => {

        const { host, asked, kept } = setUp([temporaryFolder()], "c", `Delete${KEEP_FOLDER}`);

        host.keepOffer = { folder: "/work/api", label: "Keep 'api' in the list, with no sessions" };

        expect(await host.confirm("Delete it?", "Delete")).toBe(true);
        expect(asked[0]).toEqual({ kind: "confirm", text: "Delete it?", action: "Delete", keep: "Keep 'api' in the list, with no sessions" });
        expect(kept).toEqual(["/work/api"]);

        // Used up: the next question has no box.
        await host.confirm("Again?", "Delete");

        expect(asked[1]).toEqual({ kind: "confirm", text: "Again?", action: "Delete" });
    });

    it("keeps no folder when the box is unticked or the question is backed out of", async () => {

        for (const answer of ["Delete", undefined]) {

            const { host, kept } = setUp([temporaryFolder()], "c", answer);

            host.keepOffer = { folder: "/work/api", label: "Keep" };

            expect(await host.confirm("Delete it?", "Delete")).toBe(answer === "Delete");
            expect(kept).toEqual([]);
        }
    });

    it("asks for text as the page's question", async () => {

        const { host, asked } = setUp([temporaryFolder()], "c", "New name");

        expect(await host.askText({ title: "Rename chat", value: "Old", prompt: "Name?" })).toBe("New name");
        expect(asked).toEqual([{ kind: "text", title: "Rename chat", value: "Old", text: "Name?" }]);
    });

    it("tells every tab when a chat with no tab waits for an answer", () => {

        const { host, sent } = setUp([temporaryFolder()], "chat-9");

        host.announceAsk("chat 'Fix it'", "Allow?", undefined);

        expect(sent).toEqual([{ type: "eesha.attention", text: "The agent in chat 'Fix it' is waiting for an answer.", chatId: "chat-9" }]);
    });
});

describe("designs", () => {

    const write = (folder: string, name: string, text: string) => {

        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, name), text);

        return path.join(folder, name);
    };

    const call = (file: string) => ({ tool: "Write", what: "edit" as const, paths: [file], writes: true });

    it("a new or changed one is told to the page after a tool call or at the turn's end, and one there before is not", () => {

        const { host, sent } = setUp([temporaryFolder()], "chat-design");
        const folder = eeshaPath("sessions", "chat-design-artifacts");
        const old = write(folder, "old.html", "old");
        const gate = host.gate("claude", temporaryFolder())!;

        const login = write(folder, "login.html", "one");

        write(folder, "notes.md", "not a design");
        gate.afterTool!(call(login), "done");
        gate.afterTool!(call(login), "done");

        expect(sent).toEqual([{ type: "eesha.design", path: login }]);

        write(folder, "old.html", "changed by a command");
        host.turnOver();

        // The turn's end keeps a version of them, and those there before are the first one.
        expect(sent.slice(1)).toEqual([{ type: "eesha.design", path: old }, { type: "eesha.designKept", folder }]);
        expect(designVersions(old).map(({ kind, pages }) => [kind, pages.length])).toEqual([["start", 1], ["ai", 2]]);

        // The next message comes while the end of the last turn is not done yet, and a second one while its turn runs.
        const chat = host.chat as unknown as { busy: boolean };

        host.personSent("Make it smaller");
        write(folder, "login.html", "two");
        host.personSent("and blue");
        expect(designVersions(old).at(-1)).toMatchObject({ n: 3, kind: "ai", text: "Make it smaller" });

        write(folder, "login.html", "three");
        chat.busy = true;
        host.personSent("now");
        host.turnOver();
        expect(designVersions(old)).toHaveLength(3);

        chat.busy = false;
        host.turnOver();
        expect(designVersions(old).at(-1)).toMatchObject({ n: 4, kind: "ai", text: "and blue" });
    });

    it("every file in the folder is in the footer's list, sent again only when a file is new, changed or gone", () => {

        const { host, chat } = setUp([temporaryFolder()], "chat-files");
        const folder = eeshaPath("sessions", "chat-files-artifacts");
        const posted = vi.mocked(chat.postMade);

        // As the chat does: it asks for the files when it posts the list.
        posted.mockImplementation(() => { host.madeFiles(); });

        const gate = host.gate("claude", temporaryFolder())!;

        gate.afterTool!(call(folder), "done");
        expect(posted).not.toHaveBeenCalled();

        const notes = write(folder, "notes.md", "one");

        gate.afterTool!(call(notes), "done");
        gate.afterTool!(call(notes), "done");
        host.turnOver();
        expect(posted).toHaveBeenCalledTimes(1);
        expect(host.madeFiles()).toEqual([{ path: notes, name: "notes.md", at: fs.statSync(notes).mtimeMs }]);

        fs.rmSync(notes);
        host.turnOver();
        expect(posted).toHaveBeenCalledTimes(2);
        expect(host.madeFiles()).toEqual([]);
    });

    it("the agent may write one without a card at Manual, and nothing else", async () => {

        const work = temporaryFolder();
        const { host, server } = setUp([work], "chat-manual");

        await writeLevel(server.store, "claude", "manual");

        const gate = host.gate("claude", work)!;
        const jail = createJail(work, sessionDirectories(host));

        expect(gate.decide(call(path.join(eeshaPath("sessions", "chat-manual-artifacts"), "a.html")), jail).verdict).toBe("allow");
        expect(gate.decide(call(path.join(work, "a.html")), jail).verdict).toBe("ask");

        // The folder beside it, with every session's own file, stays closed, and so do the versions.
        expect(gate.decide(call(eeshaPath("sessions", "chat-manual.json")), jail).verdict).toBe("deny");
        expect(gate.decide(call(eeshaPath("design-versions", "chat-manual", "list.json")), jail).verdict).toBe("deny");
    });

    it("a link to one opens its tab, and a copy made by going back has the same folder", () => {

        writeSession("chat-copy", { folders: [], scratch: false, scratchOf: "chat-1" });

        const login = write(eeshaPath("sessions", "chat-1-artifacts"), "login.html", "one");
        const { host, sent, server } = setUp([temporaryFolder()]);

        host.openFile(login);
        expect(sent).toEqual([{ type: "eesha.design", path: login, show: true }]);

        const copy = new ServerChatHost(server, readSession("chat-copy")!);

        expect(copy.artifactsFolder()).toBe(host.artifactsFolder());
    });
});

describe("plugins", () => {

    it("builds the registry once per chat", () => {

        const { host } = setUp([temporaryFolder()]);

        expect(host.plugins()).toBe(host.plugins());
    });
});

describe("our own permission check", () => {

    it("hands the chat the server's saved answers, and removes one", () => {

        const work = temporaryFolder();

        const { host, server } = setUp([work]);

        const mine = server.answers.add({ kind: "command", pattern: "npm *", scope: "session", chatId: "chat-1", agent: "claude" })!;

        server.answers.add({ kind: "command", pattern: "ls", scope: "session", chatId: "chat-2", agent: "claude" });

        expect(host.permissions.saved("chat-1", work)).toEqual([mine]);
        expect(host.permissions.remove(mine.id)).toBe(true);
        expect(host.permissions.saved("chat-1", work)).toEqual([]);
    });

    it("a card's Add folder joins the chat's folder list, is saved, and the page is told - once", () => {

        const work = temporaryFolder();
        const other = temporaryFolder();

        const { host, changed } = setUp([work]);

        host.addFolderFromCard(other);
        host.addFolderFromCard(other);

        expect(host.userFolders()).toEqual([work, other]);
        expect(host.workspace()).toBe(work);
        expect(readSession("chat-1")).toEqual({ folders: [work, other], scratch: false });
        expect(changed).toEqual(["chat-1"]);
    });

    it("a chat working in its scratch folder stays there when a card adds a folder", () => {

        const other = temporaryFolder();

        const { host } = setUp([], "chat-s");

        host.addFolderFromCard(other);

        expect(host.workspace()).toBe(eeshaPath("scratch", "chat-s"));
        expect(readSession("chat-s")).toEqual({ folders: [other], scratch: true });
    });

    it("reopens the conversation when the turn ends, not before, and only once", async () => {

        const work = temporaryFolder();

        const { host, chat } = setUp([work]);

        const foldersChanged = vi.fn(async () => true);

        Object.assign(chat, { working: false, foldersChanged });

        host.addFolderFromCard(temporaryFolder());

        expect(foldersChanged).not.toHaveBeenCalled();

        await host.changed(chat);
        await host.changed(chat);

        expect(foldersChanged).toHaveBeenCalledTimes(1);
    });

    it("a copy made by going back keeps the chat's session answers", () => {

        const { host, server } = setUp([temporaryFolder()]);

        server.answers.add({ kind: "command", pattern: "git status", scope: "session", chatId: "chat-1", agent: "ghcp" });

        host.copied("chat-1", "chat-copy");

        expect(server.answers.applying("chat-copy", "").map(answer => answer.pattern)).toEqual(["git status"]);
    });
});

describe("what a new session is told", () => {

    const ADO_CONNECTED: ConnectorsConfig = {
        ado: {
            reach: [{ org: "contoso", project: "Web" }],
            sources: { workitems: "write", queries: "off", repos: "off", pulls: "off", builds: "off", releases: "off", wiki: "off", testplans: "off" }
        }
    };

    it("is Eesha Code's own text and where designs go in a chat with no files, no connector and memory off", () => {

        expect(setUp([temporaryFolder()]).host.systemInstructions("claude")).toBe(`${APP_INSTRUCTIONS}\n\n${designs()}`);
    });

    it("says nothing of designs once they are off, and lets the AI write in the artifacts folder only where there is a design already", () => {

        const work = temporaryFolder();
        const { server } = setUp([work]);
        let enabled = false;
        const connectors = new Connectors({ list: [designConnector({ titles: () => new Map() })], folders: () => [], onSignIn: () => undefined, readConfig: () => ({ design: { enabled } }) });

        const made = (chatId: string) => {

            const host = new ServerChatHost({ ...server, connectors }, { folders: [work], scratch: false });

            host.bind({ chatId, reveal: vi.fn() } as unknown as ChatController);

            return host;
        };

        const folder = eeshaPath("sessions", "had-designs-artifacts");

        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, "login.html"), "<p>hi</p>");

        expect(made("no-designs").artifactsFolder()).toBeUndefined();
        expect(made("had-designs").artifactsFolder()).toBe(folder);

        for (const chatId of ["no-designs", "had-designs"])
            expect(made(chatId).systemInstructions("claude"), chatId).toBe(APP_INSTRUCTIONS);

        enabled = true;

        expect(made("no-designs").artifactsFolder()).toBe(eeshaPath("sessions", "no-designs-artifacts"));
    });

    it("puts Eesha Code's own text and the connectors line in front of system.md", () => {

        const work = temporaryFolder();

        fs.mkdirSync(path.join(work, ".eesha"));
        fs.writeFileSync(path.join(work, ".eesha", "system.md"), "Be brief.");

        const { server } = setUp([work]);
        const connectors = new Connectors({ list: SIGN_IN_CONNECTORS, folders: () => [], onSignIn: () => undefined, readConfig: () => ADO_CONNECTED });
        const host = new ServerChatHost({ ...server, connectors }, { folders: [work], scratch: false });

        expect(host.systemInstructions("claude")).toBe(`${APP_INSTRUCTIONS}\n\n${insteadOfNote([connector("ado")])}\n\nBe brief.`);
    });

    it("says when to use background work only with it on, and never to an evaluation's variant", () => {

        const work = temporaryFolder();
        const { server } = setUp([work]);
        const jobs = jobsConnector({ tools: () => [{ name: "job_start" }] } as unknown as Background);
        const made = (enabled: boolean) => new ServerChatHost({
            ...server,
            connectors: new Connectors({ list: [jobs], folders: () => [], onSignIn: () => undefined, readConfig: () => ({ jobs: { enabled } }) })
        }, { folders: [work], scratch: false });

        const on = made(true);
        const off = made(false);
        const variant = made(true);

        vi.spyOn(variant, "unattended").mockReturnValue(true);

        expect(on.systemInstructions("claude")).toBe(`${APP_INSTRUCTIONS}\n\n${BACKGROUND_NOTE}`);
        expect(off.systemInstructions("claude")).toBe(APP_INSTRUCTIONS);
        expect(variant.systemInstructions("claude")).toBe(APP_INSTRUCTIONS);
    });

    it("tells a chat with no folder picked that it has no folder, and no chat with one", () => {

        expect(setUp([]).host.systemInstructions("claude")).toBe(`${APP_INSTRUCTIONS}\n\n${NO_FOLDER_NOTE}\n\n${designs(true)}`);
        expect(setUp([]).host.systemInstructions("kiro-cli")).toBe(`${KIRO_PLACE}\n\n${APP_INSTRUCTIONS}\n\n${HOST_ASK_SYSTEM_PROMPT}\n\n${NO_FOLDER_NOTE}\n\n${designs(true)}`);

        // A folder picked, or one added to a chat that started in scratch: it has a folder.
        expect(setUp([temporaryFolder()]).host.systemInstructions("claude")).not.toContain(NO_FOLDER_NOTE);
        expect(setUp([temporaryFolder()], "chat-1", undefined, true).host.systemInstructions("claude")).not.toContain(NO_FOLDER_NOTE);
    });

    it("tells a Kiro runtime first that it runs in Eesha Code, and no other runtime", () => {

        const { host } = setUp([temporaryFolder()]);

        expect(host.systemInstructions("kiro-cli")).toBe(`${KIRO_PLACE}\n\n${APP_INSTRUCTIONS}\n\n${HOST_ASK_SYSTEM_PROMPT}\n\n${designs()}`);
        expect(host.systemInstructions("Kiro-work")).toBe(`${KIRO_PLACE}\n\n${APP_INSTRUCTIONS}\n\n${HOST_ASK_SYSTEM_PROMPT}\n\n${designs()}`);
        expect(host.systemInstructions("claude")).not.toContain(KIRO_PLACE);
        expect(host.systemInstructions("copilot")).not.toContain(KIRO_PLACE);
        expect(host.systemInstructions("claude")).not.toContain(HOST_ASK_SYSTEM_PROMPT);
    });
});

describe("memory in a chat", () => {

    const ON: MemoryChoices = { access: "write", askOnSave: false, use: {} };

    /** A chat in a workspace on `work`, with memory on. */
    async function inWorkspace(work: string, answer?: string, choices: MemoryChoices = ON) {

        const made = setUp([work], "chat-1", answer, false, choices, folderKey(work));

        await saveWorkspace(made.server.store, { name: "Login bug", folders: [work] });

        return made;
    }

    it("reaches global, its workspace and its folders - and only global from the scratch folder", async () => {

        const work = temporaryFolder();
        const { host, server } = await inWorkspace(work);

        expect(host.memoryPlace()).toEqual({ workspace: { key: folderKey(work), name: "Login bug" }, folders: [work] });

        // A session that recorded no workspace: the folder only - even
        // on that workspace's main folder.
        expect(new ServerChatHost(server, { folders: [work], scratch: false }).memoryPlace()).toEqual({ folders: [work] });
        expect(setUp([work]).host.memoryPlace()).toEqual({ folders: [work] });

        // In scratch: neither.
        expect(setUp([]).host.memoryPlace()).toEqual({ folders: [] });
        expect(setUp([work], "chat-1", undefined, true).host.memoryPlace()).toEqual({ folders: [] });
    });

    it("tells a new session about memory after its other instructions, and nothing when memory is off", async () => {

        const work = temporaryFolder();

        fs.mkdirSync(path.join(work, ".eesha"));
        fs.writeFileSync(path.join(work, ".eesha", "system.md"), "Be brief.");

        expect(setUp([work]).host.systemInstructions("kiro-cli")).toBe(`${KIRO_PLACE}\n\n${APP_INSTRUCTIONS}\n\n${HOST_ASK_SYSTEM_PROMPT}\n\n${designs()}\n\nBe brief.`);

        const { host, server } = await inWorkspace(work);

        server.memory.store.add({ level: "workspace", owner: folderKey(work), place: "", title: "Cause", text: "The token expires.", author: "ai" });

        const told = host.systemInstructions("kiro-cli")!;

        expect(told.startsWith(`${KIRO_PLACE}\n\n${APP_INSTRUCTIONS}\n\n${HOST_ASK_SYSTEM_PROMPT}\n\n${designs()}\n\nBe brief.\n\nEesha Code keeps a memory`)).toBe(true);
        expect(told).toMatch(/^- 1 \(workspace Login bug, \d{4}-\d\d-\d\d\) Cause$/m);
    });

    it("lists memory in the > list beside the connectors, and its rows below", async () => {

        const work = temporaryFolder();

        // Memory off: only the designs.
        expect(await setUp([work]).host.searchPaths([], "")).toEqual([{ name: "design", detail: "Designs" }]);

        const { host, server } = await inWorkspace(work);

        server.memory.store.add({ level: "global", owner: "", place: "", title: "Tabs", text: "Use tabs.", author: "person" });

        // Azure DevOps and GitHub are not connected.
        expect(await host.searchPaths([], "")).toEqual([{ name: "memory", detail: "Saved memories" }, { name: "design", detail: "Designs" }]);
        expect(await host.searchPaths([], "ado")).toEqual([expect.objectContaining({ name: "connect", disabled: true })]);

        expect((await host.searchPaths(["memory"], "")).map(row => row.name)).toEqual(["global", "workspace", "folder"]);
        expect(await host.searchPaths(["Memory", "global"], "")).toEqual([{ name: "1", detail: "Tabs", leaf: true }]);
    });

    it("sends a picked memory with the message, and says so when a path points at none", async () => {

        const work = temporaryFolder();
        const { host, server } = await inWorkspace(work);

        server.memory.store.add({ level: "global", owner: "", place: "", title: "Tabs", text: "Use tabs.", author: "person" });

        expect(await host.pathReferences("format it like >memory>global>1 says")).toEqual({ lines: ["Memory 1 (global) - Tabs:\nUse tabs."] });

        expect(await host.pathReferences("see >memory>global>9")).toEqual({
            lines: [],
            note: "Sent as plain text - >memory>global>9: no global memory 9 for this session."
        });

        expect(await host.pathReferences("no path here")).toEqual({ lines: [] });
    });

    it("asks once which memory a runtime uses, and saves the answer", async () => {

        const settings = eeshaPath("settings.json");

        fs.rmSync(settings, { force: true });

        const work = temporaryFolder();
        const picks = () => JSON.parse(fs.readFileSync(settings, "utf8")).eesha.memory.use;
        const { host, asked } = await inWorkspace(work, "Eesha Code's");

        // A runtime with no memory of its own: nothing is asked.
        expect(await host.beforeTurn("gemini-cli")).toBeUndefined();
        expect(asked).toEqual([]);

        expect(await host.beforeTurn("claude")).toBeUndefined();
        expect(asked).toEqual([expect.objectContaining({ kind: "choose", text: expect.stringContaining("Which memory should Claude use"), choices: ["Claude's own", "Eesha Code's"] })]);
        expect(picks()).toEqual({ claude: "eesha" });

        expect(await (await inWorkspace(work, "Kiro's own")).host.beforeTurn("kiro-cli")).toBeUndefined();
        expect(picks()).toEqual({ claude: "eesha", kiro: "own" });

        fs.rmSync(settings, { force: true });
    });

    it("with no tab open asks nobody: Kiro goes on, and Claude waits", async () => {

        const { host, asked, server } = await inWorkspace(temporaryFolder(), "Eesha Code's");

        server.shown = () => false;

        expect(await host.beforeTurn("kiro-cli")).toBeUndefined();
        expect(await host.beforeTurn("claude")).toContain("Nothing was sent");
        expect(asked).toEqual([]);
    });

    describe("a save the agent made only in the runtime's own memory", () => {

        const OWN: MemoryChoices = { ...ON, use: { claude: "own", kiro: "own" } };

        const kiroSave = { tool: "Memory", what: "tool" as const, savesMemory: true as const };

        async function session(provider: string, choices = OWN) {

            const work = temporaryFolder();
            const { host, chat, server } = await inWorkspace(work, undefined, choices);
            const offered: string[] = [];
            const receive = vi.fn();

            Object.assign(chat, { receive, working: false });
            server.offer = async (_chat, text) => { offered.push(text); return true; };

            return { host, chat, offered, receive, work, gate: host.gate(provider, work)! };
        }

        it("is told at the turn's end, and the button asks the agent to save it here", async () => {

            const { host, chat, offered, receive, work, gate } = await session("claude");

            const [folder] = claudeMemoryFolders("claude", OWN, work);

            gate.afterTool!({ tool: "Write", what: "edit", paths: [path.join(folder!, "tabs.md")] }, "done");
            await host.changed(chat);

            expect(offered).toEqual([expect.stringContaining("Claude saved this only in its own memory")]);
            expect(receive).toHaveBeenCalledWith({ type: "send", text: expect.stringContaining("memory_save") });

            // Told once.
            await host.changed(chat);
            expect(offered).toHaveLength(1);
        });

        it("is told for Kiro's memory tool, and not when the save failed", async () => {

            const { host, chat, offered, gate } = await session("kiro-cli");

            gate.afterTool!(kiroSave, "failed");
            await host.changed(chat);
            expect(offered).toEqual([]);

            gate.afterTool!(kiroSave, "done");
            await host.changed(chat);
            expect(offered).toEqual([expect.stringContaining("Kiro saved")]);
        });

        it("is not told when the agent saved in both, changed another file, or ours is not to be changed", async () => {

            const both = await session("kiro-cli");

            both.gate.afterTool!(kiroSave, "done");
            both.host.memoryHandled();
            await both.host.changed(both.chat);
            expect(both.offered).toEqual([]);

            const other = await session("claude");

            other.gate.afterTool!({ tool: "Write", what: "edit", paths: ["a.md"] }, "done");
            await other.host.changed(other.chat);
            expect(other.offered).toEqual([]);

            const reading = await session("kiro-cli", { ...OWN, access: "read" });

            reading.gate.afterTool!(kiroSave, "done");
            await reading.host.changed(reading.chat);
            expect(reading.offered).toEqual([]);
        });
    });

    it("does not start the turn when the question is closed, and does not ask once picked or memory is off", async () => {

        const settings = eeshaPath("settings.json");

        fs.rmSync(settings, { force: true });

        const work = temporaryFolder();
        const refused = await inWorkspace(work, undefined);

        expect(await refused.host.beforeTurn("claude")).toContain("Nothing was sent");
        expect(fs.existsSync(settings)).toBe(false);

        const agreed = await inWorkspace(work, undefined, { ...ON, use: { claude: "eesha" } });

        expect(await agreed.host.beforeTurn("claude")).toBeUndefined();
        expect(agreed.asked).toEqual([]);

        const off = setUp([work]);

        expect(await off.host.beforeTurn("claude")).toBeUndefined();
        expect(off.asked).toEqual([]);
    });
});
