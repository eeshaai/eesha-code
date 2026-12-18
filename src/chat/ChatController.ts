import { EventWriter } from "../core/events/EventWriter";
import { chatEventsPath } from "../core/events/eventFile";
import { currentEvents, lastSession, lineFrom, RunEvent } from "../core/events/runEvents";
import { logger } from "../core/logging/logger";
import type { AskPermission } from "../core/models/run";
import { loadEngineSettings } from "../core/settings/engineSettings";
import { aiFor, AiPick, aiSourcesFor, configFromSettings } from "../sdd/config/sddConfig";
import { handoverTranscript } from "../sdd/phase/handover";
import { type CallResult, type SessionCall } from "../sdd/phase/runPhase";
import type { ToChatHost, ToChatView } from "../shared/chatMessages";
import type { StageAi } from "../shared/runMessages";
import { offeredRuntimes } from "./aiChoice";
import { type ChatHost, type ChatSurface, TURN_STOPPED } from "./chatHost";
import { listChats } from "./chatHistory";
import { chatPick, defaultRuntimeOf, newChatId, startRuntime } from "./chatRules";
import { respond } from "./chatController/answers";
import { runOwned } from "./chatController/sending";
import { pickOf, postAiChoice, sideJobAi } from "./chatController/aiPick";
import { deleteChats, switchTo } from "./chatController/chatSwitching";
import { backgroundLine, postBackground, postMade, postResume, wake } from "./chatController/background";
import { onMessage } from "./chatController/messages";

/**
 * One chat with an agent, not tied to a spec phase or a workflow step.
 *
 * A turn runs through `ai@1`, the same plugin a phase runs through, so
 * steering files, MCP servers, permissions and settings.json's provider
 * blocks behave as they do there. Every line the turn prints is written
 * to the chat's own events file and drawn on its surface; reopening the
 * surface redraws the thread from that file.
 *
 * No server code in here: everything the server owns - saved values,
 * folders, pop-ups, the diff view - goes through its {@link ChatHost}.
 */

/** Whose lines they are, inside a chat's events file. One chat per file, so one owner. */
export const OWNER = "chat";

/** A chat's own runtime and model - see {@link ChatController.pickOf}. */
export const PICK_PREFIX = "chat.pick:";

/** A chat's own Tools and MCP servers pick - see `chatToolset.ts`. */
export const TOOLSET_PREFIX = "chat.toolset:";

/** The pick the chat's conversation was last opened with, as `toolsetKey` writes it. */
export const APPLIED_PREFIX = "chat.applied:";

/** Names given to chats by hand - see {@link ChatController.renameChat}. */
export const TITLES_KEY = "chat.titles";

/**
 * The file a chat's next message carries, after going back on a runtime
 * whose conversation could not be cut - see {@link ChatController.goBack}.
 * `{ path, lines }`, the path full: the working folder can still change
 * before that message.
 */
export const CARRY_PREFIX = "chat.carry:";

/** What the copy of a chat that went back is called. */
export const BEFORE_GOING_BACK = " (before going back)";

/** One question the agent asked in the running turn that nobody answered yet. */
export interface OpenAsk {

    askId: string;

    /** The question, or a permission card written as text. */
    text: string;

    /** For a permission card: what it asks to run, and our card when our own check asked. */
    permission?: AskPermission;
}

/**
 * How an answer went:
 * - "done": the session took it, and the thread has the answer line.
 * - "gone": nothing waits for it - it was answered already, or the turn
 *   or the session ended.
 * - `{ problem }`: the session refused it, and why.
 */
export type AnswerOutcome = "done" | "gone" | { problem: string };

/**
 * One chat on screen: its thread, its running turn and the session it
 * holds. It is drawn in one browser tab.
 */
export class ChatController {

    surface?: ChatSurface;

    chatId: string;

    events: EventWriter;

    /** A turn is running. One at a time: a message sent meanwhile goes into it. */
    busy = false;

    /**
     * The files the last turn changed are still being listed. The turn
     * is over and `busy` is off, so the person can retry or send again
     * at once; this only holds back what reads or writes the chat's
     * file or its files on disk - see {@link settled}. On a large
     * repository the listing can take minutes.
     */
    settling?: Promise<void>;

    /**
     * What the turn in flight is doing before the agent has the message,
     * for the status line - see {@link setDoing}. Nothing once it is sent.
     */
    doing?: string;

    /**
     * When the turn in flight started, for the status line's clock.
     * Nothing once its message is in the log: the clock counts from that.
     */
    turnSince?: number;

    /**
     * While a turn runs: how many messages of the person the chat had when
     * it started. Those from this one on belong to the running turn, so no
     * side chat can start from them yet.
     */
    turnFrom?: number;

