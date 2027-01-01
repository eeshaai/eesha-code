import * as fs from "fs";
import * as path from "path";

import { AgentSessions } from "../core/agent";
import { AnswerBook, type GateCall, isUnder, type PermissionGate, samePath } from "../core/agent/permissions";
import { HOST_ASK_SYSTEM_PROMPT } from "../core/agent/providers/askTool";
import { type HookSetting } from "../core/hooks/hooks";
import { EnvService } from "../core/env/envService";
import { logger } from "../core/logging/logger";
import type { AskPermission, TurnChanges } from "../core/models/run";
import { PluginHost } from "../core/plugins/PluginHost";
import type { AiChoiceEnv } from "../chat/aiChoice";
import type { ChatController } from "../chat/ChatController";
import type { ChatHost, ChatNotice, ChatPermissions, PhaseOwner } from "../chat/chatHost";
import type { ChatStore } from "../chat/chatStore";
import { levelGate } from "../chat/permissionLevels";
import type { Background, CommandVerdict } from "./background/Background";
import type { BackgroundAction, BackgroundItem, ChatSpecLink, MadeFile, MadeItem } from "../shared/chatMessages";
import type { FileMatch, PathMatch } from "../shared/composeFiles";
import type { Session, SessionPlace } from "./connectors/base/connector";
import type { Connectors } from "./connectors/base/Connectors";
import { foundOnly } from "./doctor";
import { claudeMemoryFolders, claudeWaits, memoryEnv } from "./memory/claudeMemory";
import { saveMemoryChoices } from "./memory/config";
import { type Memory, MEMORY_PATH } from "./memory/Memory";
import { memoryHeld, memoryQuestion, memoryWaits, ownMemoryName, pickFrom, runtimeMemoryUse, SAVE_HERE_MESSAGE, SAVE_HERE_TOO, savedOnlyThere } from "./memory/runtimeMemory";
import type { Skills } from "./skills/Skills";
import { APP_INSTRUCTIONS, isKiroRuntime, KIRO_PLACE, NO_FOLDER_NOTE, standingInstructions } from "./instructions";
import { readServerSettings } from "./settings";
import { eeshaPath } from "./paths";
import { KEEP_FOLDER, type PromptRequest, type ToPage, workspaceKey } from "./protocol";
import { readSession, rememberFolders, SavedSession, sessionBranchOf, writeSession } from "./sessions";
import { workspaceByKey } from "./workspaces";
import { readMade } from "./sessionMade";
import { SYSTEM_FILE } from "../shared/design";
import { artifactsDir, designsIn, filesIn } from "./artifacts";
import { hasVersions, keepVersion, versionText } from "./designVersions";
import { closedText } from "./worktrees";
import type { WorktreeSetups } from "./worktreeSetup";
import { pathReferences, plugins, searchFiles, searchPaths, sessionToolHooks, sessions, workItemLink } from "./serverChatHost/sessionSetup";
import { backgroundAct, backgroundItems, backgroundOut, checkCommand, personSent, turnOver, wentBack } from "./serverChatHost/chatBackground";
import { mayShow, openFile, showDiff, showReview, showTurnDiff, trash } from "./serverChatHost/files";

export { readShown, type Shown } from "./serverChatHost/files";

/**
 * How Eesha Code answers the runtime and model pickers: settings from the
 * profile only, and with no `ai.providers` list, only the runtimes whose
 * program is on this machine - the ones the settings page shows ticked.
 * `note`: a warning for the person, beside the log line.
 */
export function serverAiEnv(note: (text: string) => void): AiChoiceEnv {

    return {

        // Settings are the profile's only: ~/.eesha/settings.json.
        workspaceFolder: () => undefined,

        warn: (text, file) => {

            logger.warning(`Eesha Code: ${text}${file ? ` (${file})` : ""}`);
            note(file ? `${text} (${file})` : text);
        },

        unlisted: (all, settings) => foundOnly(all, settings.ai.acpAgents, EnvService.machine())
    };
}

/** What one chat's host needs from the server around it. */
export interface HostServer {

    readonly store: ChatStore;

    /** Shared by every chat, so a session is held once however many tabs come and go. */
    readonly sessions: AgentSessions;

    /** The answers saved from permission cards, shared by every chat. */
    readonly answers: AnswerBook;

    /** The sandbox worker user plugins run in - dist/pluginWorker.js. */
    readonly workerPath: string;

    /** Where the log is - said when a turn fails with no reason. */
    readonly logPlace: string;

    /** ADO and GitHub - the `>` picker, the reference lines and the AI's tools. */
    readonly connectors: Connectors;

