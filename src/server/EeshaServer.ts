import * as crypto from "crypto";
import * as http from "http";
import * as path from "path";

import { AgentSessions } from "../core/agent";
import { AnswerBook } from "../core/agent/permissions";
import { type HookSetting } from "../core/hooks/hooks";
import { logger } from "../core/logging/logger";
import { PluginDatabase } from "../core/plugins/PluginDatabase";
import { resolveDatabasePath } from "../core/store/databaseLocation";
import { ChatController } from "../chat/ChatController";
import type { ChatNotice, PhaseOwner } from "../chat/chatHost";
import type { PhaseChat } from "../sdd/panel/sddHost";
import type { SddPlace } from "./ServerSddHost";
import type { ChatStore } from "../chat/chatStore";
import type { ChatSpecLink } from "../shared/chatMessages";
import { HostServer } from "./ServerChatHost";
import { FileStore } from "./fileStore";
import { CommandRuns, findShells, type Shell } from "./commands";
import { SessionShells } from "./sessionShells";
import { Connectors } from "./connectors/base/Connectors";
import { connectorList } from "./connectors/list";
import { Memory } from "./memory/Memory";
import { Skills } from "./skills/Skills";
import { MemoryStore } from "./memory/memoryStore";
import { KiroList } from "./kiroList";
import { eeshaPath } from "./paths";
import { PromptRequest, ToPage, type UpgradedView } from "./protocol";
import { type SddServer, SddSpecs } from "./sddSpecs";
import type { PathMatch } from "../shared/composeFiles";
import { recentFolders } from "./sessions";
import { readWorkspaces } from "./workspaces";
import { dropOldDiscarded } from "./worktrees";
import { WorktreeSetups } from "./worktreeSetup";
import { readServerSettings, type EditorAreaSide, FONT_SIZE, type Theme, type WindowMode } from "./settings";
import { hooksInForce } from "./settingsPage";
import { Background } from "./background/Background";
import type { Duplex } from "stream";
import { endTab, entryOf, forget, infoOf, liveEntry, send, type ChatEntry, type Tab } from "./eeshaServer/tabChats";
import { type EvalCount } from "./eeshaServer/evalRoutes";
import { alert, backgroundChanged, noteChat, startSchedule, wakeChat } from "./eeshaServer/scheduleRoutes";
import { sendJson } from "./eeshaServer/replies";
import { upgradeSocket } from "./eeshaServer/socket";
import type { RelayLink } from "./relay/relayLink";
import { checkWorktrees } from "./eeshaServer/worktreeState";
import { chatRows, MARKS_KEY, keepFolder } from "./eeshaServer/chatList";
import { newPhaseChat, phaseChat, phaseOwner, resumeChanged, specPaths, specReference } from "./eeshaServer/sddRoutes";
import { chatDeleted, notify, renamed, toWorkspacePage } from "./eeshaServer/chatEvents";
import { handle } from "./eeshaServer/requests";
import { postSides, sideGoBackNote, sideWentBack } from "./eeshaServer/sideRoutes";
import { SideChatHost } from "./SideChatHost";
import { chatProof } from "./security";

export { SOCKET_PATH } from "./eeshaServer/socket";
export { deleteQuestion, rowDeleteQuestion, emptiedFolder } from "./eeshaServer/chatList";

export interface ServerOptions {

    port: number;

    theme: Theme;

    /** The page's text size in px. Default 13. */
    fontSize?: number;

    /** Where pages open: an app window or a browser tab. Default app. */
    windows?: WindowMode;

    /** Which side of a session its open files take. */
    editorArea?: EditorAreaSide;

    /** See security.ts. */
    key: string;

    /** dist/web - the page and its scripts. */
    webRoot: string;

    /** dist/pluginWorker.js. */
    workerPath: string;

    /** Said when a turn fails with no reason. */
    logPlace: string;

    store: ChatStore;

    /** `eesha stop` asked. The server is closed by whoever started it. */
    onStop(): void;

    /** Built from source after a click on the version: close, and start the new dist/server.js in this one's place. */
    onRestart(): void;

    /** How long a chat with no tab open is kept before its session is let go. Default ten minutes. */
    idleMs?: number;

    /** How the last upgrade started from the page went - sent with the hello for a few minutes. See update.ts. */
    upgraded?: UpgradedView;

    /** The `resources` folder with SDD's built-in styles. Default: the repository's own, beside Eesha Code. */
    resources?: string;
}