    /** A turn ran a tool - see `endTurn`, which lists changed files only then. */
    toolsRan = false;

    /** Messages waiting for the turn in flight to end - see {@link idle}. */
    private readonly idleWaiters: (() => void)[] = [];

    /** The Compact button's work is running - see `compact` in chatController/sessionCommands.ts. */
    compacting = false;

    /** How many prompt lines this chat has posted - see `sendAndSettle`. */
    promptsPosted = 0;

    cancelRequested = false;

    /** When Stop was first pressed in this turn, so the log can say how long the turn took to end. */
    stopAt?: number;

    /** What stops the turn in flight - the plugin's cancel and any process kill. */
    readonly stops = new Set<() => void>();

    /** Set while old lines are drawn again, so they are not written down twice. */
    private replaying = false;

    /** Its tab was closed: the chat is over, and the turn in flight is stopped. */
    closed = false;

    /**
     * The questions the agent asked in the running turn that nobody
     * answered yet, by ask id, oldest first. Two can be open at once. An
     * answer line closes one - the person's, or the one a stopped turn
     * writes - and the turn's end closes them all.
     */
    readonly asking = new Map<string, OpenAsk>();

    /**
     * The questions whose answer is on its way to the session now. An
     * answer from the session list is refused for these, so one card is
     * never answered twice.
     */
    readonly answering = new Set<string>();

    constructor(
        readonly host: ChatHost,
        chatId: string
    ) {

        this.chatId = chatId;
        this.events = this.writerFor(chatId);
    }

    /** Drawn here from now on. The thread is drawn once the view says it is ready. */
    attach(surface: ChatSurface): void {

        this.surface = surface;
    }

    detach(surface?: ChatSurface): void {

        if (!surface || this.surface === surface)
            this.surface = undefined;
    }

    /** Whether a turn is running. */
    get working(): boolean {

        return this.busy;
    }

    /** Resolves once the last turn's changed files are listed. At once when they are. */
    async settled(): Promise<void> {

        // Again when a newer listing started meanwhile.
        for (let current = this.settling; current; current = this.settling === current ? undefined : this.settling)
            await current;
    }

    /** Resolves once no turn is running. At once when none is. */
    idle(): Promise<void> {

        return this.busy ? new Promise(resolve => { this.idleWaiters.push(resolve); }) : Promise.resolve();
    }

    /**
     * Tells the status line what the turn is doing before the agent has
     * the message: those steps leave no line in the log. Nothing clears
     * it - the message's own line does that, see `sessionHost`.
     */
    setDoing(doing: string | undefined): void {

        if (this.doing === doing)
            return;

        this.doing = doing;

        if (this.busy)
            this.postBusy();
    }

    /** Tells the view whether a turn runs, what it does and since when - see the `busy` message. */
    postBusy(): void {

        this.post({
            type: "busy", running: this.busy,
            ...(this.busy && this.doing ? { doing: this.doing } : {}),
            ...(this.busy && this.turnSince !== undefined ? { since: this.turnSince } : {})
        });
    }

    /** The turn in flight ended: whatever waits in {@link idle} goes on. */
    turnEnded(): void {

        for (const resolve of this.idleWaiters.splice(0))
            resolve();
    }

    /**
     * The newest question the agent asked in the running turn and nobody
     * answered yet - it is stopped until someone does. Nothing when no
     * question is open. The chat list marks such a chat.
     */
    get waiting(): string | undefined {

        return this.waitingAsk?.text;
    }

    /** The same question as {@link waiting}, with its id and, for a permission card, its card. */
    get waitingAsk(): OpenAsk | undefined {

        return [...this.asking.values()].pop();
    }

    /** The question with this id, while it is open and no answer to it is on its way. */
    openAsk(askId: string): OpenAsk | undefined {

        return this.answering.has(askId) ? undefined : this.asking.get(askId);
    }

    /**
     * An answer to one open question from outside the chat's page - the
     * Other sessions popup. It goes the same way as the page's own answer
     * (see `respond`): the session gets the same words, the thread gets
     * the same answer line, and a page showing the chat closes its card.
     */
    async answerOutside(askId: string, answer: string): Promise<AnswerOutcome> {

        if (!this.openAsk(askId))
            return "gone";

        const outcome = await respond(this, askId, answer);

        // The session said no because the question closed meanwhile.
        if (typeof outcome === "object" && !this.asking.has(askId))
            return "gone";

        return outcome;
    }

    /**
     * Whether a runtime has answered in this chat at least once - its
     * conversation is then tied to the folder it started in.
     */
    get started(): boolean {

        return lastSession(this.events.read(), OWNER) !== undefined;
    }

