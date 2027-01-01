import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LogLine, RuntimeCommand, TurnChanges } from "../../core/models/run";
import type { BackgroundItem, MadeFile, MadeItem, PromptRef, SavedAnswerRow, SentToolSelection, ToChatHost, ToChatView, ToolsetChoice } from "../../shared/chatMessages";
import type { SentFile } from "../../shared/composeFiles";
import type { ComposeHandover, ComposeTools } from "../ChatView";
import type { ThreadSides } from "../chatView/sideMarks";
import type { ToolTextAsk } from "./toolKinds";
import { HandoverModal, contextStale, runtimeLabel, turnStatus, usageFrom } from "../ChatView";
import SessionPanel, { type SessionExtras } from "./SessionPanel";
import BackgroundStrip from "./BackgroundStrip";
import ChatFooter from "./ChatFooter";
import type { AiChoiceMessage, StageAi } from "../../shared/runMessages";
import ChatView from "../ChatView";
import { repoFolderName, turnHover, turnTitle, withNames } from "../text/changedFiles";
import { type AgentFile, type PendingRepo, agentChangedFiles, changedFileCount, changedTurns, pendingChanges, turnMessages } from "./pendingChanges";
import { markUnsent, sendingLine, withHostLine } from "./sendingLine";
import { fileSearch, pathSearch } from "../fileSearch";
import { ChangedFiles, GoBackModal, TurnChangesList, type GoBackAsk } from "../ui";
import { entryFromLine, type LogEntry } from "../templates/logEntry";
import { readDraft, readSeen, writeDraft, writeSeen } from "./chatSaved";
import { hasNew } from "../chatView/newSince";
import LogPanel from "../templates/LogPanel";
import { fromServer, host } from "../hostApi";

/*
 * The chat's view on the page: `ChatView` fed from one chat's lines.
 * This file is only a message pump; drawing the thread is `ChatView`'s.
 */

/** What the page shows of the chat outside it: how many jobs and wakeups there are, whether a turn runs, and how many files changed. */
export interface ChatProgress {

    /** Jobs running and wakeups waiting. */
    background: number;

    /** While a turn runs: when it started, in ms. The agent pane's head counts the time from it. */
    working?: number;

    /** How many files the turns changed - the count on the drawer's Changes tab. None: no file yet. */
    changed?: number;
}

function post(message: ToChatHost): void {

    host.postMessage(message);
}

/** The compose box's "/" search, over the host. */
const files = fileSearch((requestId, query) => post({ type: "searchFiles", requestId, query }));

/** The compose box's ">" list, over the host - the connectors. */
const paths = pathSearch((requestId, path, query, refresh) => post({ type: "searchPaths", requestId, path, query, ...(refresh ? { refresh } : {}) }));

/** The snapshots a turn is known by, without its file list. */
function turnOf(changed: TurnChanges): Omit<TurnChanges, "files"> {

    return { root: changed.root, before: changed.before, after: changed.after };
}

/**
 * One repository's changes as the library's changed-files parts take them,
 * with the host's own record kept beside. `dropUndone` leaves out the files
 * put back since.
 */
function repoRow(repo: PendingRepo, dropUndone = false) {

    const files = repo.changed.files.filter(file => !dropUndone || !repo.undone.has(file.path)).map(withNames);

    return { root: repo.changed.root, name: repoFolderName(repo.changed.root), files, undone: repo.undone, changed: repo.changed };
}

/**
 * Which of the person's messages a turn is, the way the host counts
 * them: the how-manyth prompt line, from 0. Nothing when the turn is not
 * a prompt line here.
 */
export function promptIndexOf(lines: readonly LogLine[], entryIds: readonly string[], turnId: string): number | undefined {

    const at = entryIds.indexOf(turnId);

    if (at < 0 || lines[at]?.kind !== "prompt")
        return undefined;

    return lines.slice(0, at).filter(line => line.kind === "prompt" && line.pending === undefined).length;
}