    /** The memories kept between sessions - the `>memory` rows, the lines a session is told and the AI's tools. */
    readonly memory: Memory;

    /** Wakeups, background jobs and schedules - see background/Background.ts. Nothing: none here. */
    readonly background?: Background;

    /** The workspaces' worktree setup commands - see worktreeSetup.ts. Nothing: none here. */
    readonly worktreeSetups?: WorktreeSetups;

    /** The person's hooks in force now. Nothing: no hooks here. */
    hooks?(): readonly HookSetting[];

    /** Skills from `.agents/skills` and `.claude/skills` - see skills/Skills.ts. Nothing: none here. */
    readonly skills?: Skills;

    /** dist/cli.js - started as `eesha mcp --chat <id>` by a runtime for the connector and memory tools. */
    readonly cliPath: string;

    /** The proof `eesha mcp --chat <id>` sends with each tool call - see chatProof in security.ts. */
    chatProof(id: string): string;

    /** One message to the tab showing this chat. Dropped when no tab does. */
    toPage(chat: ChatController, message: ToPage): void;

    /** Asks the tab showing this chat. Nothing when no tab does, or the person backs out. */
    ask(chat: ChatController, prompt: PromptRequest): Promise<string | undefined>;

    /** Whether a tab shows this chat now. */
    shown(chat: ChatController): boolean;

    /** A notice with one button in the tab showing this chat. True once the button is pressed; false when it is closed, or no tab shows the chat. */
    offer(chat: ChatController, text: string, action: string): Promise<boolean>;

    /** Every tab, for a chat with no tab of its own that needs the person. */
    toAll(message: ToPage): void;

    /** The other chat with this id, if one is open. */
    holder(chatId: string, asking: ChatController): ChatController | undefined;

    /** A chat was renamed or switched: titles and folders are sent again. */
    chatChanged(chat: ChatController): void;

    /** A chat was renamed - every tab's title is sent again. `chatId`: renamed by the person, so Kiro's copy is renamed too. */
    renamed(chatId?: string): void;

    /** A chat was deleted: its folder list and empty scratch folder go. */
    chatDeleted(chatId: string): void;

    /**
     * The chat on screen was deleted: the tab showing it goes to this
     * workspace's page, and no longer shows the chat. Nothing happens when
     * the workspace is not in the list, or no tab shows the chat.
     */
    toWorkspacePage(chat: ChatController, workspace: string): void;

    /** Keeps a folder in the session list with no session in it, as a workspace of its own. */
    keepFolder(folder: string): Promise<void>;

    /** A turn ended or the agent asked something: the page shows a notice. */
    notify(chat: ChatController, notice: ChatNotice): void;

    /** SDD's side of a phase chat - see `PhaseOwner`. Nothing when its spec's workspace is gone. */
    phaseOwner(chatId: string, workspace: string, link: ChatSpecLink): PhaseOwner | undefined;

    /**
     * The `>spec` rows of the compose box (see `shared/specPaths.ts`):
     * the rows one level below `below`, whose first level is `spec` -
     * or, with no level yet, the `spec` row itself. Nothing: there is no
     * `>spec` here - the session has no workspace.
     */
    specPaths?(workspace: string | undefined, below: readonly string[], query: string): Promise<PathMatch[] | undefined>;

    /** What a `>spec>...` path in a sent message gives the agent. Nothing: there is no `>spec` here. */
    specReference?(workspace: string | undefined, below: readonly string[]): Promise<{ line?: string; problem?: string } | undefined>;

    /** A variant of this evaluation started or ended a turn: the Evaluator pages read it again. */
    evalChanged(name: string): void;

    /** The side chats of this session, or which of its messages can have one, changed: its page is told - see sideChats.ts. */
    sideChanged(mainId: string): void;

    /** The session went back: the side chats of the messages it lost are deleted. */
    sideWentBack(mainId: string): void;

    /** What going back to the how-manyth message deletes of the session's side chats, as a sentence. Nothing: none. */
    sideGoBackNote(mainId: string, index: number): string | undefined;
}

/** Whether a call changed a file in one of these folders. */
function savesIn(folders: readonly string[], call: GateCall, workingFolder: string): boolean {

    return call.what === "edit" && (call.paths ?? []).some(one => folders.some(folder => isUnder(path.resolve(workingFolder, one), folder)));
}

/** The largest file the page shows - from a thread link or the files pane. */
export const MAX_SHOWN_BYTES = 2 * 1024 * 1024;

/** A file past MAX_SHOWN_BYTES and up to this is shown after the person says yes. Past this, never: the page would stop answering. */
export const MAX_LARGE_BYTES = 10 * 1024 * 1024;