    /** How many messages of the person the chat shows. */
    promptCount(): number {

        return currentEvents(this.events.read()).filter(event => event.kind === "prompt" && event.ownerId === OWNER).length;
    }

    /** The conversation it holds now - the last one a runtime opened in it. Nothing before its first turn. */
    held(): { sessionId: string; provider?: string; model?: string } | undefined {

        return lastSession(this.events.read(), OWNER);
    }

    /** A message from the view it is drawn in. */
    receive(message: ToChatHost): void {

        void onMessage(this, message).catch(error => this.fail((error as Error).message));
    }

    /** Puts `text` in the view's compose box, in place of what it holds. */
    putDraft(text: string): void {

        this.post({ type: "refill", text, files: [] });
    }

    /** The view was emptied for another chat: draw this one into it. */
    async redraw(): Promise<void> {

        this.post({ type: "clearLog" });

        await this.ready();
    }

    /**
     * Its tab was closed: the chat ends. The turn in flight is stopped
     * and the session let go; its file stays, so the history still
     * lists it and it can be opened again.
     */
    async close(): Promise<void> {

        this.closed = true;
        this.surface = undefined;

        this.stop();

        await this.letGo();
    }

    /** Ends the session this chat holds, if this program still holds one. */
    async letGo(): Promise<void> {

        const last = lastSession(this.events.read(), OWNER);

        if (last && this.host.sessions().get(last.sessionId))
            try {

                await this.host.sessions().end(last.sessionId);

            } catch (error) {

                logger.warning(`Chat: could not stop session ${last.sessionId}. ${(error as Error).message}`);
            }
    }

    /** The name the history shows: given by hand, else the first thing asked. */
    title(): string {

        return this.titles()[this.chatId]
            ?? listChats(this.host.historyKey()).find(chat => chat.id === this.chatId)?.title
            ?? "New session";
    }

    /**
     * The chat as Markdown, for Export: the same text a Handover writes
     * to its file - what each side said, and each tool call with the
     * first lines of its output. Only what the chat shows today. Nothing
     * when nobody wrote in it yet.
     */
    exportText(): { title: string; text: string } | undefined {

        const shown = currentEvents(this.events.read());

        if (!shown.some(event => event.kind === "prompt" && event.ownerId === OWNER))
            return undefined;

        const last = shown.reduce<RunEvent | undefined>((found, event) => event.kind === "session" && event.ownerId === OWNER ? event : found, undefined);
        const title = this.title();

        return { title, text: handoverTranscript(shown, OWNER, { title, from: last?.provider, model: last?.model, at: Date.now() }).text };
    }

    get workspace(): string | undefined {

        return this.host.workspace();
    }

    /** Where settings.json is read beside the profile's. */
    get settingsFolder(): string | undefined {

        return this.host.ai.workspaceFolder();
    }

    writerFor(chatId: string): EventWriter {

        return new EventWriter(
            chatEventsPath(this.host.historyKey(), chatId),
            `chat:${chatId}`,
            error => logger.warning(`Chat: could not record an event. ${(error as Error).message}`));
    }

    /** Names given by hand, by chat id. Kept in the chat store beside the picks. */
    titles(): Record<string, string> {

        const stored = this.host.store.get<unknown>(TITLES_KEY);

        return stored && typeof stored === "object" ? stored as Record<string, string> : {};
    }

    /** Puts an earlier chat on screen - the history list's click. Public so the server can open one from outside. */
    async openChat(chatId: string): Promise<void> {

        // Only a chat that is in the list - the id names a file.
        if (!listChats(this.host.historyKey()).some(chat => chat.id === chatId) && chatId !== this.chatId)
            return this.note("That session is gone - it may have been deleted in another window.");

        await switchTo(this, chatId);
    }

    /** See deleteChats in chatController/chatSwitching.ts. */
    deleteChats(chatIds: readonly string[], question: string): Promise<void> {
        return deleteChats(this, chatIds, question);
    }

    /** A fresh view: the thread so far, and everything the compose row needs. */
    async ready(): Promise<void> {

        this.post({ type: "chat", chatId: this.chatId });
        this.replay();

        this.postBusy();
        this.post({ type: "compacting", on: this.compacting });

        postResume(this);

        postBackground(this);

        postMade(this);

        await this.postFeatures();

        await postAiChoice(this);
    }

    /** See postBackground in chatController/background.ts. */
    postBackground(): void {
        return postBackground(this);
    }

    /** See postMade in chatController/background.ts. */
    postMade(): void {
        return postMade(this);
    }

