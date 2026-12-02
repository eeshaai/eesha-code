/*
 * finish_turn: the tool every session calls as the last step of each
 * turn, to say how the turn ended - the work is done, the agent waits for
 * the person, or it is blocked.
 *
 * Why it exists: a runtime (Kiro most of all) sometimes ends a turn in
 * the middle of the work, with a normal end. Without this tool Eesha Code
 * cannot tell that from a finished turn. With it, a turn that ended
 * normally but never called the tool gets a message from Eesha Code
 * asking the agent to carry on - at most MOST_CARRY_ONS times a turn.
 *
 * Every runtime gets the tool the same way: from Eesha Code's own tool
 * server (`eesha mcp`). The server tells the chat when it is called. An
 * evaluation's variant does not get it: its report compares what each
 * runtime does on its own.
 */

export const FINISH_TURN_TOOL_NAME = "finish_turn";

/** The three ways a turn can end, as the agent says it. */
export const FINISH_STATUSES = ["done", "waiting", "blocked"] as const;

export type FinishStatus = typeof FINISH_STATUSES[number];

/** What the agent said in finish_turn. `reason` is there for "blocked". */
export interface Finish {

    status: FinishStatus;

    reason?: string;
}

/** The tool as our tool server lists it. */
export const FINISH_TURN_TOOL = {
    name: FINISH_TURN_TOOL_NAME,
    description:
        "Call this once at the end of every turn, as your last step - also when you only answered a question. "
        + "status \"done\": the work you were asked for is finished. "
        + "status \"waiting\": you asked the person something and need the answer. "
        + "status \"blocked\": you cannot go on - say why in reason. "
        + "Do not call it while work is left. When a turn ends without it, Eesha Code asks you to carry on.",
    inputSchema: {
        type: "object",
        properties: {
            status: { type: "string", enum: [...FINISH_STATUSES], description: "How the turn ends: done, waiting or blocked." },
            reason: { type: "string", description: "Why you cannot go on. Needed for blocked." }
        },
        required: ["status"],
        additionalProperties: false
    } as Record<string, unknown>
};

/** The rule every session is told, beside the tool. */
export const FINISH_TURN_RULE = "At the end of every turn, call finish_turn once, as your last step, even when you only answered a question. "
    + "Use 'done' when the work is finished, 'waiting' when you asked the person something, "
    + "'blocked' with the reason when you cannot go on. Do not call it while work is left.";

/** The message Eesha Code sends when a turn ended normally without the tool. */
export const CARRY_ON_TEXT = "You ended without calling finish_turn. If the work is finished, call it now. If not, carry on.";

/** The most "carry on" messages one turn gets. */
export const MOST_CARRY_ONS = 3;

/** The line the thread draws in place of the n-th "carry on" message. */
export function carryOnLine(n: number): string {

    return `The agent ended its turn without calling finish_turn. Eesha Code asked it to carry on (${n} of ${MOST_CARRY_ONS}).`;
}

/**
 * The tool's input, checked. A string is the problem, as the answer the
 * agent gets back so it can call again.
 */
export function readFinish(input: unknown): Finish | string {

    const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

    const status = typeof args.status === "string" ? args.status.trim().toLowerCase() : "";

    if (!(FINISH_STATUSES as readonly string[]).includes(status))
        return "Call finish_turn with status \"done\", \"waiting\" or \"blocked\".";

    const reason = typeof args.reason === "string" ? args.reason.trim() : "";

    if (status === "blocked" && !reason)
        return "Say why you are blocked: call finish_turn again with status \"blocked\" and a reason.";

    return { status: status as FinishStatus, ...(reason ? { reason } : {}) };
}

/** How a turn ended, for the notice and the turnEnd hooks. */
export type TurnOutcome = "done" | "failed" | "waiting" | "blocked" | "gaveUp";

export interface TurnEnding {

    outcome: TurnOutcome;

    /** "blocked": the agent's reason. "gaveUp": why Eesha Code stopped asking. */
    reason?: string;
}

/** What `afterCall` is told about the call that just ended. */
export interface CallEnd {

    /** The call ended normally. A failed call (out of tokens, refused, timed out) is never carried on. */
    succeeded: boolean;

    /** The person pressed Stop. */
    stopped: boolean;

    /** What the agent said in finish_turn in this call, if it called it. */
    finish?: Finish;

    /** The session loaded our tools, so it could call finish_turn. */
    offered: boolean;

    /** Somebody answers this chat. An evaluation's variant does not. */
    attended: boolean;

    /** "Carry on" messages sent so far in this turn. */
    carried: number;

    /**
     * An implementation chat, after a "carry on" message: the ticked
     * boxes in the plan before that message and after it.
     */
    ticked?: { before: number; after: number };
}

/**
 * After each call of a turn: send another "carry on" message, or end
 * the turn and say how it ended.
 */
export function afterCall(end: CallEnd): { carryOn: true } | { carryOn: false; ending: TurnEnding } {

    if (!end.succeeded)
        return { carryOn: false, ending: { outcome: "failed" } };

    // No notice goes out for a stopped turn: the person knows.
    if (end.stopped)
        return { carryOn: false, ending: { outcome: "done" } };

    if (end.finish)
        return { carryOn: false, ending: { outcome: end.finish.status, ...(end.finish.reason ? { reason: end.finish.reason } : {}) } };

    // Nothing to go on: the session could not call the tool (the org's
    // settings turned MCP off, our server did not start), or nobody is
    // there. The turn ends as it always did.
    if (!end.offered || !end.attended)
        return { carryOn: false, ending: { outcome: "done" } };

    if (end.ticked && end.ticked.after <= end.ticked.before)
        return { carryOn: false, ending: { outcome: "gaveUp", reason: "The agent stopped without finishing, and ticked no new box after it was asked to carry on." } };

    if (end.carried >= MOST_CARRY_ONS)
        return { carryOn: false, ending: { outcome: "gaveUp", reason: `The agent stopped ${end.carried} times without finishing.` } };

    return { carryOn: true };
}

/** The thread's line for a turn that ended waiting, blocked or given up on. Nothing for the others. */
export function endingLine(ending: TurnEnding): string | undefined {

    switch (ending.outcome) {

        case "waiting":
            return "The agent is waiting for your answer.";

        case "blocked":
            return `The agent is blocked: ${ending.reason ?? "it gave no reason."}`;

        case "gaveUp":
            return `${ending.reason ?? "The agent stopped without finishing."} Eesha Code stopped asking it to carry on.`;

        default:
            return undefined;
    }
}

/** Whether a tool line is a finish_turn call, by any runtime's name for it. The thread does not draw these. */
export function isFinishTool(tool: string | undefined): boolean {

    return /finish_turn/i.test(tool ?? "");
}

/**
 * The chat a session belongs to, from the name `ai@1` gives it
 * (`AgentSessionConfig.chat`): `chat:<chat id>/<task>` for every turn a
 * chat runs. Nothing for a session no chat runs.
 */
export function chatOfSession(chat: string | undefined): string | undefined {

    return /^chat:([A-Za-z0-9][A-Za-z0-9_-]*)\//.exec(chat ?? "")?.[1];
}