/**
 * What one chat in Eesha Code gets from the program around it - the
 * browser's answers (see `ChatHost`).
 *
 * Pop-ups and the diff are drawn by the page. Settings come only
 * from ~/.eesha/settings.json - never from a repository.
 *
 * A chat with no folder works in its scratch folder,
 * ~/.eesha/scratch/<chat id>. One that got its conversation there
 * stays there: folders added later are extras the agent may also use.
 */
export class ServerChatHost implements ChatHost {

    readonly store: ChatStore;

    readonly ai: AiChoiceEnv;

    readonly logPlace: string;

    chat?: ChatController;

    /** The folders picked, in order - never the scratch folder. Saved in sessions/<chat id>.json. */
    folderList: string[];

    /** Works in scratch for good - see `SavedSession.scratch`. */
    private pinned: boolean;

    /** Uses another chat's scratch folder - see `SavedSession.scratchOf`. */
    private scratchOf?: string;

    /** May also use the system temp folder - see `SavedSession.tempFolder`. */
    tempFolder: boolean;

    /** The key of the workspace the session was started in - see `SavedSession.workspace`. */
    workspaceId?: string;

    /** Set on a phase chat - see `SavedSession.spec`. */
    private specLink?: ChatSpecLink;

    /** A phase chat somebody typed into - see `SavedSession.typed`. */
    private typed: boolean;

    pluginHost?: PluginHost;

    /** The MCP servers of our own the last session started got - see `hostServers`. */
    sentServers?: string[];

    /**
     * A permission card added a folder while a turn ran. The runtime gets
     * it when the turn ends: the conversation is reopened then, never
     * halfway through a turn.
     */
    private reopenAfterTurn = false;

    /**
     * The context-window files outside the chat's folders that the page
     * was shown, and the chat they were shown for - see {@link openFile}.
     */
    listedFiles: string[] = [];
    listedFor?: string;

    /** The designs in the artifacts folder as last seen - see {@link showDesigns}. */
    private designs?: { folder: string; seen: Map<string, string> };

    /** The files of the footer's list as last sent, as JSON - see {@link showFiles}. */
    private filesSent = "[]";

    /** The first message of the running turn, which names the version it makes of the designs. */
    private asked?: string;

    /** Our own permission check. Answers are the server's, shared by every chat. */
    readonly permissions: ChatPermissions;

    /** `store`: the saved values of this chat when they are not the server's own - an evaluation keeps its own. */
    constructor(readonly server: HostServer, saved: SavedSession, store?: ChatStore) {

        this.store = store ?? server.store;
        this.logPlace = server.logPlace;

        this.permissions = {
            saved: (chatId, folder) => server.answers.applying(chatId, folder),
            remove: id => server.answers.remove(id)
        };
        this.folderList = [...saved.folders];
        this.pinned = saved.scratch;
        this.scratchOf = saved.scratchOf;
        this.tempFolder = saved.tempFolder === true;
        this.workspaceId = saved.workspace;
        this.specLink = saved.spec;
        this.typed = saved.typed === true;

        this.ai = serverAiEnv(text => this.note(text));
    }

    /** The chat this host answers for. Set once, right after the chat is made. */
    bind(chat: ChatController): void {

        this.chat = chat;
    }

    /**
     * Replaces the chat's folders and saves them. `scratch`: it works in
     * scratch for good from now on. `workspace`: the key of the workspace
     * it is in from now on - unchanged when not given. The chat reopens its
     * conversation itself.
     */
    setFolders(folders: readonly string[], scratch = this.pinned, workspace: string | undefined = this.workspaceId): void {

        this.folderList = [...folders];
        this.pinned = scratch;
        this.workspaceId = workspace;

        this.save();
    }

    /** Writes what is saved for the chat - see `SavedSession`. */
    protected save(): void {

        // The session branch is the server's to change (made, finished): kept as saved.
        const kept = this.chat ? readSession(this.chat.chatId) : undefined;

        if (this.chat)
            writeSession(this.chat.chatId, {
                ...(kept?.branch ? { branch: kept.branch } : {}),
                ...(kept?.branchOf ? { branchOf: kept.branchOf } : {}),
                folders: this.folderList, scratch: this.pinned, ...(this.scratchOf ? { scratchOf: this.scratchOf } : {}),
                ...(this.tempFolder ? { tempFolder: true } : {}),
                ...(this.workspaceId ? { workspace: this.workspaceId } : {}),
                ...(this.specLink ? { spec: this.specLink } : {}),
                ...(this.typed ? { typed: true } : {})
            });
    }

