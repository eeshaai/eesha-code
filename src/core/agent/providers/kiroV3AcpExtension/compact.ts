import type { CompactResult } from "../../AgentSession";
import type { AcpExtensionSession } from "../acpExtensions";
import { KIRO_V3_COMPACT } from "../kiroV3AcpExtension";

/*
 * Compacting a Kiro v3 chat: cut old tool output first, which makes no
 * model call, and let Kiro write its summary only when that is not enough.
 */

/** The newest tool calls, never cut. */
export const KEEP_NEWEST_CALLS = 10;

/**
 * The least a cut must free, as a share of the context. Kiro's own limit
 * is 0.25, and below it Kiro writes its paid summary without asking. The
 * rest is room for the two counts of tokens not being the same.
 */
export const LEAST_FREED = 0.3;

/** What is left of a shortened call's output: Kiro keeps 300 characters and adds a line that says it was cut. */
const SHORTENED_TOKENS = 110;

/** What is left of a dropped call: Kiro's line that says it was removed. */
const DROPPED_TOKENS = 15;

/** A dropped call must free at least this much, or it is left alone. */
const LEAST_PER_WRITE = 50;

/** Files named in the note. Kiro refuses a note over 5% of the window. */
const FILES_IN_NOTE = 100;

/** How long to wait for Kiro to end a compact we stopped, before its question gets an answer anyway. */
const STOP_WAIT_MS = 10_000;

/** The session note that says a compact the person asked for is running - see `AcpExtensionTurn.note`. */
const RUNNING = "kiro.v3.compact.running";

interface RunningCompact {

    /** The person chose Kiro's summary - nothing is cut. */
    readonly summarise: boolean;

    /** Ends when Kiro has answered the compact. */
    readonly ended: Promise<void>;

    /** Set when the compact was stopped because a cut would free too little: how much it would free, in percent. */
    tooLittle?: number;
}

/** One line of Kiro's list - a message, an earlier summary or a tool call. */
export interface CompactItem {

    id: string;

    kind: string;

    /** On a tool call: Kiro's own name for the tool. */
    tool?: string;

    /** On a tool call: what it was given, as JSON, cut after 2,000 characters. */
    input?: string;

    /** On a tool call: input and output together. */
    tokens: number;

    /** On a tool call: its output alone. */
    resultTokens?: number;
}

export interface CompactAsk {

    trigger?: string;

    currentTokens: number;

    /** Kiro refuses a cut that leaves more than this. */
    ceilingTokens: number;

    items: CompactItem[];

    /** Ids Kiro does not let go: its newest call, calls to sub agents, calls with no answer yet. */
    pinned: string[];
}

export interface CompactCut {

    decisions: { id: string; action: "truncate" | "drop" }[];

    /** Told to the agent in place of what was cut. */
    note: string;

    /** How much of the context it frees, in percent. */
    percent: number;

    /** False when Kiro would refuse it, or could. */
    enough: boolean;
}

/** Kiro's tools that write a file's text. The text is in the file, so the call's own copy can go. */
const WRITES: ReadonlySet<string> = new Set(["fs_write", "fs_append", "str_replace"]);

const numberOr = (value: unknown, other: number): number => typeof value === "number" && Number.isFinite(value) ? value : other;

/**
 * Kiro's question, read. Undefined when it is not in the shape this build
 * knows.
 *
 * Exported for tests.
 */
export function readCompactAsk(params: unknown): CompactAsk | undefined {

    const ask = params as {
        trigger?: unknown;
        budget?: { currentTokens?: unknown; ceilingTokens?: unknown };
        items?: unknown;
        pinned?: unknown;
    } | undefined;

    const currentTokens = numberOr(ask?.budget?.currentTokens, 0);

    if (!ask || !Array.isArray(ask.items) || currentTokens <= 0)
        return undefined;

    const items = ask.items.filter((one): one is CompactItem =>
        typeof one?.id === "string" && typeof one.kind === "string" && typeof one.tokens === "number");

    return {
        ...(typeof ask.trigger === "string" ? { trigger: ask.trigger } : {}),
        currentTokens,
        ceilingTokens: numberOr(ask.budget?.ceilingTokens, Infinity),
        items,
        pinned: Array.isArray(ask.pinned) ? ask.pinned.filter((one): one is string => typeof one === "string") : []
    };
}

