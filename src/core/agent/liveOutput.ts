import { DELTA_INTERVAL_MS } from "./AgentSession";

/**
 * How much of one call's output is kept and shown while it runs - the
 * newest part. Big enough for a screenful of a build's output several
 * times over, small enough that sending it ten times a second costs
 * nothing. What the call returns when it ends is not cut by this.
 */
export const LIVE_OUTPUT_LIMIT = 8000;

/**
 * How a runtime sends what a running call printed: only the new text
 * (`append`), or everything so far (`replace`).
 */
export type LiveOutputPiece = "append" | "replace";

/**
 * What running tool calls have printed so far, by call id. Every
 * runtime's live output goes through one of these before it goes out as
 * a `tool.output` event, so it is joined, cut and slowed down the same
 * way everywhere.
 *
 * The text it gives back is always everything the call printed so far
 * (the newest {@link LIVE_OUTPUT_LIMIT} characters), never just the new
 * piece. So a surface replaces what it shows, and a dropped event costs
 * nothing: the next one carries it.
 *
 * A call is shown at most once each {@link DELTA_INTERVAL_MS}, like a
 * message `delta`. A piece that comes inside that time is kept and goes
 * out with the next one.
 */
export class LiveOutput {

    /** `cut`: see {@link linesCut}. */
    private readonly running = new Map<string, { text: string; shown: number; cut?: number }>();

    /** Calls that ended. A piece that still comes for one is dropped. */
    private readonly ended = new Set<string>();

    /**
     * @param now Given so a test can set the time instead of waiting.
     */
    constructor(private readonly now: () => number = () => Date.now()) { }

    /**
     * A call started. Forgets an earlier call with the same id, so a
     * runtime that uses an id again starts from nothing.
     */
    start(callId: string): void {

        this.running.delete(callId);
        this.ended.delete(callId);
    }

    /**
     * Adds what a running call printed. Returns everything it printed so
     * far when it is time to show it. Returns undefined for an empty
     * piece, a call with no id, a call that already ended, and while the
     * once-each-{@link DELTA_INTERVAL_MS} limit holds.
     *
     * `whole`: false when the runtime already cut the front off a
     * `replace` piece, so how many lines came before it is not known.
     */
    print(callId: string, piece: string, how: LiveOutputPiece, whole = true): string | undefined {

        if (!callId || !piece || this.ended.has(callId))
            return undefined;

        const before = this.running.get(callId);
        const grown = how === "append" ? (before?.text ?? "") + piece : piece;
        let over = grown.length - LIVE_OUTPUT_LIMIT;

        // A "\r\n" is one line end: never cut between its two characters.
        if (over > 0 && grown[over - 1] === "\r" && grown[over] === "\n")
            over++;

        const text = over > 0 ? grown.slice(over) : grown;

        // The lines cut before this piece, and those cut now.
        const earlier = how === "append" ? before ? before.cut : 0 : whole ? 0 : undefined;
        const cut = earlier === undefined ? undefined : earlier + (over > 0 ? lineEnds(grown.slice(0, over)) : 0);

        const now = this.now();

        if (before && now - before.shown < DELTA_INTERVAL_MS) {

            before.text = text;
            before.cut = cut;

            return undefined;
        }

        this.running.set(callId, { text, shown: now, cut });

        return text;
    }

    /**
     * How many lines were cut from the front of the text {@link print}
     * last kept for this call, so its first line is line `linesCut + 1` of
     * all the call printed - a line cut in the middle counts as its own.
     * Undefined when that is not known (the runtime itself cut a piece),
     * and for a call this does not know.
     */
    linesCut(callId: string): number | undefined {

        return this.running.get(callId)?.cut;
    }

    /**
     * The call ended. Forgets its output and returns it, for a runtime
     * whose end does not carry the output again (claude-agent-acp drops
     * it from the end once it was sent as terminal output). Any piece
     * that still comes for this call is dropped (Kiro sends one for a
     * command it moved to the background).
     */
    end(callId: string): string | undefined {

        const text = this.running.get(callId)?.text;

        this.running.delete(callId);
        this.ended.add(callId);

        return text || undefined;
    }
}

/** How many line ends a text has: "\r\n", "\r" and "\n" each count as one, as the chat counts lines. */
function lineEnds(text: string): number {

    return text.match(/\r\n?|\n/g)?.length ?? 0;
}
