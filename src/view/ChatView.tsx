import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { latestPlan } from "./chat/PlanStrip";
import { Button, ChatResume, UsageButton, ChatIntro, ContextWindowButton, PlanStrip, ElapsedTimer, MessageJumpButtons } from "./ui";
import { type ToolTextAsk, WatchedCommand } from "./chat/toolKinds";
import { elapsedText } from "./templates/runList";
import type { ToolSelection } from "./ui";
import type { SentFile } from "../shared/composeFiles";
import type { ChatViewProps } from "./chatView/props";
import { UsageDialog, shownSpend, usageFrom } from "./chatView/usage";
import { contextPanel, contextSegments, contextStale, type ContextCompact } from "./chatView/contextUsage";
import { TURN_STEP, askBatches, callById, callSubject, firstDrawn, newestWatchable, turnsFrom, type ProseTurn, type Turn } from "./chatView/turns";
import { StatusMark, SubagentFold, TurnRow, reuseTurns } from "./chatView/turnRows";
import { RESUME_MESSAGE, retrySend, retryTurnId, showsResume, turnStatus } from "./chatView/turnStatus";
import { jumpTargets, namesSpeaker, threadBlocks, threadRows } from "./chatView/thread";
import { StopCommandModal } from "./chatView/StopCommandModal";
import { SavedAnswers } from "./chatView/levelPicker";
import { AskCard } from "./chatView/askCards";
import { ComposeBox } from "./chatView/ComposeBox";
import { sideMark, sideSpots } from "./chatView/sideMarks";
import { clearMarks, findRows, markFound, turnsToReach } from "./chatView/find";
import { FindBar } from "./chatView/FindBar";
import { newRowAt } from "./chatView/newSince";

export { type ComposeAi, type ComposeHandover, type ComposeLevels, type ComposeTools, type ChatViewProps } from "./chatView/props";
export { CUT_OFF, TURN_STEP, firstDrawn, watchable, newestWatchable, turnsFrom, thinkingFirst } from "./chatView/turns";
export { type TurnStatus, turnStatus, RETRY_MESSAGE, RESUME_MESSAGE, showsResume, retryTurnId, retrySend } from "./chatView/turnStatus";
export { hiddenInThread, threadRows, namesSpeaker, type ThreadBlock, threadBlocks, subagentSummary, jumpTargets } from "./chatView/thread";
export { resolveAnswer } from "./chatView/askCards";
export { runtimeLabel, runtimeOption, modelOptionsOf, listedModelOf, modeChoiceOf, pickWith, DEFAULT_EFFORT, effortChoiceOf, providerPartsOf, HandoverModal } from "./chatView/aiPickers";
export { StopCommandModal } from "./chatView/StopCommandModal";
export { type SavedAnswersList } from "./chatView/levelPicker";
export { isAccountUsage, spendsText, spendText, shownSpend, tokenText, modelFlow, usageFrom } from "./chatView/usage";
export { contextPanel, COMPACT_FROM_PERCENT, compactReady, type ContextCompact, contextSegments, contextStale, shortPaths } from "./chatView/contextUsage";

/**
 * How close to the bottom, in pixels, still counts as at the bottom -
 * so the thread keeps following new text. A smaller number would let
 * one nudge of the mouse wheel stop it following.
 */
const NEAR_BOTTOM = 40;

