import React from "react";
import { ChatTurn, ThinkingBlock } from "../../ui";
import { type Turn } from "../turns";
import { subagentSummary } from "../thread";

/**
 * A sub agent's back-to-back rows as one line under its name, closed
 * until clicked. The line says what it is doing, or what it came back
 * with (see {@link subagentSummary}). Opened, its rows are drawn as they
 * are without the fold.
 */
export function SubagentFold({ agent, turns, running, children }: {
    agent: string;

    /** The rows it holds, for the closed line. */
    turns: readonly Turn[];

    /** Whether the chat's turn is still running. */
    running: boolean;

    /** The rows it holds, drawn. */
    children: React.ReactNode;
}) {

    const { text, live } = subagentSummary(turns, running);

    return (
        <ChatTurn shape="subagent">
            <ThinkingBlock
                className="chat-subagent"
                text=""
                label={agent}
                summary={text}
                live={live}
                renderText={() => children} />
        </ChatTurn>
    );
}