    /**
     * A message typed into the chat was sent. A phase chat is marked for
     * good, so the session list's Recent shows it from now on.
     */
    typedIn(): void {

        if (!this.chat || !this.specLink || this.typed)
            return;

        this.typed = true;
        this.save();
        this.server.chatChanged(this.chat);
    }

    /** The spec and phase this chat was made for, when it is a phase chat. */
    spec(): ChatSpecLink | undefined {

        return this.specLink;
    }

    /** SDD's side of a phase chat. Nothing for any other chat. */
    owner(): PhaseOwner | undefined {

        return this.chat && this.specLink && this.workspaceId
            ? this.server.phaseOwner(this.chat.chatId, this.workspaceId, this.specLink)
            : undefined;
    }

    /** Why nothing may be sent here: its work item's worktree was finished, or its folder is gone. */
    closed(): string | undefined {

        const own = this.chat ? sessionBranchOf(this.chat.chatId) : undefined;

        if (own)
            return closedText(this.folderList[0], own.branch, true);

        const workspace = this.workspaceId ? workspaceByKey(this.server.store, this.workspaceId) : undefined;

        return closedText(this.folderList[0], workspace?.worktree);
    }

    /** The key of the workspace the session was started in, if it was. */
    workspaceKey(): string | undefined {

        return this.workspaceId;
    }

    /**
     * A permission card's "Add folder to this chat", answered mid-turn.
     * The folder joins the list the page shows and is saved; the check
     * lets the turn use it at once. The working folder never moves: a chat
     * in its scratch folder stays there for good.
     */
    addFolderFromCard(folder: string): void {

        if (!this.chat || this.folderList.some(one => samePath(one, folder)))
            return;

        this.setFolders([...this.folderList, folder], this.inScratch() ? true : this.pinned);

        this.reopenAfterTurn = true;

        void rememberFolders(this.store, [folder]).catch(error =>
            logger.warning(`Eesha Code: could not remember the folder. ${(error as Error).message}`));

        this.server.chatChanged(this.chat);
    }

    /** The agent works in the scratch folder: the chat has no folder, or got its conversation with none. */
    inScratch(): boolean {

        return this.pinned || !this.folderList.length;
    }

    /** The folders picked - what the page shows. */
    userFolders(): string[] {

        return [...this.folderList];
    }

    /** The scratch folder, or the first folder picked. The scratch folder is made here - the agent starts in it. */
    workspace(): string | undefined {

        if (!this.inScratch())
            return this.folderList[0];

        const scratch = this.scratchFolder();

        fs.mkdirSync(scratch, { recursive: true });

        return scratch;
    }

    /** Where the agent works first, then the other folders picked. */
    folders(): string[] {

        return this.inScratch() ? [this.scratchFolder(), ...this.folderList] : [...this.folderList];
    }

    /** Every folder picked - added later ones too. Never the scratch folder: what the agent writes there is not listed. */
    changeFolders(): string[] {

        return [...this.folderList];
    }

    /** Every chat is filed under the profile's no-workspace folder - one history for the whole server. */
    historyKey(): string | undefined {

        return undefined;
    }

    /**
     * ~/.eesha/scratch/<chat id> - outside every repository, and one
     * of the folders the agent may use. A copy made by going back uses
     * the scratch folder of the chat it was copied from.
     */
    scratchFolder(): string {

        return eeshaPath("scratch", this.scratchOf ?? this.chat?.chatId ?? "none");
    }

    /** The person changed this design by hand: as it is now, it is not news. */
    designSeen(file: string): void {

        const mark = this.designs && designsIn(this.designs.folder).get(file);

        if (mark)
            this.designs!.seen.set(file, mark);

        this.showFiles();
    }

    /**
     * ~/.eesha/sessions/<chat id>-artifacts - where the AI keeps the
     * designs it makes, see artifacts.ts. A copy made by going back uses
     * the folder of the chat it was copied from, as with the scratch
     * folder. Nothing: this chat makes no designs.
     *
     * With designs turned off on the Connectors page, only a chat that
     * has some already, or that was opened before, keeps the folder: a
     * comment on a design can still be answered.
     */
    artifactsFolder(): string | undefined {

        const owner = this.scratchOf ?? this.chat?.chatId;

        if (!owner)
            return undefined;

        const folder = artifactsDir(owner);

        return this.designs?.folder === folder || this.server.connectors.isOn("design") || designsIn(folder).size ? folder : undefined;
    }