    /** See wake in chatController/background.ts. */
    wake(line: string, text: string, from: "ai" | "job" | "schedule", file?: string): boolean {
        return wake(this, line, text, from, file);
    }

    /** See backgroundLine in chatController/background.ts. */
    backgroundLine(text: string, file?: string): void {
        return backgroundLine(this, text, file);
    }

    /** See postResume in chatController/background.ts. */
    postResume(): void {
        return postResume(this);
    }

    /**
     * settings.json was changed (from the settings page):
     * the flags the view draws by and the runtime list are sent again, so
     * the chat on screen shows the change without being opened again.
     */
    async settingsChanged(): Promise<void> {

        await this.postFeatures();

        await postAiChoice(this);
    }

    /** The feature flags the view draws by. */
    private async postFeatures(): Promise<void> {

        let sessionCost = false;

        try {

            sessionCost = (await loadEngineSettings(this.settingsFolder)).features.sessionCost === true;

        } catch {

            // A broken settings.json is reported by the turn that reads it.
        }

        this.post({ type: "features", sessionCost, paths: true });
    }

    /** The chat's lines, drawn again from its file. */
    replay(): void {

        this.replaying = true;

        try {

            for (const event of currentEvents(this.events.read())) {

                const line = lineFrom(event, OWNER);

                if (line)
                    this.post({ type: "log", text: line.text, stream: line.stream, meta: line });
            }

        } finally {

            this.replaying = false;
        }
    }

    /**
     * What the next turn runs on, and how the picker should show it.
     *
     * The same ladder a phase goes down, with this chat's pick on top
     * of the files - or, with no pick, the default runtime
     * when it is on offer, else the first one on offer (see
     * {@link chatPick} and {@link startRuntime}).
     */
    async resolveAi(): Promise<{ ai: { uses: string; args: Record<string, unknown> }; current: StageAi; own?: AiPick }> {

        if (!this.workspace)
            throw new Error("Open a folder first - the session works in the workspace.");

        const settings = await loadEngineSettings(this.settingsFolder);

        const stored = pickOf(this, this.chatId);

        // A chat with no pick of its own starts on the default runtime
        // when it is on offer, else on the first one on offer. With no
        // `ai.providers` and no `unlisted` from the host, the settings
        // decide, as for a phase.
        const offered = settings.ai.providers ?? (this.host.ai.unlisted ? offeredRuntimes(settings, this.host.ai) : undefined);
        const pick = chatPick(stored, settings.ai.providers, startRuntime(offered, defaultRuntimeOf(settings)));

        // The pick in effect is the chat's own only when `chatPick` kept
        // it; a first-runtime default is the settings speaking.
        const own = stored !== undefined && pick === stored ? stored : undefined;

        // The same config a spec panel builds (see `SddCore.create`),
        // less the styles - a chat runs none.
        const config = configFromSettings({
            sdd: settings.sdd,
            aiDefaults: settings.ai.defaults,
            acpAgents: settings.ai.acpAgents,
            providers: settings.ai.providers,
            aiScopedDefaults: settings.ai.scopedDefaults,
            variables: settings.variables,
            fakeRuntime: settings.features?.fakeRuntime

            // The providers use the permission check.
        }, pick);

        const ai = aiFor(config);
        const sources = aiSourcesFor(config);

        return {
            ai,
            own,
            current: own ? sources : { ...sources, providerFrom: sources.providerFrom === "pick" ? "settings" : sources.providerFrom }
        };
    }

    /** See sideJobAi in chatController/aiPick.ts. */
    sideJobAi(): Promise<{ uses: string; args: Record<string, unknown> }> {
        return sideJobAi(this);
    }

    /** How many command lists were asked for - an older read never posts over a newer one. */
    commandsAsked = 0;

    /** See runOwned in chatController/sending.ts. */
    runOwned(call: SessionCall, check: (result: CallResult) => string | undefined = () => undefined): Promise<CallResult> {
        return runOwned(this, call, check);
    }

    /** Stop: the cooperative flag first, then every registered stop. Public so the server can end the chat. */
    stop(): void {

        if (!this.busy) {

            logger.info(`Chat ${this.chatId}: Stop received, but no turn is running.`);

            return;
        }

        // The first Stop is still ending the turn: one more adds nothing.
        if (this.cancelRequested) {

            logger.info(`Chat ${this.chatId}: Stop received again and ignored - the turn is already stopping.`);

            return;
        }

        logger.info(`Chat ${this.chatId}: Stop received${this.doing ? ` while ${this.doing}` : ""}.`);

        this.stopAt = Date.now();

        // Written once per turn, now and not when the turn ends: on
        // `eesha stop` the server exits soon after this, and the turn's
        // end may never be written. Without this line the chat read as
        // "Finished" after the server came back.
        this.post({ type: "log", stream: "system", text: "Stopped.\n", meta: { kind: TURN_STOPPED } });

        this.cancelRequested = true;

        for (const stop of [...this.stops])
            try {

                stop();

            } catch (error) {

                // One stop throwing must not keep the others from firing.
                logger.warning(`Chat ${this.chatId}: a step of Stop failed. ${(error as Error).message}`);
            }

        // The status line shows that Stop arrived, until the turn ends.
        this.setDoing("stopping");
    }