/** One text field of a call's input. Read with a pattern, because Kiro may have cut the JSON short. */
function inputField(input: string | undefined, name: string): string | undefined {

    const found = new RegExp(`"${name}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(input ?? "");

    if (!found)
        return undefined;

    try {

        return JSON.parse(found[1]) as string || undefined;

    } catch {

        return undefined;
    }
}

/**
 * What to cut: the output of every tool call but the newest ten. Nothing
 * anyone said can be cut - Kiro takes tool calls only.
 *
 * A read, a search or a command is shortened: what it was given stays, and
 * the first 300 characters of its output. A file write is dropped, because
 * most of it is the file's own text. Kiro then drops the path too, so the
 * note names the file. A write whose path cannot be read is shortened like
 * the rest, so the agent never loses track of a file it changed.
 *
 * Exported for tests.
 */
export function planCompactCut(ask: CompactAsk): CompactCut {

    const pinned = new Set(ask.pinned);
    const calls = ask.items.filter(one => one.kind === "tool");
    const decisions: CompactCut["decisions"] = [];
    const files = new Set<string>();

    let freed = 0;

    for (const call of calls.slice(0, Math.max(0, calls.length - KEEP_NEWEST_CALLS))) {

        if (pinned.has(call.id))
            continue;

        // A tool Kiro loads on demand is called through `tool_call`, with
        // its own name in `tool_id`.
        const tool = call.tool === "tool_call" ? inputField(call.input, "tool_id") : call.tool;
        const file = tool && WRITES.has(tool) ? inputField(call.input, "path") : undefined;

        if (file && call.tokens - DROPPED_TOKENS >= LEAST_PER_WRITE) {

            decisions.push({ id: call.id, action: "drop" });
            files.add(file);
            freed += call.tokens - DROPPED_TOKENS;

            continue;
        }

        const shorter = (call.resultTokens ?? 0) - SHORTENED_TOKENS;

        if (shorter > 0) {

            decisions.push({ id: call.id, action: "truncate" });
            freed += shorter;
        }
    }

    const note = compactNote([...files]);

    // About four characters to a token. The note is added to what is left.
    const gain = Math.min(ask.currentTokens, Math.max(0, freed - Math.ceil(note.length / 4)));

    return {
        decisions,
        note,
        percent: Math.floor(gain / ask.currentTokens * 100),
        enough: decisions.length > 0
            && gain >= ask.currentTokens * LEAST_FREED
            && ask.currentTokens - gain <= ask.ceilingTokens
    };
}

function compactNote(files: readonly string[]): string {

    const named = files.slice(-FILES_IN_NOTE);
    const more = files.length - named.length;

    return "The output of older tool calls was cut to make room. No message was removed."
        + (named.length
            ? ` Files written or edited by the calls that were removed: ${named.join(", ")}${more > 0 ? `, and ${more} more` : ""}.`
            : "")
        + " Read a file again before you rely on what it contains.";
}

/**
 * Answers Kiro's question. A cut that frees enough is sent, and Kiro makes
 * no model call. When it does not:
 *
 * - The person pressed Compact: the compact is stopped before Kiro pays
 *   for a summary, and {@link compactKiroV3} says so.
 * - Kiro compacts by itself: Kiro writes its summary, as it did before it
 *   could ask. Stopping that could leave the chat with no room to go on.
 *
 * Exported for tests.
 */
export async function answerCompactSelect(params: unknown, session: AcpExtensionSession, stopWaitMs = STOP_WAIT_MS): Promise<unknown> {

    const declined = { mode: "decline" };
    const ask = readCompactAsk(params);
    const running = session.noted(RUNNING) as RunningCompact | undefined;

    if (running?.summarise)
        return declined;

    const cut = ask && planCompactCut(ask);

    if (cut?.enough)
        return { mode: "select", decisions: cut.decisions, kasSummary: false, note: cut.note };

    if (!running || !session.cancel)
        return declined;

    running.tooLittle = cut?.percent ?? 0;

    await session.cancel();

    // Kiro reads this answer as "write the summary", so it must not get it
    // before it has stopped.
    let timer: NodeJS.Timeout | undefined;

    await Promise.race([running.ended, new Promise<void>(resolve => { timer = setTimeout(resolve, stopWaitMs); })]);

    clearTimeout(timer);

    return declined;
}

/**
 * `_kiro/session/compact` - Kiro makes room in the conversation and
 * carries on. Params are `{ sessionId }`, the answer `{ success }` (read
 * from KAS 2.24.1's own code). It says `success: false` without a reason
 * when a turn is running, when a compact is already going, when its own
 * summary failed (seen live on 3.11.1), or while a
 * message is still being saved; `success: true` also covers "nothing to
 * compact yet".
 *
 * Kiro asks what to cut while this runs - see {@link answerCompactSelect}.
 *
 * @param summarise The person chose Kiro's own summary, which makes model
 *                  calls. Left out, old tool output is cut, and when that
 *                  frees too little nothing is done.
 *
 * Exported for tests.
 */
export async function compactKiroV3(session: AcpExtensionSession, summarise = false): Promise<CompactResult> {

    let end = (): void => undefined;

    const running: RunningCompact = { summarise, ended: new Promise<void>(resolve => { end = resolve; }) };

    session.note(RUNNING, running);

    const failed = (reason: string): CompactResult => running.tooLittle === undefined
        ? { ok: false, reason }
        : {
            ok: false,
            reason: `Cutting old tool output would free only about ${running.tooLittle}% of the context, which is too little. No model call was made.`,
            offerSummary: true
        };

    try {

        const result = await session.request(KIRO_V3_COMPACT, { sessionId: session.sessionId }) as { success?: unknown } | undefined;

        return result?.success === true
            ? { ok: true }
            : failed("Kiro did not compact, and gave no reason. It may be busy or already compacting, or its summary failed. Try again once it is idle.");

    } catch (error) {

        return failed(`Kiro could not compact: ${error instanceof Error ? error.message : String(error)}`);

    } finally {

        end();
        session.note(RUNNING, undefined);
    }
}