    /**
     * Tells the page of each design that is new or changed since the last
     * look. Looked at after every tool call and at the end of a turn, so a
     * design written with a shell command shows too.
     */
    private showDesigns(): void {

        const before = this.designs;

        if (!this.chat || !before || before.folder !== this.artifactsFolder())
            return;

        const seen = designsIn(before.folder);

        this.designs = { folder: before.folder, seen };

        for (const [file, mark] of seen)
            if (before.seen.get(file) !== mark)
                this.server.toPage(this.chat, { type: "eesha.design", path: file });
    }

    /** Sends the footer's list again when a file in the artifacts folder is new, changed or gone. Looked at when the designs are. */
    private showFiles(): void {

        if (this.chat && JSON.stringify(this.listFiles()) !== this.filesSent)
            this.chat.postMade();
    }

    /**
     * Every file in the artifacts folder. The folder is read also when
     * designs are turned off now: what is in it was made before.
     */
    private listFiles(): MadeFile[] {

        const owner = this.scratchOf ?? this.chat?.chatId;

        return owner ? filesIn(artifactsDir(owner)) : [];
    }

    /** See `ChatHost.madeFiles`. */
    madeFiles(): MadeFile[] {

        const files = this.listFiles();

        this.filesSent = JSON.stringify(files);

        return files;
    }

    /** See plugins in serverChatHost/sessionSetup.ts. */
    plugins(): PluginHost {
        return plugins(this);
    }

    /** See sessions in serverChatHost/sessionSetup.ts. */
    sessions(): AgentSessions {
        return sessions(this);
    }

    /** See checkCommand in serverChatHost/chatBackground.ts. */
    checkCommand(provider: string, command: string, folder: string): Promise<CommandVerdict> {
        return checkCommand(this, provider, command, folder);
    }

    /** See backgroundItems in serverChatHost/chatBackground.ts. */
    backgroundItems(): BackgroundItem[] {
        return backgroundItems(this);
    }

    /** What this chat's connector writes made - see sessionMade.ts. */
    madeItems(): MadeItem[] {
        return this.chat ? readMade(this.chat.chatId) : [];
    }

    /** See backgroundAct in serverChatHost/chatBackground.ts. */
    backgroundAct(action: BackgroundAction, id: string): void {
        return backgroundAct(this, action, id);
    }

    /** See turnOver in serverChatHost/chatBackground.ts. */
    turnOver(): void {
        this.showDesigns();
        this.showFiles();

        // The next turn may run already: listing this one's files can take minutes. Its start kept the designs, and its message must not be lost.
        if (!this.chat?.busy)
            this.keepDesigns();

        return turnOver(this);
    }

    /** The designs as the AI left them are a version. At the end of a turn, and before a new turn or a change by hand that comes sooner. */
    keepDesigns(): void {

        const text = this.asked === undefined ? undefined : versionText(this.asked);

        this.asked = undefined;

        const folder = this.designs?.folder;

        if (this.chat && folder && !this.readOnly() && keepVersion(path.join(folder, SYSTEM_FILE), { kind: "ai", ...(text ? { text } : {}) }))
            this.server.toPage(this.chat, { type: "eesha.designKept", folder });
    }

    /** See personSent in serverChatHost/chatBackground.ts. */
    personSent(text?: string): void {

        if (this.chat?.busy)
            this.asked ??= text;

        else {

            // A new turn starts. What the last one made is its own version.
            this.keepDesigns();
            this.asked = text;
        }

        return personSent(this);
    }

    /** See backgroundOut in serverChatHost/chatBackground.ts. */
    backgroundOut(): string | undefined {
        return backgroundOut(this);
    }

    /** See wentBack in serverChatHost/chatBackground.ts. The side chats of the messages gone are deleted too. */
    wentBack(since: number, lastKept?: number): void {

        wentBack(this, since, lastKept);

        if (this.chat)
            this.server.sideWentBack(this.chat.chatId);
    }

    /** See `ChatHost.goBackNote`. */
    goBackNote(index: number): string | undefined {

        return this.chat ? this.server.sideGoBackNote(this.chat.chatId, index) : undefined;
    }