/**
 * The compose box always has the runtime, mode and model pickers in its
 * bottom row, names in capital case, and no Usage or context meter
 * buttons - the footer shows both. The changed-files bar always has
 * Review all. The agent's plan is a strip above the message box.
 *
 * @param emptyText   What the empty thread says.
 * @param side        The places on the page for what the chat draws
 *                    outside its thread: the log, every turn's changed
 *                    files, the Session details, the jobs and wakeups,
 *                    and the chat's items of the footer. Each one given
 *                    is drawn into its element; several can show at
 *                    once. Without `jobs`, the jobs and wakeups are a
 *                    strip above the message box.
 * @param footer      The footer's open popup and the drawer's Jobs tab,
 *                    for the items drawn into `side.footer`.
 * @param onProgress  Told how many jobs and wakeups there are, when the
 *                    running turn started and how many files changed,
 *                    each time that changes - the page shows them.
 * @param onAllChanges The changed-files bar's "See all changes": the
 *                    page opens every turn's changes (`side.changes`).
 *                    Absent, the bar has no such button.
 * @param sessionExtras What the Session details show that the chat does
 *                    not know - the connectors, steering files and
 *                    turned-off tools. Drawn with `side.details`.
 * @param onAgentFiles Told the files the chat's turns changed (see
 *                    `agentChangedFiles`) each time that list changes -
 *                    the file tree marks them.
 * @param onTurnMessages Told what was asked for each turn that changed
 *                    files (see `turnMessages`) - the turn diffs show it.
 * @param variant     An evaluation's variant: the pane only shows the
 *                    run. No message box, so nothing is typed or sent
 *                    here and no setup is picked - no Go back, no
 *                    Compact, no Handover. The variant got its message
 *                    and setup when it was made; Stop is in its column's
 *                    head on the Evaluator page.
 * @param aside       A side chat: it has the message box and the model
 *                    picker, but no Go back, no Compact, no Handover, no
 *                    mode, no tools picker and no fork icons.
 * @param sides       The session's side chats, for the fork icon beside
 *                    Copy - see `ChatViewProps.sides`.
 * @param takeSend    Asked with each message before it is sent. True:
 *                    the page took it for itself (a page command such
 *                    as `>spec>new`), so nothing is drawn and nothing
 *                    goes to the agent.
 * @param onOpenToolText Opens one whole text of a tool call in the
 *                    editor - see `ChatViewProps.onOpenToolText`.
 * @param moreLogs    Lines of the spec beside the chat, shown in the log
 *                    with the chat's own.
 * @param onWatch     A command was picked to watch in `side.run`, or
 *                    the watched one is gone - see `ChatViewProps.onWatch`.
 * @param runShown    The drawer is open on `side.run` - see
 *                    `ChatViewProps.runShown`.
 */