export default function ChatView({
    entries, emptyText, onAnswer, onRerun, onGoBack, sides, onSend, searchFiles, searchPaths, onStop, stopTitle, onOpenFile, onOpenContextFile, running, doing, turnSince, resumable, composeDraft, onComposeDraftChange, composePresets,
    composeAi, composeAiInToolbar, composeCapitalNames, showMeters = true, onRefreshModels, composeLevels, savedAnswers, composeTools, composeHeader, composeAddFiles, onComposeFilesAdded, composeCommands, composeSendOff, composePlaceholder,
    spentBefore, modelsBefore, phaseUsage, showCost, onCompact, compacting, onStopCommand, onOpenToolText, runHost, onWatch, runShown, newFrom, findAsk = 0
}: ChatViewProps) {

    // What the session has cost so far, what its last turn cost, which
    // models it spent that on, and how full its window is - see
    // {@link Meter}. All read off the lines: bills added up, the last
    // bill kept on its own, the newest window report kept.
    const usage = useMemo(() => usageFrom(entries, spentBefore, modelsBefore), [entries, spentBefore, modelsBefore]);

    // The Usage dialog is open. Held here, not in the button: the button
    // moves between the compose box and the line above it, and the dialog
    // must stay open across that move.
    const [usageOpen, setUsageOpen] = useState(false);

    // The files attached in the compose box. Held here because a question
    // card takes the box off the page, and the files must still be there after.
    const heldFiles = useRef<readonly File[]>([]);

    // The Compact button in the meter's panel - see `onCompact`.
    const compact: ContextCompact | undefined = onCompact
        ? { onCompact, busy: running === true, compacting: compacting === true, stale: contextStale(entries) }
        : undefined;

    // Built once per change to the log, and finished turns keep the
    // object they had last time - see `reuseTurns`. Without both, a
    // streamed chunk re-parsed every turn's markdown in the thread.
    const drawn = useRef<readonly Turn[]>([]);

    // The rows drawn last time - a joined tool block keeps its object
    // while nothing in it changed (see `threadRows`).
    const drawnRows = useRef<readonly Turn[]>([]);

    const turns = useMemo(() => {

        const next = reuseTurns(drawn.current, turnsFrom(entries, running));

        drawn.current = next;

        return next;

    }, [entries, running]);

    // The row callbacks, with one identity for the life of the thread.
    // The callers' own change every render (they close over the run
    // view's state), and a fresh callback would re-draw every row.
    // These read the newest ones at call time instead.
    const onSide = sides?.onPick;
    const latest = useRef({ onRerun, onGoBack, onOpenFile, onSend, onOpenToolText, onWatch, onSide, onCompact });
    latest.current = { onRerun, onGoBack, onOpenFile, onSend, onOpenToolText, onWatch, onSide, onCompact };

    // The messages a side chat can start from - only where there are side chats.
    const withSides = sides !== undefined;
    const spots = useMemo(() => withSides ? sideSpots(entries, turns) : undefined, [withSides, entries, turns]);
    const latestSpots = useRef(spots);
    latestSpots.current = spots;

    const pickSide = useCallback((turnId: string) => {

        const spot = latestSpots.current?.get(turnId);

        if (spot)
            latest.current.onSide?.(spot);
    }, []);

    const rerun = useCallback((prompt: string) => latest.current.onRerun?.(prompt), []);
    const goBack = useCallback((turnId: string, text: string, edited?: string) => latest.current.onGoBack?.(turnId, text, edited), []);
    const openFile = useCallback((path: string) => latest.current.onOpenFile?.(path), []);
    const summarise = useCallback(() => latest.current.onCompact?.(true), []);
    const openToolText = useCallback((callId: string, ask: ToolTextAsk, subject: string) => latest.current.onOpenToolText?.(callId, ask, subject), []);

    // The command shown in the drawer's Run tab, by its call id.
    const [watched, setWatched] = useState<string>();

    // The one the drawer shows now: open, and on the Run tab.
    const shownRun = runShown ? watched : undefined;
    const shownRunNow = useRef(shownRun);
    shownRunNow.current = shownRun;

    // The drawer button on a row. On the command the drawer shows now, it
    // closes the drawer, and new commands stop taking it over.
    const watch = useCallback((callId: string) => {

        if (callId === shownRunNow.current) {

            setWatched(undefined);
            latest.current.onWatch?.(false);
            return;
        }

        setWatched(callId);
        latest.current.onWatch?.(true);
    }, []);

    // Follow: while the drawer is open on the Run tab, a command that
    // starts later in this chat takes it over. Only when a new one starts,
    // so an older one you picked stays until then.
    const newestRun = running === true ? newestWatchable(turns) : undefined;

    useEffect(() => {

        if (newestRun && shownRunNow.current !== undefined && newestRun !== shownRunNow.current)
            setWatched(newestRun);

    }, [newestRun]);

    // The call whose Stop was pressed: the "Stop this command?" dialog is
    // open for it - see `StopCommandModal`.
    const [stopping, setStopping] = useState<string>();
    const askStop = useCallback((callId: string) => setStopping(callId), []);

    const retryId = retryTurnId(turns, running, onSend !== undefined);

    // Whether there is a message of yours for ↑ and ↓ to go to.
    const hasYours = turns.some(turn => turn.shape === "user");

    // The agent's newest plan, for the strip above the compose box.
    const plan = useMemo(() => latestPlan(entries), [entries]);

    const resume = showsResume(resumable, running, onSend !== undefined, retryId);

    // The agent's newest finished answer carries the time it was
    // written. One stamp, not one per line: what the thread needs to
    // say is when the agent last spoke. A live turn is skipped - it
    // has no actions row yet, and its time is still moving.
    let stampedId: string | undefined;

    for (let index = turns.length - 1; index >= 0 && stampedId === undefined; index--)
        if (turns[index].shape === "ai" && !(turns[index] as ProseTurn).live)
            stampedId = turns[index].id;

    // A question with no answer on it is still waiting - the same rule
    // replay uses. The oldest one, since it has waited longest: only it
    // gets the box, so the person answers a batch of questions one at a
    // time rather than juggling several boxes at once.
    const waiting = turns.find(turn => turn.shape === "ask" && turn.answer === undefined);

    // Whether that question can still be answered in place. Only while
    // the turn that asked it is running in this window: `respond` needs
    // the session that raised it, and that session is held only for the
    // length of the turn. A question left open by a turn that has ended
    // (the window was closed, the machine restarted) has nothing to
    // answer into - and it must not hide the compose box, since the
    // compose box is the one path that reopens the conversation and
    // carries it on. Without this, a restart mid-question locked the
    // phase: the card blocked the box, and the card's own Send found no
    // session.
    //
    // A lasting question (our own question tool's, on Kiro) is the
    // exception: the server keeps it, and an answer goes as the person's
    // next message. It stays open after its turn, above the compose box.
    const askLive = waiting !== undefined && (running === true || (waiting.shape === "ask" && waiting.lasting === true));
    const askBesideBox = askLive && running !== true;

    // What the thread draws: hidden questions left out, the tool blocks
    // on either side of one joined.
    const rows = reuseTurns(drawnRows.current, threadRows(turns, askLive, onAnswer !== undefined));

    drawnRows.current = rows;

    // Only the newest turns are drawn, so a long chat opens fast - see
    // {@link TURN_STEP}. Back to that many when another chat shows.
    const [turnsShown, setTurnsShown] = useState(TURN_STEP);
    const firstEntryId = entries[0]?.id;

    useEffect(() => setTurnsShown(TURN_STEP), [firstEntryId]);

    const drawFrom = firstDrawn(rows, turnsShown);
    const hiddenTurns = rows.slice(0, drawFrom).filter(turn => turn.shape === "user").length;

    // The row the "New since you left" line goes above.
    const newAt = newRowAt(rows, newFrom);

    // Find in this chat: open, what is searched, and the found message
    // shown, by its row's id. Without one: the newest found.
    const [finding, setFinding] = useState(false);
    const [query, setQuery] = useState("");
    const [foundId, setFoundId] = useState<string>();

    const found = finding ? findRows(rows, query) : [];
    const foundNow = Math.max(0, found.findIndex(index => rows[index].id === foundId));
    const foundRow: number | undefined = found[foundNow];

    useEffect(() => {

        if (findAsk > 0)
            setFinding(true);

    }, [findAsk]);

    // A row further up than the turns drawn: enough turns are drawn to reach it.
    const reach = Math.min(newAt ?? drawFrom, foundRow ?? drawFrom);

    useEffect(() => {

        if (reach < drawFrom)
            setTurnsShown(now => Math.max(now, turnsToReach(rows, reach)));

    }, [reach, drawFrom]);

    // The watched command, and what it printed - kept after it ends,
    // since the row drops its live output then.
    const watchedCall = watched ? callById(turns, watched) : undefined;
    const printedSeen = useRef<{ callId?: string; text?: string; cut?: number }>({});

    if (watched && watchedCall?.output)
        printedSeen.current = { callId: watched, text: watchedCall.output, cut: watchedCall.outputCut };

    const seen = watched && printedSeen.current.callId === watched ? printedSeen.current : undefined;

    // Another chat shows: what was watched is not in this one.
    const watchGone = watched !== undefined && !watchedCall;

    useEffect(() => {

        if (!watchGone)
            return;

        setWatched(undefined);
        latest.current.onWatch?.(false);

    }, [watchGone]);

    // The batch `waiting` belongs to, whole - answered members included,
    // so the card can number against what was asked ("Question 2 of 3"),
    // not against what is left. Pinned at the foot of the thread beside
    // the compose box, not drawn in place: the question still shows
    // inline as it arrived, but answering it is not something to go
    // hunting up the thread for.
    const activeBatch = askLive && waiting.shape === "ask"
        ? askBatches(turns).find(batch => batch.some(turn => turn.id === waiting.id))
        : undefined;

    /*
     * Whether there is a meter at all: something the card could show.
     *
     * The window, or the tokens each model read, or - only when the
     * `sessionCost` flag is on - the bill. Money is listed last and
     * gated because with the flag off it is not a reason to draw
     * anything, and a runtime that reports no window would otherwise
     * take the model's token counts down with it.
     */

    // The compose box shows - and carries the window on its own meter.
    const composing = onSend !== undefined && (askBesideBox || (!askLive && !(onAnswer && activeBatch)));

    // The Usage button: only when its dialog has something in it. The
    // window is not one of those - it has its own meter button.
    const meter = showMeters && (usage.accounts.length > 0
        || usage.models.length > 0
        || shownSpend(usage.phase, showCost === true).length > 0);

    // The window's meter button, where meters show.
    const meterContext = showMeters ? usage.context : undefined;

    // Where the turn stands, for the status line. Its clock is the UI
    // library's ElapsedTimer, counting from when the turn started (read
    // off the log, so a panel opened mid-turn shows the real time), and
    // ticking on its own - the thread above does not redraw each second.
    const status = turnStatus(entries, running, doing, turnSince);

    // Working and for how long, waiting on you, or done. In the foot
    // rather than after the last turn, so the clock stays in view while
    // the thread is scrolled anywhere. A question waiting on the reader
    // is the one state drawn loud - see _chat.scss.
    const statusLine = status && (
        <div
            className={`chat-view__status chat-view__status--${askLive ? "waiting" : status.state}`}
            role="status">
            <StatusMark state={askLive ? "waiting" : status.state} />
            {/* The tooltip has what the agent is doing in full, for when
                the compose box's strip cuts it short. */}
            <span title={!askLive && status.state === "working" ? status.doing : undefined}>
                {askLive
                    ? "Waiting for your answer"
                    : status.state === "working"
                        ? <>Working · <ElapsedTimer active since={status.since} format={elapsedText} /> · {status.doing}</>
                        : status.state === "stopped"
                            ? `Stopped after ${elapsedText(status.until - status.since)}`
                            : `Finished in ${elapsedText(status.until - status.since)}`}
            </span>
        </div>
    );

    const usageButton = meter && (
        <UsageButton
            open={usageOpen}
            over={usage.accounts.some(account => account.overLimit === true)}
            onToggle={() => setUsageOpen(current => !current)} />
    );

    // Pinned to the newest turn until the reader scrolls away from the
    // bottom, the same as the log.
    const bodyRef = useRef<HTMLDivElement>(null);
    const innerRef = useRef<HTMLDivElement>(null);
    const stuckToBottom = useRef(true);

    /**
     * Follow the newest turn, or stay where the reader is. The browser
     * moves the scroll position by itself when something above it changes
     * height. That keeps the text still for a reader further up. While
     * following it is off: onScroll took such a move for the reader
     * scrolling away, and the thread stopped following.
     */
    const follow = useCallback((on: boolean): void => {

        stuckToBottom.current = on;

        if (bodyRef.current)
            bodyRef.current.style.overflowAnchor = on ? "none" : "auto";
    }, []);

    // Set on the page before the first paint.
    useLayoutEffect(() => follow(stuckToBottom.current), [follow]);

    // The thread's height when the code last looked - see onScroll.
    const seenHeight = useRef(0);

    // ↑ and ↓ beside Usage - see {@link jumpTargets}. Which way can move
    // is read off the page after a scroll, and after the thread grows or
    // changes size. Two flags, so a scroll that changes neither does not
    // draw the view again.
    const [canUp, setCanUp] = useState(false);
    const [canDown, setCanDown] = useState(false);

    // The "New since you left" line, and whether it is above what is on
    // screen: then a button at the foot goes to it. Once the line was on
    // screen the button stays away.
    const newLine = useRef<HTMLDivElement>(null);
    const newLineSeen = useRef(false);
    const [newAbove, setNewAbove] = useState(false);

    /** Your messages on the page, and the index of the one each way goes to. */
    const findJumps = useCallback((): { yours: HTMLElement[]; up?: number; down?: number } => {

        const element = bodyRef.current;
        const inner = innerRef.current;

        if (!element || !inner)
            return { yours: [] };

        const yours = [...inner.querySelectorAll<HTMLElement>(".ee-chat-turn--user")];

        // Measured from where a jump stops: the top of the view plus the
        // messages' scroll margin (see _chat.scss).
        const margin = yours.length ? parseFloat(getComputedStyle(yours[0]).scrollMarginTop) || 0 : 0;
        const line = element.getBoundingClientRect().top + margin;

        return {
            yours,
            ...jumpTargets(
                yours.map(one => one.getBoundingClientRect().top - line),
                element.scrollHeight - element.scrollTop - element.clientHeight)
        };
    }, []);

    // At most once a frame: a scroll sends many events.
    const measureFrame = useRef(0);

    const measureJumps = useCallback(() => {

        cancelAnimationFrame(measureFrame.current);

        measureFrame.current = requestAnimationFrame(() => {

            const { up, down } = findJumps();

            setCanUp(up !== undefined);
            setCanDown(down !== undefined);

            const line = newLine.current?.getBoundingClientRect();
            const view = bodyRef.current?.getBoundingClientRect();
            const above = line !== undefined && view !== undefined && line.bottom < view.top;

            if (line && !above)
                newLineSeen.current = true;

            setNewAbove(above && !newLineSeen.current);
        });
    }, [findJumps]);

    useEffect(() => () => cancelAnimationFrame(measureFrame.current), []);

    // A new line: not seen yet.
    useEffect(() => {

        newLineSeen.current = false;
        measureJumps();

    }, [newFrom, measureJumps]);

    const goToNew = (): void => {

        follow(false);
        newLine.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    };

    const jump = useCallback((direction: "up" | "down") => {

        const { yours, up, down } = findJumps();
        const index = direction === "up" ? up : down;

        if (index === undefined)
            return;

        // Off the bottom at once, not at the smooth scroll's first step:
        // a line arriving in between would pull the thread back down.
        if (direction === "up")
            follow(false);

        yours[index].scrollIntoView({ block: "start", behavior: "smooth" });
    }, [findJumps]);

    // In the compose box only, beside Usage - not on the line drawn
    // above the box when there is no box.
    const jumpPair = hasYours && (
        <MessageJumpButtons
            canUp={canUp}
            canDown={canDown}
            onUp={() => jump("up")}
            onDown={() => jump("down")} />
    );

    // Sending a message - typed, Retry or Resume - jumps to the bottom
    // and follows the answer again, wherever the reader had scrolled to:
    // the answer is what they are waiting for.
    const sendAndFollow = useCallback((text: string, files?: SentFile[], tools?: ToolSelection) => {

        follow(true);

        const element = bodyRef.current;

        if (element)
            element.scrollTop = element.scrollHeight;

        latest.current.onSend?.(text, files, tools);
    }, []);

    // Read at click time, so the button keeps one callback and the
    // memoized rows are not drawn again on every new line.
    const retryWith = retryId ? retrySend(turns) : undefined;
    const retryRef = useRef(retryWith);
    retryRef.current = retryWith;

    const retry = useCallback(() => {

        const what = retryRef.current;

        if (what)
            sendAndFollow(what.text, what.files);
    }, [sendAndFollow]);

    // What counts as "the thread changed".
    //
    // Not the entry count on its own. A streaming answer replaces the
    // last entry in place instead of appending (see `withLine`), so the
    // count sits still for the whole time the agent is writing, and the
    // completed line that follows drops the live one and appends - also
    // no change in count. Watching the last entry's id and how long its
    // text is catches both.
    const lastEntry = entries[entries.length - 1];
    const threadMark = `${entries.length}:${lastEntry?.id ?? ""}:${lastEntry?.message.length ?? 0}`;

    useEffect(() => {

        const element = bodyRef.current;

        if (element && stuckToBottom.current)
            element.scrollTop = element.scrollHeight;

        if (element)
            seenHeight.current = element.scrollHeight;

        measureJumps();

    }, [threadMark, measureJumps]);

    // Marks the found text, again each time the thread changes, and goes
    // to the message shown - only when that is another one, so an answer
    // being written does not pull the page back to it.
    const foundShown = foundRow === undefined ? undefined : rows[foundRow].id;
    const foundSpot = finding && foundShown !== undefined ? `${foundShown}:${query}` : undefined;
    const wentTo = useRef<string>(undefined);

    useEffect(() => {

        const inner = innerRef.current;

        if (!finding || !inner)
            return;

        const target = foundRow === undefined
            ? (clearMarks(), undefined)
            : markFound(inner, rows, drawFrom, found, foundRow, query);

        if (!target || wentTo.current === foundSpot)
            return;

        wentTo.current = foundSpot;
        follow(false);

        // Kept from here on, so a newer answer that holds the text does not take its place.
        setFoundId(foundShown);
        target.scrollIntoView({ block: "center" });

    }, [finding, foundSpot, found.length, drawFrom, threadMark]);

    useEffect(() => clearMarks, []);

    const closeFind = (): void => {

        setFinding(false);
        wentTo.current = undefined;
        clearMarks();
    };

    /** The next found message, older or newer. Past the last one it starts again at the other end. */
    const stepFind = (way: "older" | "newer"): void => {

        if (found.length)
            setFoundId(rows[found[(foundNow + (way === "older" ? 1 : found.length - 1)) % found.length]].id);
    };

    // Content can still grow after that effect runs - markdown, mermaid,
    // code blocks and images lay out on their own timing, past the DOM
    // commit this effect fires on. A resize observer catches that late
    // growth and re-pins while still stuck to the bottom.
    //
    // It watches the inner wrapper, not the scroller: a scroller's own
    // box does not change size when what is inside it grows, so an
    // observer on the scroller never fires.
    useEffect(() => {

        const element = bodyRef.current;
        const inner = innerRef.current;

        if (!element || !inner)
            return;

        const observer = new ResizeObserver(() => {

            if (stuckToBottom.current)
                element.scrollTop = element.scrollHeight;

            seenHeight.current = element.scrollHeight;

            measureJumps();
        });

        observer.observe(inner);

        return () => observer.disconnect();

    }, [measureJumps]);

    // A new question jumps to the bottom even if the reader had scrolled
    // away to read something earlier - unlike ordinary output, a
    // question is addressed to them specifically and waits on their
    // answer, not something they can catch up on later.
    const waitingId = waiting?.id;

    useEffect(() => {

        const element = bodyRef.current;

        if (waitingId === undefined || !element)
            return;

        element.scrollTop = element.scrollHeight;
        follow(true);

    }, [waitingId]);

    // Near the bottom pins the thread again; far from it lets go - the
    // reader scrolled away. "Far" is judged twice: against the thread's
    // height now, and against its height when it was last seen. A scroll
    // event can land after the thread grew (a taller compose box, a late
    // usage line) but before the resize observer pins it again. Read
    // only against the new height it looked far from the bottom, so it
    // let go though nobody scrolled, and the end of the answer stayed
    // under the box. A real scroll away is far by both.
    const onScroll = (): void => {

        const element = bodyRef.current;

        if (!element)
            return;

        const room = (height: number) => height - element.scrollTop - element.clientHeight;

        if (room(element.scrollHeight) < NEAR_BOTTOM)
            follow(true);
        else if (room(seenHeight.current) >= NEAR_BOTTOM)
            follow(false);

        seenHeight.current = element.scrollHeight;

        measureJumps();
    };

    // One row of the thread, at its index in `rows`. `named` is false for
    // a row inside a sub agent's fold: the fold's line already names it.
    const drawRow = (at: number, named: boolean) => {

        const turn = rows[at];
        const spot = spots?.get(turn.id);
        const side = sides && spot ? sideMark(sides, spot) : undefined;

        return (
            <TurnRow
                key={turn.id}
                turn={turn}
                named={named}
                stamped={turn.id === stampedId}
                askLive={askLive}
                canAnswer={onAnswer !== undefined}

                // Only the prompt can be rerun; an answer
                // on the same side is not the instruction.
                onRerun={turn.shape === "user" && turn.prompt && onRerun ? rerun : undefined}

                // The person's messages, while the agent is
                // not working - going back mid-turn would cut
                // a conversation still being written.
                onGoBack={turn.shape === "user" && turn.prompt && onGoBack && running !== true ? goBack : undefined}

                side={side?.mark}
                sideWorking={side?.working}
                onSide={side ? pickSide : undefined}

                onOpenFile={onOpenFile ? openFile : undefined}
                onRetry={turn.id === retryId ? retry : undefined}
                retryAgain={turn.id === retryId && retryWith?.again}

                // A call runs only inside a running turn.
                onStopCall={turn.shape === "tools" && onStopCommand && running === true ? askStop : undefined}
                onOpenToolText={turn.shape === "tools" && onOpenToolText ? openToolText : undefined}
                onWatch={turn.shape === "tools" && runHost && running === true ? watch : undefined}
                watched={turn.shape === "tools" ? shownRun : undefined}

                // Only under the newest line: once something follows it,
                // how full the window is has moved on.
                onSummarise={turn.shape === "compacted" && at === rows.length - 1 && onCompact && running !== true && !compacting ? summarise : undefined} />
        );
    };

    const blocks = threadBlocks(rows, drawFrom);

    // The line is never inside a sub agent's fold: it goes above the first
    // block that starts at the row or after it.
    const newBlock = newAt === undefined || newAt < drawFrom
        ? -1
        : blocks.filter(block => (block.kind === "row" ? block.at : block.from) < newAt).length;

    return (
        <div className="chat-view" ref={bodyRef} onScroll={onScroll}>

            {finding && (
                <FindBar
                    ask={findAsk}
                    query={query}
                    at={foundNow + 1}
                    count={found.length}
                    onQuery={text => { setQuery(text); setFoundId(undefined); }}
                    onStep={stepFind}
                    onClose={closeFind} />
            )}

            {/* Everything the thread holds, in one box the scroller can
                measure. The scroller's own height never changes, so the
                resize observer above has to watch this instead. */}
            <div className="chat-view__inner" ref={innerRef}>

                {turns.length === 0 && (
                    <ChatIntro>
                        {emptyText ?? "Nothing yet - what the agent is asked, and what it answers, appears here."}
                    </ChatIntro>
                )}

                {drawFrom > 0 && (
                    <div className="chat-view__earlier">
                        <Button type="button" size="sm" variant="secondary" fill="outline" onClick={() => setTurnsShown(now => now + TURN_STEP)}>
                            {`Show ${Math.min(TURN_STEP, hiddenTurns)} earlier ${Math.min(TURN_STEP, hiddenTurns) === 1 ? "turn" : "turns"}`}
                        </Button>
                        <span className="chat-view__earlier-count">{hiddenTurns} not shown</span>
                    </div>
                )}

                {/* The rows, with each sub agent's back-to-back rows
                    folded into one line under its name. */}
                {blocks.flatMap((block, index) => [
                    ...(index === newBlock
                        ? [<div key="new-since" ref={newLine} className="chat-view__new" role="separator">New since you left</div>]
                        : []),
                    block.kind === "row"
                        ? drawRow(block.at, namesSpeaker(rows, block.at))
                        : (
                            <SubagentFold
                                key={`subagent:${block.nth}`}
                                agent={block.agent}
                                turns={rows.slice(block.from, block.to + 1)}
                                running={running === true}>
                                {rows.slice(block.from, block.to + 1).map((_, offset) => drawRow(block.from + offset, false))}
                            </SubagentFold>
                        )
                ])}

                {/* The watched command, in the drawer's Run tab. */}
                {runHost && watched && watchedCall && createPortal(
                    <WatchedCommand
                        subject={callSubject(watchedCall.name)}
                        running={!watchedCall.outcome}
                        failed={watchedCall.outcome?.ok === false}
                        printed={seen?.text}
                        printedCut={seen?.cut}
                        returned={watchedCall.outcome?.returned}
                        noLiveOutput={watchedCall.liveOutput === false}
                        onOpen={onOpenToolText ? () => openToolText(watched, { part: "output" }, callSubject(watchedCall.name)) : undefined}
                        onStop={onStopCommand && running === true && !watchedCall.outcome ? () => askStop(watched) : undefined} />,
                    runHost)}

                {onStopCommand && (
                    <StopCommandModal
                        show={stopping !== undefined}
                        onClose={() => setStopping(undefined)}
                        onStop={reason => {

                            if (stopping)
                                onStopCommand(stopping, reason);

                            setStopping(undefined);
                        }} />
                )}

                {/* The agent was stopped with work left: one click sends
                    it on from where it stopped. */}
                {resume && <ChatResume onResume={() => sendAndFollow(RESUME_MESSAGE)} />}

                {/* Absorbs whatever room the thread does not fill, so the
                    foot sits at the bottom of the pane rather than floating
                    right under a short thread with empty space beneath.
                    Once the thread is tall enough to scroll, this collapses
                    to nothing and costs it no room. */}
                <div className="chat-view__spacer" />

                {/* The foot: stuck to the bottom of the pane, so what is in
                    it stays in view while the thread scrolls under it.
                    Holds the open question's card when there is one to
                    answer - pinned here rather than in place, so answering
                    it never means scrolling to find it. Otherwise the
                    compose box, absent while a question is open on a
                    running turn: typing there would start a new turn on
                    top of the one `respond` is waiting on. A question
                    left open by a turn that has ended does not hold the
                    box back - it is the only way to carry on. Rendered
                    only when it has something to hold, so an empty foot
                    never covers the last turn. */}
                {status || meter || composeHeader || plan || (onAnswer && activeBatch) || (onSend && (!askLive || askBesideBox)) ? (
                    <div className="chat-view__foot">

                        {newAbove && (
                            <div className="chat-view__to-new">
                                <Button type="button" size="xs" variant="secondary" fill="outline" onClick={goToNew}>↑ New since you left</Button>
                            </div>
                        )}

                        {composeHeader}

                        {/* The agent's plan: open while it works, one
                            line once the turn ends. */}
                        {plan && <PlanStrip steps={plan} running={running === true} />}

                        {meter && (
                            <UsageDialog
                                show={usageOpen}
                                onHide={() => setUsageOpen(false)}
                                session={usage.session}
                                last={usage.last}
                                sessionModels={usage.sessionModels}
                                lastModels={usage.lastModels}
                                phases={phaseUsage}
                                accounts={usage.accounts}
                                showCost={showCost === true} />
                        )}

                        {savedAnswers && <SavedAnswers list={savedAnswers} />}

                        {/* One line above the compose box, only when there
                            is no compose box to carry these - a question
                            is open, or this surface has no box. Where the
                            turn stands on the left, Usage and the window
                            on the right. With a box, the status is the
                            strip at its top and the two buttons sit in
                            its toolbar. */}
                        {!composing && (statusLine || usageButton || meterContext) && (
                            <div className="chat-view__bar">

                                {statusLine}

                                {usageButton && <div className="chat-view__meter">{usageButton}</div>}

                                {/* The same library meter button the box
                                    has, with the same popup. */}
                                {meterContext && (
                                    <ContextWindowButton
                                        {...contextSegments(meterContext)}
                                        renderPanel={close => contextPanel(meterContext, compact, onOpenContextFile && (path => { close(); onOpenContextFile(path); }))} />
                                )}
                            </div>
                        )}

                        {onAnswer && activeBatch
                            ? (
                                // Never taller than part of the window: a long
                                // card scrolls inside instead of going off screen.
                                <div className="chat-view__ask">
                                    <AskCard batch={activeBatch} onAnswer={onAnswer} />
                                </div>
                            )
                            : null}

                        {(!(onAnswer && activeBatch) || askBesideBox) && (onSend && (!askLive || askBesideBox) && (
                                <ComposeBox
                                    onSend={sendAndFollow}
                                    sendOff={compacting ? "Compacting the conversation - you can send once it is done." : composeSendOff}
                                    placeholder={composePlaceholder}
                                    searchFiles={searchFiles}
                                    searchPaths={searchPaths}
                                    onStop={running ? onStop : undefined}
                                    stopTitle={stopTitle}
                                    draft={composeDraft}
                                    onDraftChange={onComposeDraftChange}
                                    presets={composePresets}
                                    ai={composeAi}
                                    refreshModels={onRefreshModels}
                                    levels={composeLevels}
                                    aiInToolbar={composeAiInToolbar}
                                    capitalNames={composeCapitalNames}
                                    tools={composeTools}
                                    addFiles={composeAddFiles}
                                    onFilesAdded={onComposeFilesAdded}
                                    heldFiles={heldFiles}
                                    commands={composeCommands}
                                    context={meterContext}
                                    compact={compact}
                                    openContextFile={onOpenContextFile}
                                    status={statusLine}
                                    usage={usageButton}
                                    jump={jumpPair} />
                            ))}
                    </div>
                ) : null}
            </div>
        </div>
    );
}