    /**
     * The permission check of one session of this chat: the level picked
     * for its runtime, and the server's saved answers.
     */
    gate(provider: string, workingDirectory: string): PermissionGate | undefined {

        if (!this.chat)
            return undefined;

        const artifacts = this.artifactsFolder();

        // The designs there before the agent starts are not news.
        if (artifacts && this.designs?.folder !== artifacts) {

            const any = path.join(artifacts, SYSTEM_FILE);

            this.designs = { folder: artifacts, seen: designsIn(artifacts) };

            // Made before versions were kept: the AI may change them now.
            if (!this.readOnly() && !hasVersions(any))
                keepVersion(any, { kind: "start" });
        }

        const hooks = sessionToolHooks(this, provider, workingDirectory);
        const choices = this.server.memory.choices();
        const memory = claudeMemoryFolders(provider, choices, workingDirectory);

        // Made once for a session, when it starts: what it was started with.
        this.runtimeMemoryName = ownMemoryName(provider, choices);

        return levelGate({
            store: this.store,
            provider,
            chatId: this.chat.chatId,
            workingFolder: workingDirectory,
            book: this.server.answers,
            addFolder: folder => this.addFolderFromCard(folder),
            memory,
            ...(artifacts ? { free: [artifacts] } : {}),
            ...hooks,
            afterTool: (call, outcome) => {

                this.showDesigns();
                this.showFiles();

                if (outcome === "done" && (call.savesMemory || savesIn(memory, call, workingDirectory)))
                    this.savedThere = true;

                hooks.afterTool?.(call, outcome);
            }
        });
    }

    /** See sessionToolHooks in serverChatHost/sessionSetup.ts. */
    protected sessionToolHooks(provider: string, workingDirectory: string): Pick<PermissionGate, "beforeTool" | "afterTool"> {
        return sessionToolHooks(this, provider, workingDirectory);
    }

    /** The name of the workspace this chat is in, if any. */
    workspaceName(): string | undefined {

        return this.workspaceId ? workspaceByKey(this.store, this.workspaceId)?.name : undefined;
    }

    /** Somebody answers this chat's agent. An evaluation's variant says otherwise - see `ChatHost.unattended`. */
    unattended(): boolean {

        return false;
    }

    /** The agent may only read here. A side chat says so - see `ChatHost.readOnly`. */
    readOnly(): boolean {

        return false;
    }

    /**
     * Whether this session has Eesha Code's memory: its tools, and the
     * lines that say how to use it. A session has it whenever the memory
     * is on; a variant of an evaluation can be without it - see EvalChatHost.
     */
    ownMemory(): boolean {

        return this.server.memory.on();
    }

    /** The runtime's name when the session open now also uses a memory of its own - see memory/runtimeMemory.ts. */
    private runtimeMemoryName?: string;

    /** In the turn running now: the agent saved to the runtime's own memory. */
    private savedThere = false;

    /** In the turn running now: the agent changed Eesha Code's memory, or the person was asked and said no. */
    private savedHere = false;

    /** The agent's save, change or delete in Eesha Code's memory was made, or refused by the person. */
    memoryHandled(): void {

        this.savedHere = true;
    }

    /**
     * A turn ended. When the agent saved to the runtime's own memory and
     * did not save to ours, the page says so and offers to have it done.
     */
    private offerMissedSave(): void {

        const missed = this.savedThere && !this.savedHere && this.runtimeMemoryName && this.server.memory.choices().access === "write";
        const chat = this.chat;

        this.savedThere = false;
        this.savedHere = false;

        if (!missed || !chat)
            return;

        void this.server.offer(chat, savedOnlyThere(this.runtimeMemoryName!), SAVE_HERE_TOO).then(pressed => {

            if (!pressed)
                return;

            if (chat.working)
                return this.note("The agent is working. Ask it to save that in Eesha Code's memory when it is done.");

            chat.receive({ type: "send", text: SAVE_HERE_MESSAGE });
        });
    }

    /** What the runtime may do with its own memory here - see `ProviderDeps.runtimeMemory`. */
    runtimeMemory(provider: string): "off" | "read" | "write" | undefined {

        return runtimeMemoryUse(provider, this.server.memory.choices(), !this.readOnly() && !this.unattended());
    }

    /** What is added to the runtime's environment: Claude's own memory, off unless the person picked it - see claudeMemory.ts. */
    sessionEnv(provider: string): Record<string, string> {

        return memoryEnv(provider, this.server.memory.choices());
    }

    /**
     * In this order: on a Kiro runtime, the line that says it runs in
     * Eesha Code; Eesha Code's own text about its chat page; in a chat
     * with no folder picked, the text that says it has no folder on disk;
     * what each connector that is on says;
     * `.eesha/system.md` in each
     * folder of the chat, `kiro.md` beside it on a Kiro runtime, and a
     * line naming the tools turned off; the workspace's work item; the
     * connectors' lists - skills and memories. See instructions.ts.
     */
    systemInstructions(provider: string): string | undefined {

        const session = this.session(ownMemoryName(provider, this.server.memory.choices()));
        const { first, last } = this.server.connectors.instructions(session);
        const link = workItemLink(this);

        return [
            isKiroRuntime(provider) ? KIRO_PLACE : undefined,
            APP_INSTRUCTIONS,
            // Kiro asks through our own tool where it has none - see `hostServers`.
            isKiroRuntime(provider) && !session.unattended ? HOST_ASK_SYSTEM_PROMPT : undefined,
            this.folderList.length ? undefined : NO_FOLDER_NOTE,
            ...first,
            standingInstructions(this.folderList, provider, readServerSettings().runtimes[provider]),
            link ? this.server.connectors.linkNote(link) : undefined,
            ...last
        ].filter(Boolean).join("\n\n") || undefined;
    }