    /**
     * A saved permission answer was added or removed - from a card in this
     * chat or another one, or from the list in another tab. Sends the
     * compose row's choices again, so "Saved answers (N)" shows the new
     * count.
     */
    async savedAnswersChanged(): Promise<void> {

        await postAiChoice(this);
    }

    /**
     * The folders this chat works in were changed (in the
     * folder list). A session keeps the folders it started with, so the
     * one this program holds is let go, and the next message reopens the
     * conversation with the new folders. Refused while a turn runs: false.
     */
    async foldersChanged(): Promise<boolean> {

        if (this.busy) {

            this.note("Still working - stop the agent first, then change the folders.");

            return false;
        }

        await this.letGo();

        // A notice, so the thread shows it - the person just changed them.
        this.post({
            type: "log", stream: "system", text: "Folders changed - the next message reopens the conversation with them.\n",
            meta: { kind: "notice" }
        });

        return true;
    }

    /**
     * New Session: a new chat with its own file. The old file stays on
     * disk, and the runtime keeps its transcript. The new chat starts on
     * the first runtime again - a pick belongs to the chat it was made in.
     *
     * Refused while a turn runs: that turn is the one being talked to.
     */
    async newChat(): Promise<void> {

        if (this.busy)
            return this.note("Still working - stop the agent first, then start a new session.");

        await switchTo(this, newChatId(Date.now()));
    }

    /** Said in a notice: nothing happened, and the thread is not the place for why. */
    note(text: string): void {

        this.host.note(text);
    }

    /** Into the thread, where the person is looking, and the log. */
    fail(text: string): void {

        logger.error(`Chat: ${text}`);

        this.post({ type: "log", text: `${text}\n`, stream: "stderr", meta: { kind: "error" } });
    }

    post(message: ToChatView): void {

        if (message.type === "log" && message.meta?.kind === "prompt" && !this.replaying)
            this.promptsPosted++;

        if (message.type === "log" && message.meta?.kind === "tool.start" && !this.replaying)
            this.toolsRan = true;

        // The one place a line reaches the view is the one place it is
        // written down - whether or not the view is open right now. The
        // view gets the line as written: a tool call's long texts are in
        // files of their own, so the view and a reopen draw the same.
        if (message.type === "log" && !this.replaying) {

            const kept = this.events.log({
                ownerId: OWNER,
                at: Date.now(),
                stream: message.stream ?? "stdout",
                text: message.text,
                ...message.meta
            });

            if (message.meta && ("wholeInput" in message.meta || "wholeOutput" in message.meta)) {

                const { ownerId: _owner, at: _at, stream: _stream, text: _text, ...meta } = kept;

                message = { ...message, meta };
            }
        }

        // The questions still open - see `waiting`. Never from lines drawn
        // again: those questions were closed long ago.
        if (message.type === "log" && message.meta?.askId && !this.replaying) {

            if (message.meta.kind === "ask")
                this.asking.set(message.meta.askId, {
                    askId: message.meta.askId,
                    text: (message.meta.prompt ?? message.text).trim(),
                    ...(message.meta.permission ? { permission: message.meta.permission } : {})
                });
            else if (message.meta.kind === "answer")
                this.asking.delete(message.meta.askId);
        }

        // Every question, the chat drawn or not - the host may tell the
        // person wherever they are looking.
        if (message.type === "log" && message.meta?.kind === "ask" && !this.replaying)
            this.host.notify(this, { kind: "asked", text: (message.meta.prompt ?? message.text).trim() });

        // Not drawn anywhere right now. A question still needs the
        // person - the agent is stopped until it is answered - so they
        // are told, and Open puts the chat back on screen.
        if (!this.surface) {

            if (message.type === "log" && message.meta?.kind === "ask" && !this.replaying)
                this.host.announceAsk(`chat '${this.title()}'`, message.meta.prompt ?? message.text, message.meta.permission,
                    () => this.host.show(this));

            return;
        }

        try {

            this.surface.post(message);

        } catch {

            // The page went away between the check and the post.
        }
    }
}