/** How often thrown-away branches' kept last commits are looked at again, for a server that runs for weeks. */
const DISCARDED_CHECK_MS = 24 * 60 * 60_000;

/**
 * The addresses that get the page: each view, and Settings
 * with each of its sections. Kept the same as PAGE_PATHS in web/pageRoute.ts - a test checks.
 */
export const PAGE_PATHS: ReadonlySet<string> = new Set([
    "/",
    "/settings",
    "/settings/general",
    "/settings/connectors",
    "/settings/memory",
    "/settings/runtimes",
    "/settings/hooks",
    "/settings/machines",
    "/settings/environment",
    "/settings/features",
    "/settings/storage",
    "/sdd",
    "/workspace",
    "/eval",
    "/explorer",
    "/new"
]);

/** One evaluation's page: `/eval/<name>`. The name is checked by the page's own request, not here. */
export const EVAL_PAGE = /^\/eval\/[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;

/**
 * The Eesha Code server: the page, one event stream per browser tab, and
 * the requests the page sends. Listens on 127.0.0.1 only.
 *
 * Each chat is one `ChatController` - kept here while a tab shows it, and for a while after
 * the tab closes so a reload picks up where it was, a turn in flight
 * included. A chat is shown in one tab at a time: opening it in a second
 * tab moves it there.
 */
export class EeshaServer implements HostServer, SddServer {

    readonly store: ChatStore;

    /** The folder with SDD's built-in styles. */
    readonly resources: string;

    /** The specs open in the SDD module - see sddSpecs.ts. */
    readonly sdd: SddSpecs;

    readonly sessions = new AgentSessions();

    /** The answers saved from permission cards - ~/.eesha/permissions.json, read on every question. */
    readonly answers = new AnswerBook(eeshaPath("permissions.json"));

    readonly workerPath: string;

    /** See pagePolicy. New on every server start; only the page's policy and plugin pages carry it. */
    readonly pluginNonce = crypto.randomBytes(18).toString("base64");

    /** The plugin data of each main folder, opened on first use and closed with the server. */
    private readonly pluginDatabases = new Map<string, PluginDatabase>();

    readonly logPlace: string;

    readonly connectors: Connectors;

    /** The memories kept between sessions - ~/.eesha/memory.db. See memory/Memory.ts. */
    readonly memory: Memory;

    /** Skills from `.agents/skills` and `.claude/skills`. See skills/Skills.ts. */
    readonly skills = new Skills();

    readonly cliPath: string;

    /** See chatProof in security.ts. */
    chatProof(id: string): string {
        return chatProof(this.options.key, id);
    }

    readonly tabs = new Map<string, Tab>();

    /** New sessions' first messages, until the window that shows each asks for it (API.firstText). */
    readonly firstTexts = new Map<string, { text: string; files: string[] }>();

    readonly chats = new Set<ChatEntry>();

    /** Chats whose turn ended while no tab showed them, and how - until a tab opens them. See `ChatRow.unseen`. */
    readonly unseen = new Map<string, "done" | "failed">();

    /** Kiro's own sessions in the list's folders - see `kiroList.ts`. */
    readonly kiro = new KiroList(() => this.toAll({ type: "eesha.listChanged" }));

    private nextPrompt = 1;

    /** An upgrade from the footer's version runs: a second one is refused. */
    upgrading = false;

    /** The connection to the relay that lets paired phones in - only when `eesha relay setup` turned it on. See relay/relayLink.ts. */
    relay?: RelayLink;

    /** Commands started from a Run button. Their output goes to the tab that started them. */
    readonly runs = new CommandRuns((view, id, part) => {

        const tab = this.tabs.get(view);

        if (tab)
            send(this, tab, { type: "eesha.run", id, ...part });
    });

    /** The shell each session has open in its drawer. What it prints goes to the tab showing the session. */
    readonly sessionShells = new SessionShells((chatId, message) => {

        const tab = liveEntry(this, chatId)?.tab;

        if (tab)
            send(this, tab, message);
    });

    /** The shells on this machine - looked for once, the first time the page asks. */
    shellList?: Shell[];

    private http?: http.Server;

    /** The page's colours - from the start's settings, then from the settings page. */
    theme: Theme;

    /** The page's text size in px - the same way. */
    fontSize: number;

    /** Where pages open - the same way. */
    windows: WindowMode;

    /** Which side of a session its open files take - the same way. */
    editorArea: EditorAreaSide;

    /** Lets go thrown-away branches' kept last commits once a day - see `dropOldDiscarded`. */
    private discardedCheck?: ReturnType<typeof setInterval>;

    /** The person's hooks (docs/phase-2/1-hooks.md). Read at start and when the settings page writes. */
    hookList: readonly HookSetting[] = [];

    /** Wakeups, background jobs and schedules - see background/Background.ts. */
    readonly background: Background;

    /** The workspaces' worktree setup commands - see worktreeSetup.ts. */
    readonly worktreeSetups = new WorktreeSetups(() => this.toAll({ type: "eesha.listChanged" }));

    /** Each open evaluation's own saved values, by its name - one per evaluation, so two writers never overwrite each other. */
    readonly evalStores = new Map<string, FileStore>();

    /** The saved values of each session's side chats, by the session's id - the same way. */
    readonly sideStores = new Map<string, FileStore>();

    /** The side chats being made now, by session and message: a second click waits for the first. */
    readonly sidesMaking = new Map<string, Promise<{ chatId: string } | { problem: string }>>();

    /** The evaluations being made now, by name: a second request for the same name is refused. */
    readonly evalsMaking = new Set<string>();

    /**
     * Each evaluation's changed files and sizes, as last counted. They are
     * counted only while no variant works - counting means reading every
     * file of every copy, which would slow the variants being timed - and
     * the report shows these meanwhile.
     */
    readonly evalCounts = new Map<string, EvalCount>();

    constructor(readonly options: ServerOptions) {

        this.theme = options.theme;
        this.fontSize = options.fontSize ?? FONT_SIZE.default;
        this.windows = options.windows ?? "app";
        this.editorArea = options.editorArea ?? "right";
        this.store = options.store;
        this.workerPath = options.workerPath;
        this.logPlace = options.logPlace;

        // dist/cli.js sits beside dist/pluginWorker.js.
        this.cliPath = path.join(path.dirname(options.workerPath), "cli.js");

        this.resources = options.resources ?? path.join(__dirname, "..", "..", "resources");
        this.sdd = new SddSpecs(this);

        this.memory = new Memory({ store: new MemoryStore(eeshaPath("memory.db")) });

        this.background = new Background({
            file: eeshaPath("background.json"),
            askFirst: () => readServerSettings().askBeforeWakeups,
            wake: (chatId, line, text, from, file) => wakeChat(this, chatId, line, text, from, file),
            note: (chatId, text) => noteChat(this, chatId, text),
            changed: chatId => backgroundChanged(this, chatId),
            alert: (title, text) => alert(this, title, text),
            startSchedule: (schedule, line) => startSchedule(this, schedule, line),
            jobFolder: chatId => path.join(liveEntry(this, chatId)?.host.scratchFolder() ?? eeshaPath("scratch", chatId), "jobs"),
            shell: () => findShells()[0]
        });

        this.connectors = new Connectors({
            list: connectorList({ memory: this.memory, background: this.background, skills: this.skills, design: { titles: () => new Map(chatRows(this).map(row => [row.chatId, row.title])) } }),
            folders: () => [...readWorkspaces(this.store).map(one => one.folders[0]!), ...recentFolders(this.store)],
            onSignIn: (id, progress) => this.toAll({ type: "eesha.connectorSignIn", id, ...progress })
        });

        // A saved answer counts in every chat it holds for, so every chat on
        // screen gets its "Saved answers (N)" again. A chat in no tab gets
        // it when a tab draws it.
        this.answers.onChange(() => {

            for (const entry of this.chats)
                if (entry.tab)
                    void entry.controller.savedAnswersChanged();
        });
    }

    /** Starts listening on 127.0.0.1. Fails when the port is taken. */
    async listen(): Promise<void> {

        this.hookList = await hooksInForce();

        const server = http.createServer((request, response) => {

            handle(this, request, response).catch(error => {

                logger.error(`Eesha Code: ${request.method} ${request.url} failed. ${(error as Error).message}`);

                if (!response.headersSent)
                    sendJson(response, 500, { problem: "The server failed - see its log." });
                else
                    response.end();
            });
        });

        server.on("upgrade", (request: http.IncomingMessage, socket: Duplex, head: Buffer) => upgradeSocket(this, request, socket, head));

        this.http = server;

        await new Promise<void>((resolve, reject) => {

            server.once("error", reject);
            server.listen(this.options.port, "127.0.0.1", () => {

                server.off("error", reject);
                resolve();
            });
        });

        // Once it listens: a wakeup's turn may start its runtime, whose
        // tools call back into this server.
        this.background.start();

        // Each worktree record against the disk - never holds up the start.
        this.checkWorktreesLater();

        // The same check that start makes, once a day.
        this.discardedCheck = setInterval(() => {

            void dropOldDiscarded().catch(error => logger.warning(`Eesha Code: letting go of thrown-away branches failed. ${(error as Error).message}`));

        }, DISCARDED_CHECK_MS);

        this.discardedCheck.unref();
    }

    private checkWorktreesLater(): void {

        void checkWorktrees(this).catch(error => logger.warning(`Eesha Code: checking the worktrees failed. ${(error as Error).message}`));
    }

    /** The port listened on - the one asked for, or the one picked when 0 was asked for. */
    get port(): number {

        const address = this.http?.address();

        return address && typeof address === "object" ? address.port : this.options.port;
    }

    /**
     * Where plugins keep their data for one main folder: `plugins/` beside
     * that folder's run database.
     */
    pluginDatabase(mainFolder: string): PluginDatabase {

        const directory = path.join(path.dirname(resolveDatabasePath(mainFolder)), "plugins");

        let database = this.pluginDatabases.get(directory);

        if (!database) {

            database = new PluginDatabase(directory);
            this.pluginDatabases.set(directory, database);
        }

        return database;
    }

    /** Stops every turn, lets every session go and stops listening. */
    async close(): Promise<void> {

        // The phones' views end with the relay link, before the tabs.
        this.relay?.stop();
        this.relay = undefined;

        for (const tab of [...this.tabs.values()])
            endTab(this, tab);

        this.sdd.close();

        for (const database of this.pluginDatabases.values())
            database.close();

        this.pluginDatabases.clear();

        this.memory.store.close();

        this.runs.stopAll();

        this.sessionShells.endAll();

        this.background.close();

        clearInterval(this.discardedCheck);

        const closing = [...this.chats].map(entry => {

            clearTimeout(entry.idle);

            return entry.controller.close();
        });

        this.chats.clear();

        // A runtime that will not let go is not worth hanging the stop on.
        await Promise.race([Promise.allSettled(closing), new Promise(resolve => setTimeout(resolve, 5000))]);

        await new Promise<void>(resolve => {

            if (!this.http)
                return resolve();

            this.http.close(() => resolve());
            this.http.closeAllConnections();
        });
    }

    evalChanged(name: string): void {

        this.toAll({ type: "eesha.evalChanged", name });
    }

    /** See postSides in eeshaServer/sideRoutes.ts. */
    sideChanged(mainId: string): void {
        postSides(this, mainId);
    }

    /** See sideWentBack in eeshaServer/sideRoutes.ts. */
    sideWentBack(mainId: string): void {
        sideWentBack(this, mainId);
    }

    /** See sideGoBackNote in eeshaServer/sideRoutes.ts. */
    sideGoBackNote(mainId: string, index: number): string | undefined {
        return sideGoBackNote(mainId, index);
    }

    /** See phaseOwner in eeshaServer/sddRoutes.ts. */
    phaseOwner(chatId: string, workspace: string, link: ChatSpecLink): PhaseOwner | undefined {
        return phaseOwner(this, chatId, workspace, link);
    }

    /** See specPaths in eeshaServer/sddRoutes.ts. */
    specPaths(workspace: string | undefined, below: readonly string[], query: string): Promise<PathMatch[] | undefined> {
        return specPaths(this, workspace, below, query);
    }

    /** See specReference in eeshaServer/sddRoutes.ts. */
    specReference(workspace: string | undefined, below: readonly string[]): Promise<{ line?: string; problem?: string } | undefined> {
        return specReference(this, workspace, below);
    }

    /** See newPhaseChat in eeshaServer/sddRoutes.ts. */
    newPhaseChat(place: SddPlace, link: ChatSpecLink, title: string): Promise<string> {
        return newPhaseChat(this, place, link, title);
    }

    /** See phaseChat in eeshaServer/sddRoutes.ts. */
    phaseChat(chatId: string): PhaseChat | undefined {
        return phaseChat(this, chatId);
    }

    /** See resumeChanged in eeshaServer/sddRoutes.ts. */
    resumeChanged(chatId: string): void {
        return resumeChanged(this, chatId);
    }

    /** The pinned and archived chats: chat id to mark. */
    marks(): Record<string, unknown> {

        const stored = this.store.get<unknown>(MARKS_KEY);

        return stored && typeof stored === "object" ? stored as Record<string, unknown> : {};
    }

    /** See keepFolder in eeshaServer/chatList.ts. */
    keepFolder(folder: string): Promise<void> {
        return keepFolder(this, folder);
    }

    // ---------------------------------------------------------------
    // What a chat's host asks of the server (see HostServer)
    // ---------------------------------------------------------------

    toPage(chat: ChatController, message: ToPage): void {

        const entry = entryOf(this, chat);
        const tab = entry?.tab;

        // A side chat has no editor of its own: a file opens in its session's page.
        if (tab)
            send(this, entry.host instanceof SideChatHost && (message.type === "eesha.file" || message.type === "eesha.design") ? tab.via ?? tab : tab, message);
    }

    ask(chat: ChatController, prompt: PromptRequest): Promise<string | undefined> {

        const tab = entryOf(this, chat)?.tab;

        if (!tab)
            return Promise.resolve(undefined);

        const id = this.nextPrompt++;

        return new Promise(resolve => {

            tab.prompts.set(id, resolve);
            send(this, tab, { type: "eesha.prompt", id, prompt });
        });
    }

    shown(chat: ChatController): boolean {

        return !!entryOf(this, chat)?.tab;
    }

    offer(chat: ChatController, text: string, action: string): Promise<boolean> {

        const tab = entryOf(this, chat)?.tab;

        if (!tab)
            return Promise.resolve(false);

        const id = this.nextPrompt++;

        return new Promise(resolve => {

            tab.prompts.set(id, answer => resolve(answer === action));
            send(this, tab, { type: "eesha.offer", id, text, action });
        });
    }

    toAll(message: ToPage): void {

        for (const tab of this.tabs.values())
            send(this, tab, message);
    }

    // ---------------------------------------------------------------
    // What the specs ask of the server (see SddServer)
    // ---------------------------------------------------------------

    toTab(view: string, message: ToPage): void {

        const tab = this.tabs.get(view);

        if (tab)
            send(this, tab, message);
    }

    askTab(view: string, prompt: PromptRequest): Promise<string | undefined> {

        const tab = this.tabs.get(view);

        if (!tab)
            return Promise.resolve(undefined);

        const id = this.nextPrompt++;

        return new Promise(resolve => {

            tab.prompts.set(id, resolve);
            send(this, tab, { type: "eesha.prompt", id, prompt });
        });
    }

    /**
     * The other chat open on this id. One kept with no tab and no turn
     * running is let go instead, so the asking chat can open it.
     */
    holder(chatId: string, asking: ChatController): ChatController | undefined {

        for (const entry of [...this.chats]) {

            if (entry.controller === asking || entry.controller.chatId !== chatId)
                continue;

            if (!entry.tab && !entry.controller.working) {

                forget(this, entry);

                return undefined;
            }

            return entry.controller;
        }

        return undefined;
    }

    chatChanged(chat: ChatController): void {

        const entry = entryOf(this, chat);

        if (entry?.tab)
            send(this, entry.tab, { type: "eesha.chat", chat: infoOf(this, entry) });

        // A turn ended, or it went back or moved runtime: other messages can have a side chat now.
        this.sideChanged(chat.chatId);

        this.toAll({ type: "eesha.listChanged" });
    }

    /** See renamed in eeshaServer/chatEvents.ts. */
    renamed(chatId?: string): void {
        return renamed(this, chatId);
    }

    /**
     * A turn ended or the agent asked something: the page shows a system
     * notice. To the tab showing the chat. With no tab - a chat left
     * running when its tab moved to another chat - to every tab: the
     * person still needs to hear. The page gives all of one chat's
     * notices one tag, so several tabs show it once.
     */
    /** The person's hooks in force now - see `HostServer.hooks`. */
    hooks(): readonly HookSetting[] {

        return this.hookList;
    }

    /** See notify in eeshaServer/chatEvents.ts. */
    notify(chat: ChatController, notice: ChatNotice): void {
        return notify(this, chat, notice);
    }

    /** See chatDeleted in eeshaServer/chatEvents.ts. */
    chatDeleted(chatId: string): void {
        return chatDeleted(this, chatId);
    }

    /** See toWorkspacePage in eeshaServer/chatEvents.ts. */
    toWorkspacePage(chat: ChatController, workspace: string): void {
        return toWorkspacePage(this, chat, workspace);
    }
}