    /** What the connectors know about this session. `runtimeMemory`: for a session about to start, the runtime's own memory it will use. */
    session(runtimeMemory: string | undefined = this.runtimeMemoryName): Session {

        const artifacts = this.artifactsFolder();

        return {
            chatId: this.chat?.chatId ?? "",
            place: this.memoryPlace(),
            ...(artifacts ? { artifacts } : {}),
            noFolder: !this.folderList.length,
            unattended: this.unattended(),
            readOnly: this.readOnly(),
            ...(runtimeMemory ? { runtimeMemory } : {}),
            without: this.ownMemory() ? [] : [MEMORY_PATH]
        };
    }

    /**
     * What this session's memory reaches: the workspace it is in, and the
     * folders picked. A session in its scratch folder has neither - only
     * the global memories.
     */
    memoryPlace(): SessionPlace {

        if (this.inScratch())
            return { folders: [] };

        const workspace = this.workspaceId ? workspaceByKey(this.store, this.workspaceId) : undefined;

        return {
            ...(workspace ? { workspace: { key: workspaceKey(workspace), name: workspace.name } } : {}),
            folders: [...this.folderList]
        };
    }

    /**
     * Before a typed turn on a runtime with a memory of its own, while
     * Eesha Code's is on: the person picks which one it uses. Asked once;
     * the answer is saved. With no tab open nobody can pick: Kiro and
     * Copilot run on Eesha Code's, and Claude waits, because its own
     * memory is on until someone turns it off.
     */
    async beforeTurn(provider: string): Promise<string | undefined> {

        // The worktree's setup command (like `npm ci`) ends first: the
        // session branch's own when it has one, else the work item's.
        const own = this.chat ? sessionBranchOf(this.chat.chatId)?.owner : undefined;
        const setupKey = own ?? this.workspaceId;
        const setup = setupKey ? this.server.worktreeSetups?.view(setupKey) : undefined;

        if (setupKey && setup?.state === "running") {

            this.note(`Waiting for the worktree's setup (${setup.command}) to end before sending…`);

            const ended = await this.server.worktreeSetups!.wait(setupKey);

            if (ended?.state === "failed")
                return `The worktree's setup (${ended.command}) failed, so nothing was sent. Its last lines are on the ${own ? "session branch" : "work item"} line; use Run again there, then send again.`;
        }

        const choices = this.server.memory.choices();

        if (!this.chat || !memoryWaits(provider, choices))
            return undefined;

        if (!this.server.shown(this.chat))
            return claudeWaits(provider, choices) ? memoryHeld(provider) : undefined;

        const change = pickFrom(provider, await this.server.ask(this.chat, memoryQuestion(provider)));

        if (!change)
            return memoryHeld(provider);

        const saved = await saveMemoryChoices(change);

        return "problem" in saved ? saved.problem : undefined;
    }

    /** See searchPaths in serverChatHost/sessionSetup.ts. */
    searchPaths(path: readonly string[], query: string, refresh?: boolean): Promise<PathMatch[]> {
        return searchPaths(this, path, query, refresh);
    }

    /** See pathReferences in serverChatHost/sessionSetup.ts. */
    pathReferences(text: string): Promise<{ lines: string[]; note?: string }> {
        return pathReferences(this, text);
    }

    /** See searchFiles in serverChatHost/sessionSetup.ts. */
    searchFiles(_root: string, query: string): Promise<FileMatch[]> {
        return searchFiles(this, _root, query);
    }

    note(text: string): void {

        if (this.chat)
            this.server.toPage(this.chat, { type: "eesha.note", text });
    }

    async askText(request: { title: string; value: string; prompt: string }): Promise<string | undefined> {

        if (!this.chat)
            return undefined;

        return this.server.ask(this.chat, { kind: "text", title: request.title, value: request.value, text: request.prompt });
    }

    /**
     * Set by the server just before a delete that leaves a folder with no
     * session, and taken away after it: the delete's question offers to
     * keep that folder in the list. The person decides.
     */
    keepOffer?: { folder: string; label: string };