export default function ChatPane({ emptyText, side, footer, onProgress, onAllChanges, sessionExtras, onAgentFiles, onTurnMessages, variant, aside, sides, takeSend, composeTop, onOpenToolText, onWatch, runShown, moreLogs }: {
    emptyText: string;
    onOpenToolText?(callId: string, ask: ToolTextAsk, subject: string): void;
    onWatch?(watching: boolean): void;
    runShown?: boolean;

    /** Drawn first above the message box, always - the work item line of a workspace with its own worktree. */
    composeTop?: React.ReactNode;
    takeSend?(text: string): boolean;
    variant?: boolean;
    aside?: boolean;
    moreLogs?: readonly LogEntry[];
    sides?: ThreadSides;
    side: { logs?: HTMLElement; changes?: HTMLElement; details?: HTMLElement; jobs?: HTMLElement; footer?: HTMLElement; run?: HTMLElement };
    footer?: { open?: string; onOpen(key: string | undefined): void; jobsShown: boolean; onJobs(): void };
    onProgress?(progress: ChatProgress): void;
    onAllChanges?(): void;
    sessionExtras?: SessionExtras;
    onAgentFiles?(files: AgentFile[]): void;
    onTurnMessages?(messages: Record<string, string>): void;
}) {

    const [lines, setLines] = useState<LogLine[]>([]);
    const [running, setRunning] = useState(false);

    // What the host says the turn does before the message is sent - see `busy`.
    const [doing, setDoing] = useState<string>();

    // When the running turn started, until its message is in the log - see `busy`.
    const [turnSince, setTurnSince] = useState<number>();

    // The Compact button's work is running - see the `compacting` message.
    const [compacting, setCompacting] = useState(false);

    // A stopped plan waits on this phase chat: the thread offers Resume.
    const [resumable, setResumable] = useState(false);

    const [ai, setAi] = useState<{ choice: AiChoiceMessage; current: StageAi; locked?: boolean } | undefined>();
    const [sessionCost, setSessionCost] = useState(false);

    /** The host has a ">" list - see `ChatHost.searchPaths`. */
    const [pathsOn, setPathsOn] = useState(false);

    /** What the Tools and MCP servers pickers offer, and this chat's pick. */
    const [toolset, setToolset] = useState<ToolsetChoice | undefined>();

    /**
     * What is typed in the compose box. Kept here so the host can add
     * text to it (`addText`) or put a message back in it (`refill`).
     */
    const [draft, setDraft] = useState("");

    /**
     * The chat on screen, once the host has said which. What is typed and
     * not sent is kept under it in this browser, and so is when it was
     * last on screen (chatSaved.ts). A variant's column keeps neither.
     */
    const savedChat = useRef<string>(undefined);

    // Saved right here, not only in an effect: the box hands over its last
    // letters as it is taken down, when no effect runs any more.
    const changeDraft = useCallback((text: string) => {

        setDraft(text);

        if (savedChat.current)
            writeDraft(savedChat.current, text);
    }, []);

    // Text the host put in the box is kept too.
    useEffect(() => {

        if (savedChat.current)
            writeDraft(savedChat.current, draft);

    }, [draft]);

    /** When the chat went off screen. Nothing while it is on screen, and for a chat never shown before. */
    const leftAt = useRef<number>(undefined);

    /** The chat is back on screen and was left at this time: to look whether the agent did something since. */
    const [backFrom, setBackFrom] = useState<number>();

    /** The time the "New since you left" line stands for. Nothing: no line. */
    const [newFrom, setNewFrom] = useState<number>();

    /** Goes up each time Find in this chat is asked for. */
    const [findAsk, setFindAsk] = useState(0);

    /** Files sent in with `addFiles` that the compose box has not taken yet. */
    const [addedFiles, setAddedFiles] = useState<{ path: string; name?: string }[] | undefined>();

    /** The runtime's slash commands, as last kept in its file - see the `commands` message. */
    const [commands, setCommands] = useState<RuntimeCommand[]>([]);

    /** The go-back dialog, open: the message, and what the host said going back would do. */
    const [goBackAsk, setGoBackAsk] = useState<(GoBackAsk & { prompt: PromptRef }) | undefined>();

    /** The saved answers list, open: the rows the host sent last. */
    const [saved, setSaved] = useState<{ answers: SavedAnswerRow[]; chat: string; folder: string } | undefined>();

    /** This chat's wakeups waiting and jobs running - the drawer's Jobs tab, or a strip above the message box. */
    const [background, setBackground] = useState<BackgroundItem[]>([]);

    /** What this chat's connector writes made - the footer's list. */
    const [made, setMade] = useState<MadeItem[]>([]);
    const [madeFiles, setMadeFiles] = useState<MadeFile[]>([]);

    /** The Handover window opened from the footer's context popup. */
    const [handoverOpen, setHandoverOpen] = useState(false);

    /**
     * Sends a message: the Send button, and the host's `sendText`. Kept in
     * a ref so the message handler, set up once, uses this render's
     * `takeSend`. A variant's column sends nothing.
     */
    const send = useRef<(text: string, files?: SentFile[], tools?: SentToolSelection) => void>(() => undefined);

    send.current = (text, files, tools) => {

        if (variant)
            return;

        // A page command: the page acts on it, the agent never sees it.
        if (takeSend?.(text))
            return;

        // Writing back means the new part was read.
        setNewFrom(undefined);

        // Drawn now, as "Sending…": the host logs the real line only once
        // the message has gone, which on a new turn is after the session
        // has started. The real line takes its place, or `unsent` marks
        // it. Attachments show on the real line.
        setLines(current => [...current, sendingLine(text)]);

        post({ type: "send", text, files, ...(tools ? { tools } : {}) });
    };

    useEffect(() => {

        /*
         * Log lines land in batches, one state update per paint, the same
         * as the spec panel: an answer streams up to ten deltas a second,
         * and each one was otherwise a render of the whole thread.
         */
        let queued: LogLine[] = [];
        let frame: number | undefined;
        let backstop: ReturnType<typeof setTimeout> | undefined;

        // The chat's saved lines are arriving: kept until the last one is
        // here, then drawn in one go. Drawn in pieces, a long chat jumped
        // while it loaded and did not end at its newest message.
        let replaying = false;

        const flush = (): void => {

            if (frame !== undefined)
                cancelAnimationFrame(frame);

            if (backstop !== undefined)
                clearTimeout(backstop);

            frame = undefined;
            backstop = undefined;

            if (!queued.length)
                return;

            const arrived = queued;

            queued = [];

            setLines(current => arrived.reduce<LogLine[]>((next, line) => withHostLine(next, line), current));
        };

        const onMessage = (event: MessageEvent<ToChatView>) => {

            if (!fromServer(event))
                return;

            const message = event.data;

            if (message.type === "log") {

                queued.push({
                    ownerId: "chat",
                    text: message.text,
                    stream: message.stream ?? "stdout",
                    at: Date.now(),
                    ...message.meta
                });

                if (replaying)
                    return;

                if (frame === undefined)
                    frame = requestAnimationFrame(flush);

                if (backstop === undefined)
                    backstop = setTimeout(flush, 100);

                return;
            }

            // Lines first, so a clear or a busy keeps its place in the order.
            flush();

            if (message.type === "replay")
                replaying = message.on;

            // Another chat on screen, new or reopened.
            else if (message.type === "clearLog") {

                // A replay the lost connection cut short ends here.
                replaying = false;

                setLines([]);
                setAddedFiles(undefined);
                setSaved(undefined);
                setBackground([]);
                setMade([]);
                setMadeFiles([]);
            }

            // The chat on screen: the page keeps its id in the address.
            else if (message.type === "chat") {

                host.setState({ chatId: message.chatId });

                // Sent again after the server came back: nothing to read then.
                if (!variant && savedChat.current !== message.chatId) {

                    savedChat.current = message.chatId;
                    leftAt.current = readSeen(message.chatId);

                    const kept = readDraft(message.chatId);

                    setDraft(prior => prior || kept);
                }
            }

            else if (message.type === "toolset")
                setToolset(message.choice);

            else if (message.type === "find")
                setFindAsk(count => count + 1);

            else if (message.type === "addFiles")
                setAddedFiles(prior => [...(prior ?? []), ...message.files]);

            // At the end of what is typed, a blank line apart.
            else if (message.type === "addText")
                setDraft(prior => prior.trim() ? `${prior.replace(/\s+$/, "")}\n\n${message.text}\n` : `${message.text}\n`);

            // The same as typing it and pressing Send.
            else if (message.type === "sendText")
                send.current(message.text);

            else if (message.type === "goBackInfo")
                setGoBackAsk({
                    prompt: message.prompt, files: message.files, about: message.about,
                    ...(message.text !== undefined ? { text: message.text } : {})
                });

            // After going back: the message, back in the box to send again.
            else if (message.type === "refill") {

                setDraft(message.text);
                setAddedFiles(message.files.length ? message.files : undefined);
            }

            else if (message.type === "unsent")
                setLines(current => markUnsent(current, message));

            else if (message.type === "busy") {

                setRunning(message.running);
                setDoing(message.running ? message.doing : undefined);
                setTurnSince(message.running ? message.since : undefined);

                // The first one comes right after the chat's saved lines,
                // so what came since the last visit is here to look at.
                if (leftAt.current !== undefined && document.visibilityState === "visible") {

                    setBackFrom(leftAt.current);
                    leftAt.current = undefined;
                }
            }

            else if (message.type === "compacting")
                setCompacting(message.on);

            else if (message.type === "resumable")
                setResumable(message.on);

            // A later message without the model lists keeps the lists
            // already in hand, so the model field never flickers.
            else if (message.type === "aiChoice")
                setAi(prior => ({
                    current: message.current,
                    ...(message.locked ? { locked: true } : {}),
                    choice: {
                        ...message.choice,
                        models: message.choice.models ?? prior?.choice.models,
                        modes: message.choice.modes ?? prior?.choice.modes
                    }
                }));

            else if (message.type === "commands")
                setCommands(message.commands);

            else if (message.type === "background")
                setBackground(message.items);

            else if (message.type === "made") {

                setMade(message.items);
                setMadeFiles(message.files);
            }

            // Sent when the list is opened, and again after a removal.
            else if (message.type === "savedAnswers")
                setSaved({ answers: message.answers, chat: message.chat, folder: message.folder });
            else if (message.type === "fileMatches")
                files.receive(message.requestId, message.files);
            else if (message.type === "pathMatches")
                paths.receive(message.requestId, message.items);
            else if (message.type === "features") {

                setSessionCost(message.sessionCost);
                setPathsOn(message.paths === true);
            }
        };

        window.addEventListener("message", onMessage);
        post({ type: "ready" });

        return () => {

            window.removeEventListener("message", onMessage);

            queued = [];
            flush();
        };
    }, []);

    // The time the chat goes off screen: another browser tab in front, the
    // window minimized or fully covered, another session opened, a reload.
    useEffect(() => {

        const leave = (): void => {

            if (!savedChat.current || leftAt.current !== undefined)
                return;

            leftAt.current = Date.now();
            writeSeen(savedChat.current, leftAt.current);
        };

        const onVisible = (): void => {

            if (document.visibilityState === "hidden")
                return leave();

            if (leftAt.current !== undefined)
                setBackFrom(leftAt.current);

            leftAt.current = undefined;
        };

        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("pagehide", leave);

        return () => {

            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("pagehide", leave);

            if (document.visibilityState === "visible")
                leave();
        };
    }, []);

    // Back on screen: the line shows only when the agent did something
    // meanwhile. Work it does from now on is seen as it comes.
    useEffect(() => {

        if (backFrom === undefined)
            return;

        setNewFrom(hasNew(lines, backFrom) ? backFrom : undefined);
        setBackFrom(undefined);

    }, [backFrom]);

    /** The newest turn's changed files still waiting on Keep or Undo - one entry per repository. */
    const pending = useMemo(() => pendingChanges(lines), [lines]);

    /** Every turn that changed files - only worked out while the drawer shows them. */
    const showTurns = side.changes !== undefined;

    const turns = useMemo(() => showTurns ? changedTurns(lines) : [], [lines, showTurns]);

    // The same, in the library parts' shape.
    const pendingRows = useMemo(() => pending.map(repo => repoRow(repo, true)), [pending]);

    const turnRows = useMemo(() => turns.map(turn => ({ key: turn.key, title: turnTitle(turn.message), hover: turnHover(turn.message), repos: turn.repos.map(repo => repoRow(repo)) })), [turns]);

    /** How many files the turns changed, each once - the drawer's Changes count and its head. */
    const changedCount = useMemo(() => changedFileCount(lines), [lines]);

    // The files the turns changed, for the host - told only when the list
    // itself changes, not on every new line of the thread.
    const tellAgentFiles = useRef(onAgentFiles);
    tellAgentFiles.current = onAgentFiles;

    const wantAgentFiles = onAgentFiles !== undefined;

    const agentFiles = useMemo(() => wantAgentFiles ? JSON.stringify(agentChangedFiles(lines)) : "[]", [lines, wantAgentFiles]);

    useEffect(() => {

        if (wantAgentFiles)
            tellAgentFiles.current?.(JSON.parse(agentFiles) as AgentFile[]);

    }, [agentFiles, wantAgentFiles]);

    // What each turn was asked, the same way.
    const tellTurnMessages = useRef(onTurnMessages);
    tellTurnMessages.current = onTurnMessages;

    const wantTurnMessages = onTurnMessages !== undefined;

    const asked = useMemo(() => wantTurnMessages ? JSON.stringify(turnMessages(lines)) : "{}", [lines, wantTurnMessages]);

    useEffect(() => {

        if (wantTurnMessages)
            tellTurnMessages.current?.(JSON.parse(asked) as Record<string, string>);

    }, [asked, wantTurnMessages]);

    // In the library's terms. The pick is a new object only when the host
    // sends a new one, so a redraw never resets a picker mid-click.
    const composeTools = useMemo((): ComposeTools | undefined => toolset && {
        tools: toolset.tools.map(tool => ({ id: tool.id, name: tool.id, ...(tool.description ? { description: tool.description } : {}) })),
        mcpServers: toolset.servers.map(server => ({
            id: server.id, name: server.id, status: "online" as const,
            ...(server.description ? { description: server.description } : {})
        })),
        selection: {
            autoTools: toolset.autoTools,
            enabledToolIds: toolset.enabledTools,
            autoMcpServers: toolset.autoServers,
            enabledMcpServerIds: toolset.enabledServers
        }
    }, [toolset]);

    // Started: a message has gone out. From then on the runtime is
    // locked, and changed only through Handover or a new chat.
    const started = useMemo(() => lines.some(line => line.kind === "prompt" && line.pending === undefined), [lines]);

    const entries = useMemo(() => lines.map((line, index) => entryFromLine(line, index, "chat")), [lines]);

    /** The log as the drawer shows it: this chat's lines and `moreLogs`, by time. */
    const logged = useMemo(
        () => side.logs && moreLogs?.length ? [...entries, ...moreLogs].sort((left, right) => left.at - right.at) : entries,
        [entries, moreLogs, side.logs]);

    // What the Session panel shows of the charges, the context and the account.
    const sessionUsage = useMemo(() => usageFrom(entries), [entries]);

    // The background count, the running turn and the changed files, for
    // the page - told only when they change, not on every new line of the
    // thread.
    const tellProgress = useRef(onProgress);
    tellProgress.current = onProgress;

    // When the running turn started - the same time the status line counts from.
    const status = useMemo(() => turnStatus(entries, running, doing, turnSince), [entries, running, doing, turnSince]);

    const progress = JSON.stringify({
        background: background.length,
        ...(status?.state === "working" ? { working: status.since } : {}),
        ...(changedCount ? { changed: changedCount } : {})
    });

    useEffect(() => {

        tellProgress.current?.(JSON.parse(progress) as ChatProgress);

    }, [progress]);

    /** Handover - the same for the compose box's picker and the footer's context popup. */
    const handover: ComposeHandover | undefined = started && !variant && !aside
        ? {
            onStart: pick => post({ type: "handover", ...pick }),
            onModels: provider => post({ type: "listModels", provider })
        }
        : undefined;

    return (
        <div className="chat-pane">
            <ChatView
                entries={entries}
                emptyText={emptyText}
                running={running}
                doing={doing}
                turnSince={turnSince}
                resumable={resumable}
                showCost={sessionCost}
                // A variant's column has no message box: nothing is sent from it.
                onSend={variant ? undefined : (text, sent, tools) => send.current(text, sent, tools)}
                onAnswer={(askId, answer) => post({ type: "answer", askId, answer })}
                sides={sides}
                composePlaceholder={aside ? "Ask on the side" : undefined}
                onGoBack={variant || aside ? undefined : (turnId, text, edited) => {

                    const index = promptIndexOf(lines, entries.map(entry => entry.id), turnId);

                    if (index !== undefined)
                        post({ type: "goBackCheck", prompt: { index, text }, ...(edited !== undefined ? { text: edited } : {}) });
                }}
                onStop={() => post({ type: "cancel" })}
                onCompact={variant || aside ? undefined : summarise => post({ type: "compact", ...(summarise ? { summarise } : {}) })}
                compacting={compacting}
                onStopCommand={(callId, reason) => post({ type: "stopCommand", callId, ...(reason ? { reason } : {}) })}
                onOpenToolText={onOpenToolText}
                runHost={side.run}
                onWatch={onWatch}
                runShown={runShown}
                stopTitle="Stop the agent"
                composeDraft={draft}
                onComposeDraftChange={changeDraft}
                newFrom={newFrom}
                findAsk={findAsk}
                composeAddFiles={addedFiles}
                onComposeFilesAdded={() => setAddedFiles(undefined)}
                searchFiles={files.search}
                searchPaths={pathsOn ? paths.search : undefined}
                composeCommands={commands}
                onOpenFile={path => post({ type: "open", path })}
                onOpenContextFile={path => post({ type: "openContextFile", path })}
                onRefreshModels={provider => post({ type: "refreshModels", provider })}
                composeAi={ai
                    ? {
                        current: ai.current,
                        // A side chat's mode is fixed: it only reads.
                        choice: aside ? { ...ai.choice, modes: undefined } : ai.choice,
                        onPick: pick => post({ type: "setAiChoice", pick }),
                        locked: started || aside === true || ai.locked === true,
                        ...(ai.locked ? { held: true } : {}),
                        ...(handover ? { handover } : {})
                    }
                    : undefined}
                composeLevels={ai?.choice.levels?.[ai.current.provider]
                    ? {
                        level: ai.choice.levels[ai.current.provider].level,
                        acp: ai.choice.levels[ai.current.provider].acp,
                        runtimeName: runtimeLabel(ai.current.provider),
                        savedAnswers: ai.choice.savedAnswers ?? 0,
                        onPick: level => post({ type: "setPermissionLevel", provider: ai.current.provider, level }),
                        onSavedAnswers: () => post({ type: "listSavedAnswers" })
                    }
                    : undefined}
                savedAnswers={saved
                    ? {
                        ...saved,
                        onRemove: id => post({ type: "removeSavedAnswer", id }),
                        onClose: () => setSaved(undefined)
                    }
                    : undefined}
                composeHeader={(pending.length && !running) || (background.length && !side.jobs) || composeTop
                    ? (
                        <>
                            {composeTop}

                            {/* Wakeups waiting and jobs running, when the page has no drawer for them - a variant has none. */}
                            {!variant && !side.jobs && <BackgroundStrip items={background} onAct={(action, id) => post({ type: "background", action, id })} />}

                            {pending.length && !running
                                ? (
                                    <ChangedFiles
                                        repos={pendingRows}
                                        onDiff={(repo, path) => post({ type: "diffFile", changed: turnOf(repo.changed), path })}
                                        onUndo={(repo, paths) => post({ type: "undoFiles", changed: repo.changed, paths })}
                                        onReviewAll={left => post({ type: "reviewFiles", changes: left.map(one => ({ ...one.repo.changed, files: one.files.map(file => ({ path: file.path, status: file.status })) })) })}
                                        {...(onAllChanges ? { onSeeAll: onAllChanges } : {})}
                                        onKeep={() => {

                                            for (const repo of pending)
                                                post({ type: "keepFiles", changed: turnOf(repo.changed) });
                                        }} />
                                )
                                : null}
                        </>
                    )
                    : undefined}
                composeAiInToolbar
                composeCapitalNames
                showMeters={false}
                composeTools={aside ? undefined : composeTools} />

            <GoBackModal
                ask={goBackAsk}
                onClose={() => setGoBackAsk(undefined)}
                onConfirm={restoreFiles => {

                    if (goBackAsk)
                        post({
                            type: "goBack", prompt: goBackAsk.prompt, restoreFiles,
                            ...(goBackAsk.text !== undefined ? { text: goBackAsk.text } : {})
                        });

                    setGoBackAsk(undefined);
                }} />

            {ai && handover
                ? (
                    <HandoverModal
                        show={handoverOpen}
                        current={ai.current}
                        choice={ai.choice}
                        handover={handover}
                        refreshModels={provider => post({ type: "refreshModels", provider })}
                        onClose={() => setHandoverOpen(false)} />
                )
                : null}

            {side.footer && footer && createPortal(
                <ChatFooter
                    entries={entries}
                    background={background}
                    made={made}
                    files={madeFiles}
                    onOpenFile={path => post({ type: "open", path })}
                    context={sessionUsage.context}
                    session={sessionUsage.session}
                    sessionModels={sessionUsage.sessionModels}
                    accounts={sessionUsage.accounts}
                    showCost={sessionCost}
                    {...(!variant ? { compact: { onCompact: () => post({ type: "compact" }), busy: running, compacting, stale: contextStale(entries) } } : {})}
                    {...(ai && handover ? { onHandover: () => setHandoverOpen(true) } : {})}
                    onOpenContextFile={path => post({ type: "openContextFile", path })}
                    onSignInMcp={server => post({ type: "signInMcp", server })}
                    open={footer.open}
                    onOpen={footer.onOpen}
                    jobsShown={footer.jobsShown}
                    onJobs={footer.onJobs} />,
                side.footer)}

            {side.jobs && createPortal(
                background.length
                    ? <BackgroundStrip items={background} onAct={(action, id) => post({ type: "background", action, id })} />
                    : <p className="eesha-drawer-empty">No background jobs or wakeups in this session.</p>,
                side.jobs)}

            {side.logs && createPortal(
                <div className="log-tab">
                    <LogPanel entries={logged} loading={running} />
                </div>,
                side.logs)}

            {side.changes && createPortal(
                <>
                    {/* Only the agent's own changes are here: what you changed by hand is in the Git view. */}
                    {turnRows.length
                        ? (
                            <p className="eesha-tab-head">
                                <strong>{changedCount === 1 ? "1 file changed" : `${changedCount} files changed`}</strong> · By the AI in this session. Your own edits are in Git.
                            </p>
                        )
                        : null}
                    <TurnChangesList
                        turns={turnRows}
                        onDiff={(repo, path, now) => post({ type: now ? "diffFile" : "diffTurn", changed: turnOf(repo.changed), path })}
                        onUndo={(repo, path) => post({ type: "undoFiles", changed: repo.changed, paths: [path] })} />
                </>,
                side.changes)}

            {side.details && createPortal(
                <SessionPanel
                    entries={entries}
                    runtime={ai?.current.provider}
                    onSignInMcp={server => post({ type: "signInMcp", server })}
                    onOpenFile={path => post({ type: "open", path })}
                    extras={sessionExtras ?? {}} />,
                side.details)}
        </div>
    );
}
