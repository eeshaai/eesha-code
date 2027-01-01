/*
 * A chat's thread on the phone: the live events the PC sends for one view,
 * turned into the rows the chat screen draws. Pure, so it is tested alone.
 *
 * The events are the ones Eesha Code's own page gets (see ToChatView in
 * src/shared/chatMessages.ts): log lines with a kind in their meta, plus
 * busy, clearLog and unsent.
 */

export interface AskChoice {

    label: string;

    description?: string;

    allows?: boolean;
}

export type Row =
    | { kind: "you"; key: number; text: string; failed?: boolean }
    | { kind: "ai"; key: number; text: string }
    | { kind: "thinking"; key: number; text: string }
    | { kind: "tool"; key: number; callId?: string; tool: string; detail?: string; state: "running" | "ok" | "failed"; ms?: number }
    | {
        kind: "ask";
        key: number;
        askId: string;
        text: string;
        choices: AskChoice[];

        /** A permission request: the tool, and what it would run. `gate`: Eesha Code's own check, answered "Allow once" or "Deny". */
        permission?: { tool: string; input?: string; gate: boolean };

        answer?: string;
    }
    | { kind: "error"; key: number; text: string }
    | { kind: "note"; key: number; text: string };

export interface ChatState {

    rows: Row[];

    /** The answer so far, while the AI writes it. */
    live?: string;

    working: boolean;

    /** What it is doing now, in a few words, while it works. */
    doing?: string;

    nextKey: number;
}

export const EMPTY_CHAT: ChatState = { rows: [], working: false, nextKey: 1 };

interface LogMeta {

    kind?: string;

    tool?: string;

    callId?: string;

    detail?: string;

    ok?: boolean;

    ms?: number;

    askId?: string;

    prompt?: string;

    options?: AskChoice[];

    permission?: { tool: string; input?: string; card?: unknown };

    channel?: string;

    progress?: boolean;

    automatic?: string;

    [other: string]: unknown;
}

/** The meta keys a notice holds when it is only figures for the meters (cost, context...): such a notice is not drawn. */
const FIGURES = ["cost", "models", "calls", "context", "account", "mcp", "title", "plan"];

/** The chat after one event. Events that are not about the thread leave it as it was. */
export function applyEvent(state: ChatState, data: unknown): ChatState {

    if (!data || typeof data !== "object")
        return state;

    const event = data as { type?: unknown; [key: string]: unknown };

    switch (event.type) {

        case "clearLog":
            return { ...EMPTY_CHAT, nextKey: state.nextKey, working: state.working, doing: state.doing };

        case "busy":
            return {
                ...state,
                working: event.running === true,
                doing: event.running === true && typeof event.doing === "string" ? event.doing : undefined,
                ...(event.running === true ? {} : { live: undefined })
            };

        case "unsent": {

            const text = typeof event.text === "string" ? event.text : "";
            const rows = [...state.rows];

            for (let i = rows.length - 1; i >= 0; i--) {

                const row = rows[i];

                if (row.kind === "you" && row.text === text.trim()) {

                    rows[i] = { ...row, failed: true };

                    return { ...state, rows };
                }
            }

            return add(state, { kind: "you", text: text.trim(), failed: true });
        }

        case "log":
            return logLine(state, typeof event.text === "string" ? event.text : "", (event.meta ?? {}) as LogMeta, event.stream);

        default:
            return state;
    }
}

function logLine(state: ChatState, raw: string, meta: LogMeta, stream: unknown): ChatState {

    const text = raw.replace(/\s+$/, "");

    switch (meta.kind) {

        case "prompt":
            return meta.automatic
                ? add(state, { kind: "note", text: meta.automatic })
                : add({ ...state, live: undefined }, { kind: "you", text });

        case "delta":
            return meta.channel === "message" ? { ...state, live: text } : state;

        case "message":
            return text ? add({ ...state, live: undefined }, { kind: "ai", text }) : { ...state, live: undefined };

        case "reasoning":
            return text ? add(state, { kind: "thinking", text }) : state;

        case "tool.start":
            return add(state, { kind: "tool", callId: meta.callId, tool: meta.tool ?? (text || "tool"), detail: meta.detail, state: "running" });

        case "tool.end": {

            const rows = [...state.rows];

            for (let i = rows.length - 1; i >= 0; i--) {

                const row = rows[i];

                if (row.kind === "tool" && row.state === "running" && (meta.callId ? row.callId === meta.callId : row.tool === meta.tool)) {

                    rows[i] = { ...row, state: meta.ok === false ? "failed" : "ok", ...(meta.ms !== undefined ? { ms: meta.ms } : {}) };

                    return { ...state, rows };
                }
            }

            return state;
        }

        case "ask": {

            if (!meta.askId)
                return state;

            const gate = !!meta.permission?.card;
            const choices = gate
                ? [{ label: "Allow once", allows: true }, { label: "Deny" }]
                : (meta.options ?? []).map(option => ({ label: option.label, ...(option.description ? { description: option.description } : {}), ...(option.allows !== undefined ? { allows: option.allows } : {}) }));

            return add(state, {
                kind: "ask",
                askId: meta.askId,
                text: meta.prompt ?? text,
                choices,
                ...(meta.permission ? { permission: { tool: meta.permission.tool, ...(meta.permission.input ? { input: meta.permission.input } : {}), gate } } : {})
            });
        }

        case "answer": {

            const rows = state.rows.map(row => row.kind === "ask" && row.askId === meta.askId ? { ...row, answer: text } : row);

            return { ...state, rows };
        }

        case "error":
            return add(state, { kind: "error", text });

        case "notice": {

            if (meta.progress || FIGURES.some(key => meta[key] !== undefined) || !text)
                return state;

            return add(state, { kind: "note", text });
        }

        case "compacted":
            return add(state, { kind: "note", text: text || "The conversation was compacted." });

        case undefined:
            return text && stream !== "stdout" ? add(state, { kind: "note", text }) : state;

        default:
            // tool.output, tool.update, files.changed and the rest: the PC's own page shows them.
            return state;
    }
}

function add(state: ChatState, row: DistributiveOmit<Row, "key">): ChatState {

    return { ...state, rows: [...state.rows, { ...row, key: state.nextKey } as Row], nextKey: state.nextKey + 1 };
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

/** The open question the chat waits on, if any. */
export function openAsk(state: ChatState): Extract<Row, { kind: "ask" }> | undefined {

    for (let i = state.rows.length - 1; i >= 0; i--) {

        const row = state.rows[i];

        if (row.kind === "ask" && row.answer === undefined)
            return row;
    }

    return undefined;
}
