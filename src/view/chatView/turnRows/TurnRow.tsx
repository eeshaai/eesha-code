import { memo } from "react";
import { Button, ChatAnswered, ChatHandoverLine, ChatProse, ChatRetry, ChatToolRun, ChatTurn, ChatTurnNote, ChatTurnText, ThinkingBlock } from "../../ui";
import { type ToolTextAsk, failureLine, toolSummary } from "../../chat/toolKinds";
import Markdown from "../../Markdown";
import { OpenFileContext } from "../../markdown/FileLinks";
import { LiveMarkdown } from "../../markdown/LiveMarkdown";
import { pathLabel } from "../../text/changedFiles";
import { thinkingSummary } from "../../text/plainLine";
import type { SideMark } from "../sideMarks";
import { type Turn } from "../turns";
import { ToolRow } from "./ToolRow";

/**
 * One row of the thread. Memoized: with every finished turn kept as
 * the same object between renders (see `reuseTurns`) and the callbacks
 * kept stable (see `ChatView`), a streamed chunk re-draws only the row
 * that is being written, not the whole conversation above it.
 */
export const TurnRow = memo(function TurnRow({ turn, named, stamped, askLive, canAnswer, onRerun, onGoBack, side, sideWorking, onSide, onOpenFile, onRetry, retryAgain, onStopCall, onOpenToolText, onWatch, watched, onSummarise }: {
    turn: Turn;

    /** Whether to show which sub-agent spoke - it changed from the row before. */
    named: boolean;

    stamped: boolean;

    askLive: boolean;

    /** Whether the surface can take an answer at all. */
    canAnswer: boolean;

    onRerun?(prompt: string): void;

    /** See `ChatViewProps.onGoBack`. Given only to the person's messages, and only while the agent is not working. */
    onGoBack?(turnId: string, text: string, edited?: string): void;

    /** The message's fork icon - see `sideMark`. Absent: none. */
    side?: SideMark;

    /** Its side chat's agent is answering now. */
    sideWorking?: boolean;

    /** The fork icon was clicked. */
    onSide?(turnId: string): void;

    onOpenFile?(path: string): void;

    /** Sends {@link retrySend}'s message. Given only to the error that ended the last turn - see {@link retryTurnId}. */
    onRetry?(): void;

    /** The Retry button sends your last message again - false only when there is none. */
    retryAgain?: boolean;

    /** The Stop button on a running call's row: opens the "Stop this command?" dialog. Given only while a turn runs. */
    onStopCall?(callId: string): void;

    /** See `ChatViewProps.onOpenToolText`. */
    onOpenToolText?(callId: string, ask: ToolTextAsk, subject: string): void;

    /** The drawer button on a running command's row. Given only while a turn runs and there is a drawer to show it in. */
    onWatch?(callId: string): void;

    /** The call id of the command the drawer shows now, while it is open on it. */
    watched?: string;

    /** The Summarise instead button. Given only to a compact that freed too little, while it is the thread's last row and nothing runs. */
    onSummarise?(): void;
}) {

    // Where the chat moved runtime: a line across, and the saved
    // transcript behind a click.
    if (turn.shape === "handover")
        return <ChatHandoverLine text={turn.text} file={turn.file} onOpenFile={onOpenFile} />;

    // The Compact button's outcome: the same line across, and the
    // runtime's summary behind Summary when it sent one.
    if (turn.shape === "compacted")
        return (
            <>
                <ChatHandoverLine text={turn.text} />
                {turn.file && onOpenFile && (
                    <div className="ee-chat-acts">
                        <Button type="button" size="sm" variant="secondary" fill="outline" title={turn.file} onClick={() => onOpenFile(turn.file!)}>Summary</Button>
                    </div>
                )}
                {turn.offerSummary && onSummarise && (
                    <div className="ee-chat-acts">
                        <Button type="button" size="sm" variant="secondary" fill="outline" title="Kiro writes a summary of the conversation and carries on from it. Uses model calls, so it costs credits." onClick={onSummarise}>Summarise instead (costs credits)</Button>
                    </div>
                )}
            </>
        );

    // Background work: the same line across, and a job's output behind
    // Output. The line's own link says "transcript", so it is not used.
    if (turn.shape === "background")
        return (
            <>
                <ChatHandoverLine text={turn.text} />
                {turn.file && onOpenFile && (
                    <div className="ee-chat-acts">
                        <Button type="button" size="sm" variant="secondary" fill="outline" title={turn.file} onClick={() => onOpenFile(turn.file!)}>Output</Button>
                    </div>
                )}
            </>
        );

    return (
        <ChatTurn shape={turn.shape} agent={named ? turn.agent : undefined}>

            {turn.shape === "tools"
                ? (
                    <ChatToolRun
                        calls={turn.calls.map(call => {

                            // Why it failed, under the closed group: what the
                            // runtime said, or our own check's word on a call
                            // it refused.
                            const why = call.outcome?.ok === false
                                ? call.outcome.detail || (call.refused ? call.note : undefined)
                                : undefined;

                            return {
                                key: call.id,
                                status: !call.outcome ? "pending" as const : call.outcome.ok === false ? "danger" as const : "success" as const,
                                content: <ToolRow call={call} onOpenFile={onOpenFile} onStop={onStopCall} onOpenToolText={onOpenToolText} onWatch={onWatch} watching={call.callId !== undefined && call.callId === watched} />,
                                ...(why ? { failureReason: failureLine(call.name, why) } : {})
                            };
                        })}
                        summary={toolSummary(turn.calls.map(call => call.name))}
                        // The time shows only once every call has said how long it took.
                        durationMs={turn.calls.every(call => call.outcome?.ms !== undefined)
                            ? turn.calls.reduce((sum, call) => sum + (call.outcome?.ms ?? 0), 0)
                            : undefined} />
                )
                : turn.shape === "ask"
                    ? (turn.answer !== undefined && !turn.viaMessage
                        // Answered: the question, and the reply under it.
                        ? (
                            <>
                                <ChatTurnText>{turn.text}</ChatTurnText>
                                <ChatAnswered answer={turn.answer} />
                            </>
                        )
                        // Otherwise the question alone, as it arrived.
                        // Answering it is done from the card pinned at
                        // the foot (see `activeBatch` in ChatView); with
                        // no session to answer into, a note says so.
                        : (
                            <>
                                <ChatTurnText>{turn.text}</ChatTurnText>
                                {!canAnswer && askLive && (
                                    <ChatTurnNote>Waiting for an answer nobody at this panel can give.</ChatTurnNote>
                                )}
                            </>
                        ))
                    : turn.shape === "thought"
                        ? (
                            <ThinkingBlock
                                text={turn.text}
                                summary={thinkingSummary(turn.text, turn.live === true)}
                                live={turn.live}
                                renderText={text => <div className="md-body"><Markdown>{text}</Markdown></div>} />
                        )
                        : turn.shape === "user" || turn.shape === "ai"
                            ? (
                                <ChatProse
                                    role={turn.shape}
                                    // Its files show once the host has logged it. Until then
                                    // a message with no text needs something to show.
                                    text={turn.text || (turn.pending ? "Files only" : "")}
                                    live={turn.live}
                                    at={turn.at}
                                    stamped={stamped}
                                    pending={turn.pending}
                                    attachments={turn.attachments?.map(file => ({ path: file.path, label: pathLabel(file.path) }))}
                                    sentWith={turn.sentWith}
                                    usage={turn.usage}
                                    bodyClassName="md-body"
                                    renderText={text => (
                                        // Web links open in a new tab; file paths and file links open the file.
                                        <OpenFileContext.Provider value={{ open: onOpenFile }}>
                                            {turn.live
                                                // Still being written: redraws at most every 100 ms.
                                                ? <LiveMarkdown>{text}</LiveMarkdown>
                                                : <Markdown>{text}</Markdown>}
                                        </OpenFileContext.Provider>
                                    )}
                                    onRerun={onRerun}
                                    onGoBack={onGoBack ? () => onGoBack(turn.id, turn.text) : undefined}
                                    onEditSend={onGoBack ? text => onGoBack(turn.id, turn.text, text) : undefined}
                                    fork={side && onSide ? { state: side, working: sideWorking, onClick: () => onSide(turn.id) } : undefined}
                                    onOpenFile={onOpenFile} />
                            )
                            : (
                                /* An error is plain text; rendering it as
                                   markdown turns a stray `#` into a heading. */
                                <>
                                    <ChatTurnText>{turn.text}</ChatTurnText>
                                    {onRetry && <ChatRetry again={retryAgain === true} onRetry={onRetry} />}
                                </>
                            )}
        </ChatTurn>
    );
});
