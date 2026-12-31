import { COMPACTED_KIND, TURN_STOPPED } from "../../../shared/chatMessages";
import { cleanText, LogEntry } from "../../templates/logEntry";
import { ALLOWED_PREFIX, CUT_OFF, SPOKEN, countTokens, outcomeOf, thinkingFirst, type ToolCall, type Turn } from "../turns";

/*
 * The run's log entries, turned into the turns the thread shows.
 */

/**
 * The thread's rows, from the log.
 *
 * `running`: whether the chat's turn is still running. When it is
 * `false`, a call that started and never ended is shown stopped, not
 * running: nothing is left to end it. That is what a turn cut off by
 * `eesha stop` leaves - the server exits before the agent says the call
 * ended. A call is shown stopped too when the chat wrote that its turn
 * was stopped, so it does not spin again while a later turn runs.
 * Left out, open calls show as running.
 */
export function turnsFrom(entries: readonly LogEntry[], running?: boolean): Turn[] {

    const turns: Turn[] = [];

    /** Ends every call still open as stopped - see `running` above. */
    const cutOff = (): void => {

        for (const turn of turns)
            if (turn.shape === "tools")
                for (const call of turn.calls)
                    if (!call.outcome) {

                        call.outcome = { ok: false, detail: CUT_OFF };
                        call.cutOff = true;
                    }
    };

    /**
     * Requests allowed without asking whose call has no row yet, by the
     * call's id. A runtime can ask before it reports the call started;
     * the row picks the mark up when it arrives.
     */
    const allowedAhead = new Map<string, LogEntry>();

    /** Marks a call's row as allowed without asking. */
    const markAllowed = (call: ToolCall, entry: LogEntry): void => {

        call.allowed = true;

        if (entry.permission?.note) {

            call.note = entry.permission.note;

            if (entry.permission.refused)
                call.refused = true;
        }

        const input = entry.permission?.input;

        if (input && input !== call.detail)
            call.asked = input;
    };

    /** The row of the call an allowed request names, in any turn. */
    const rowOf = (callId: string): ToolCall | undefined => {

        for (let index = turns.length - 1; index >= 0; index--) {

            const turn = turns[index];

            const call = turn.shape === "tools" ? turn.calls.find(one => one.callId === callId) : undefined;

            if (call)
                return call;
        }

        return undefined;
    };

    /**
     * Closes the open call a `tool.end` belongs to.
     *
     * Every turn is searched, not just the last block. A call's two
     * halves are not always adjacent: Copilot reports progress as a
     * notice while a call runs, and ACP can put a plan or mode change in
     * the same gap. Stopping at the first non-tool turn left the start
     * stuck on "running" and drew the end as a second row.
     */
    const finish = (entry: LogEntry): boolean => {

        /*
         * By id where there is one, and only then by name. A model
         * issues several `Read`s in one message and their ends arrive
         * in any order, so matching by name alone paired durations with
         * the wrong calls. The name is the fallback for a provider that
         * gave no id. A call shown stopped takes its real end when one
         * still comes - after Stop, the agent can say how the call ended
         * after the stop line was written.
         */
        const matches = (one: ToolCall): boolean => (!one.outcome || one.cutOff === true)
            && (entry.callId && one.callId
                ? one.callId === entry.callId
                : one.name === entry.tool);

        for (let index = turns.length - 1; index >= 0; index--) {

            const turn = turns[index];

            if (turn.shape !== "tools")
                continue;

            const call = [...turn.calls].reverse().find(matches);

            if (call) {

                call.outcome = outcomeOf(entry);
                delete call.cutOff;

                return true;
            }
        }

        return false;
    };

    /** Puts a running call's newest output on the row it belongs to. */
    const printing = (entry: LogEntry): void => {

        for (let index = turns.length - 1; index >= 0; index--) {

            const turn = turns[index];

            if (turn.shape !== "tools")
                continue;

            const call = [...turn.calls].reverse().find(
                one => !one.outcome && one.callId && one.callId === entry.callId);

            if (call) {

                call.output = entry.message;
                call.outputCut = entry.linesCut;

                return;
            }
        }
    };

    for (const entry of entries) {

        const last = turns[turns.length - 1];

        // The chat wrote that its turn was stopped: whatever was still
        // running then is stopped. Not drawn.
        if (entry.category === TURN_STOPPED) {

            cutOff();

            continue;
        }

        // A turn's token report goes on the answer it came after. The
        // line itself is narration and is not drawn.
        if (entry.models?.length)
            countTokens(turns, entry.models);

        // Output belongs to a row that already exists; a chunk whose
        // start was never seen has nowhere to go and is dropped.
        if (entry.category === "tool.output") {

            printing(entry);

            continue;
        }

        if (entry.category === "tool.end") {

            // A call whose start was never seen is shown finished
            // rather than dropped.
            if (!finish(entry) && entry.tool)
                turns.push({
                    id: entry.id,
                    shape: "tools",
                    agent: entry.agent,
                    calls: [{
                        id: entry.id,
                        name: entry.tool,
                        callId: entry.callId,
                        outcome: outcomeOf(entry)
                    }]
                });

            continue;
        }

        // Where the chat changed runtime: a divider, not a message.
        if (entry.category === "handover") {

            turns.push({ id: entry.id, shape: "handover", text: cleanText(entry.message), ...(entry.detail ? { file: entry.detail } : {}) });

            continue;
        }

        // The Compact button's outcome: a divider too.
        if (entry.category === COMPACTED_KIND) {

            turns.push({ id: entry.id, shape: "compacted", text: cleanText(entry.message), ...(entry.detail ? { file: entry.detail } : {}), ...(entry.offerSummary ? { offerSummary: true } : {}) });

            continue;
        }

        // Background work: a divider too. A message Eesha Code sent
        // itself is one, with its own line: the person did not type it.
        if (entry.category === "background" || (entry.category === "prompt" && entry.automatic)) {

            const text = entry.category === "background" ? cleanText(entry.message) : entry.automatic!.trim();

            if (text)
                turns.push({
                    id: entry.id, shape: "background", text,
                    ...(entry.detail ? { file: entry.detail } : {}),
                    ...(entry.category === "prompt" ? { prompt: true } : {})
                });

            continue;
        }

        /*
         * A request allowed without a card marks the row of the call it
         * was for, found by the call's id - not a row of its own, which
         * would show every call twice. When the call has no row yet, the
         * mark waits for it.
         *
         * Only a request with no call id (some Copilot requests are not
         * for a tool call) still gets its own finished row, so it is not
         * lost. Its outcome is set from the start, so no `tool.end`
         * pairs with it.
         */
        if (entry.category === "notice" && entry.permission) {

            if (entry.callId) {

                const row = rowOf(entry.callId);

                if (row)
                    markAllowed(row, entry);
                else
                    allowedAhead.set(entry.callId, entry);

                continue;
            }

            // Our own check's request says how it was decided on the row
            // itself; a check without a note only ever says "allowed".
            const call: ToolCall = entry.permission.note
                ? {
                    id: entry.id,
                    name: entry.permission.tool,
                    detail: entry.permission.input,
                    allowed: true,
                    request: true,
                    note: entry.permission.note,
                    ...(entry.permission.refused ? { refused: true } : {}),
                    outcome: { ok: !entry.permission.refused }
                }
                : {
                    id: entry.id,
                    name: `${ALLOWED_PREFIX}${entry.permission.tool}`,
                    detail: entry.permission.input,
                    allowed: true,
                    request: true,
                    outcome: { ok: true }
                };

            if (last?.shape === "tools" && last.agent === entry.agent)
                last.calls.push(call);
            else
                turns.push({ id: entry.id, shape: "tools", agent: entry.agent, calls: [call] });

            continue;
        }

        // What a call was given, said after it started: the row that is
        // already there says it now. Not a row of its own.
        if (entry.category === "tool.update") {

            const row = entry.callId ? rowOf(entry.callId) : undefined;

            if (row && entry.tool) {

                row.name = entry.tool;
                row.detail = entry.detail;

                if (entry.args)
                    row.args = entry.args;

                // What was asked is what the row says now.
                if (row.asked === row.detail)
                    delete row.asked;
            }

            continue;
        }

        if (entry.category === "tool.start" && entry.tool) {

            const call: ToolCall = {
                id: entry.id,
                name: entry.tool,
                callId: entry.callId,
                detail: entry.detail,
                ...(entry.liveOutput === false ? { liveOutput: false } : {}),
                ...(entry.args ? { args: entry.args } : {})
            };

            const ahead = entry.callId ? allowedAhead.get(entry.callId) : undefined;

            if (ahead && entry.callId) {

                markAllowed(call, ahead);

                allowedAhead.delete(entry.callId);
            }

            if (last?.shape === "tools" && last.agent === entry.agent)
                last.calls.push(call);
            else
                turns.push({ id: entry.id, shape: "tools", agent: entry.agent, calls: [call] });

            continue;
        }

        // A question: its own turn, open until an answer names it.
        if (entry.category === "ask") {

            const text = cleanText(entry.message);

            if (text)
                turns.push({
                    id: entry.id,
                    shape: "ask",
                    agent: entry.agent,
                    askId: entry.askId ?? entry.id,
                    at: entry.at,

                    // The message has the choices written out for the
                    // log's sake; they are drawn as buttons here, so
                    // show the question alone when it is available.
                    text: (entry.options?.length && entry.prompt) ? entry.prompt : text,

                    options: entry.options,
                    multi: entry.multi,
                    ...(entry.lasting ? { lasting: true } : {}),
                    permission: entry.permission
                });

            continue;
        }

        /*
         * An answer closes the question it names. Every turn is
         * searched, since the question is not always the last thing
         * said. An answer whose question is not in the log (one that
         * starts mid-conversation) falls through to an ordinary turn.
         */
        if (entry.category === "answer" && entry.askId) {

            const asked = turns.find(turn => turn.shape === "ask" && turn.askId === entry.askId);

            if (asked?.shape === "ask") {

                asked.answer = cleanText(entry.message);

                continue;
            }
        }

        // Text still being written. Its own turn, never joined to the
        // one before and never merged into: the completed line behind
        // it replaces it (see `withLine`).
        if (entry.category === "delta") {

            const text = cleanText(entry.message);

            // Not the entry's id: every chunk is a new line with its
            // own id, and the row is keyed by this. A new key each
            // chunk made React build the card again from scratch, and
            // the card's fade-in played on every chunk - the answer
            // flickered the whole time it streamed. One live turn per
            // channel and speaker (see `withLine`), so this is unique.
            if (text)
                turns.push({
                    id: `live:${entry.channel ?? "message"}:${entry.agent ?? ""}`,
                    shape: entry.channel === "reasoning" ? "thought" : "ai",
                    agent: entry.agent,
                    text,
                    at: entry.at,
                    live: true
                });

            continue;
        }

        const shape = SPOKEN[entry.category];

        // Narration. The Logs tab has it; a conversation does not.
        if (!shape)
            continue;

        const text = cleanText(entry.message);

        // A message can be only files: it is drawn with no text. One
        // still being sent has no files on its line yet.
        const filesOnly = entry.category === "prompt"
            && Boolean(entry.attachments?.length || entry.sentWith?.length || entry.pending);

        if (!text && !filesOnly)
            continue;

        /*
         * A message the person sent settles every question still open
         * before it. The agent asked, the turn ended without an answer
         * (the window closed, the machine restarted), and the person
         * carried on by sending a message into the reopened
         * conversation - that message is their reply, and the agent
         * reads it as one. Left open, the question would say "waiting"
         * for good and hide the compose box again on every reopen.
         * The reply itself is drawn as the message turn below, not
         * copied into the question.
         */
        if (entry.category === "prompt")
            for (const turn of turns)
                if (turn.shape === "ask" && turn.answer === undefined) {

                    turn.answer = "";
                    turn.viaMessage = true;
                }

        // Joined with a newline, not a space: lines were split on line
        // endings, and spaces would lose lists and code blocks. Never
        // onto a live turn (that text is a draft). Never onto or from
        // the prompt: it is one whole message, and whatever is joined
        // to it is what a rerun would send - an `answer` whose question
        // is missing lands here on the same side of the thread.
        if (last && last.shape === shape && last.agent === entry.agent && !last.live
            && !last.prompt && entry.category !== "prompt") {

            last.text += "\n" + text;
            last.at = entry.at;

            continue;
        }

        turns.push({
            id: entry.id,
            shape,
            agent: entry.agent,
            text,
            at: entry.at,
            ...(entry.category === "prompt"
                ? {
                    prompt: true,
                    ...(entry.attachments?.length ? { attachments: entry.attachments } : {}),
                    ...(entry.sentWith?.length ? { sentWith: entry.sentWith } : {}),
                    ...(entry.pending ? { pending: entry.pending } : {})
                }
                : {})
        });
    }

    // Adjacent tool blocks from the same agent are joined into one.
    for (let index = turns.length - 1; index > 0; index--) {

        const turn = turns[index];
        const before = turns[index - 1];

        if (turn.shape === "tools" && before.shape === "tools" && turn.agent === before.agent) {

            before.calls.push(...turn.calls);

            turns.splice(index, 1);
        }
    }

    if (running === false)
        cutOff();

    thinkingFirst(turns);

    return turns;
}