    async confirm(text: string, action: string): Promise<boolean> {

        if (!this.chat)
            return false;

        // One question only: a second one asked in the same delete offers nothing.
        const offer = this.keepOffer;

        this.keepOffer = undefined;

        const answer = await this.server.ask(this.chat, { kind: "confirm", text, action, ...(offer ? { keep: offer.label } : {}) });

        if (offer && answer === action + KEEP_FOLDER) {

            await this.server.keepFolder(offer.folder);

            return true;
        }

        return answer === action;
    }

    /** See openFile in serverChatHost/files.ts. */
    openFile(file: string, listed = false): void {
        return openFile(this, file, listed);
    }

    /** See mayShow in serverChatHost/files.ts. */
    mayShow(absolute: string): boolean {
        return mayShow(this, absolute);
    }

    /** See showDiff in serverChatHost/files.ts. */
    showDiff(changed: Omit<TurnChanges, "files">, file: string, absolute: string): Promise<void> {
        return showDiff(this, changed, file, absolute);
    }

    /** See showTurnDiff in serverChatHost/files.ts. */
    showTurnDiff(changed: Omit<TurnChanges, "files">, file: string): Promise<void> {
        return showTurnDiff(this, changed, file);
    }

    /** See showReview in serverChatHost/files.ts. */
    showReview(files: { changed: TurnChanges; file: string; absolute: string }[]): Promise<void> {
        return showReview(this, files);
    }

    /** See trash in serverChatHost/files.ts. */
    trash(absolute: string): Promise<void> {
        return trash(this, absolute);
    }

    /** A chat with no tab open is waiting: every open tab is told, with a way to open it. */
    announceAsk(where: string, _prompt: string | undefined, _permission: AskPermission | undefined): void {

        if (this.chat)
            this.server.toAll({ type: "eesha.attention", text: `The agent in ${where} is waiting for an answer.`, chatId: this.chat.chatId });
    }

    holder(chatId: string, asking: ChatController): ChatController | undefined {

        return this.server.holder(chatId, asking);
    }

    /** The other chat is in another browser tab, which a page cannot bring forward. */
    show(_chat: ChatController): void {

        this.note("That session is open in another browser tab.");
    }

    /**
     * The chat on this tab is another one now (the chat's own New chat,
     * or the chat on screen was deleted) or a turn ended. A chat opened
     * again keeps the folders it was saved with; a new one starts with
     * none, in its scratch folder.
     */
    async changed(chat: ChatController): Promise<void> {

        const saved = readSession(chat.chatId);

        this.folderList = saved ? [...saved.folders] : [];
        this.pinned = saved?.scratch ?? false;
        this.scratchOf = saved?.scratchOf;
        this.tempFolder = saved?.tempFolder === true;
        this.workspaceId = saved?.workspace;
        this.specLink = saved?.spec;
        this.typed = saved?.typed === true;

        if (!saved)
            writeSession(chat.chatId, { folders: [], scratch: false });

        // A card added a folder during the turn that just ended: the
        // runtime gets it now, when the next message reopens the conversation.
        if (this.reopenAfterTurn && !chat.working) {

            this.reopenAfterTurn = false;

            await chat.foldersChanged();
        }

        if (!chat.working)
            this.offerMissedSave();

        this.server.chatChanged(chat);
    }

    /**
     * Going back kept the chat as it was under a new id: the copy gets the
     * same folders, and works in the same scratch folder - see
     * `SavedSession.scratchOf`.
     */
    copied(fromId: string, toId: string): void {

        const saved = readSession(fromId);

        writeSession(toId, {
            folders: saved ? [...saved.folders] : [...this.folderList],
            scratch: saved?.scratch ?? this.pinned,
            scratchOf: saved?.scratchOf ?? fromId,
            ...((saved ? saved.tempFolder : this.tempFolder) ? { tempFolder: true as const } : {}),
            ...((saved ? saved.workspace : this.workspaceId) ? { workspace: (saved ? saved.workspace : this.workspaceId)! } : {}),
            // It works in the same session branch folder, which stays the first session's.
            ...(saved?.branch || saved?.branchOf ? { branchOf: saved.branchOf ?? fromId } : {})
        });

        // Its "This session" answers hold in the copy too.
        this.server.answers.copyChat(fromId, toId);
    }

    renamed(chatId?: string): void {

        this.server.renamed(chatId);
    }

    deleted(chatId: string): void {

        this.server.chatDeleted(chatId);
    }

    /** See `ChatHost.leaveDeleted`. A chat in no workspace stays on screen as a new chat. */
    leaveDeleted(): void {

        if (this.chat && this.workspaceId)
            this.server.toWorkspacePage(this.chat, this.workspaceId);
    }

    notify(chat: ChatController, notice: ChatNotice): void {

        this.server.notify(chat, notice);
    }
}
