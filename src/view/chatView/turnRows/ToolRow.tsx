import { labelVerb } from "../../../core/agent/providers/describe";
import { ChatToolCall } from "../../ui";
import { ToolBody, type ToolTextAsk, readFile, readRange, toolHeading, toolIcon } from "../../chat/toolKinds";
import { prettyJson } from "../../text/prettyJson";
import { ALLOWED_MARK, ALLOWED_PREFIX, callSubject, watchable, type ToolCall } from "../turns";

/**
 * One tool call, closed by default: the UI library's ToolPanel. The
 * closed row shows an icon for the kind of tool, the verb in bold and
 * what it acted on ("Read app.js", "Run npm test"), and how long it took.
 * A read's file is a link that opens it, with the lines it asked for
 * beside it. A failed call says why under its row. Opening it shows the
 * call drawn by its kind (see `ToolBody`): a command as a terminal, an
 * edit as old text over new, anything else as its arguments.
 */
export function ToolRow({ call, onOpenFile, onStop, onOpenToolText, onWatch, watching }: {
    call: ToolCall;

    /** Opens a file a read was about, from the link on its row. */
    onOpenFile?(path: string): void;

    /** The Stop button on the row while the call runs. Absent, no button. */
    onStop?(callId: string): void;

    /** See `ChatViewProps.onOpenToolText`. */
    onOpenToolText?(callId: string, ask: ToolTextAsk, subject: string): void;

    /** The drawer button on a running command's row - see `ChatViewProps.runHost`. */
    onWatch?(callId: string): void;

    /** The drawer shows this command now: its drawer button looks pressed. */
    watching?: boolean;
}) {

    const failed = call.outcome?.ok === false;

    // "Reading app.js" is shown as "Read" and "app.js"; a bare tool
    // name has no heading and keeps its own look.
    const heading = toolHeading(call.name);
    const shown = heading?.verb ?? call.name;
    const file = onOpenFile ? readFile(call.name, call.detail) : undefined;
    const range = readRange(call.name, call.detail);

    // What came back, on a call that worked. A failed call's `detail` is
    // why it failed, and is already shown under its row. On an older
    // chat the providers kept only the start of a result and ended a cut
    // one with "...", so the card says so rather than pass it off as all
    // of it.
    const kept = call.outcome?.returned;
    const returned = call.outcome && !failed ? call.outcome.detail ?? "" : "";
    const output = !kept && returned.endsWith("...")
        ? `${returned}\n\n(Cut short - only the start of what the tool returned is kept.)`
        : returned;

    // A failed call's error is under its row already. Its whole text is
    // shown when opened only when it is more than that one line - a
    // failed test run's output, say.
    const keptShown = kept && (!failed || kept.lines > 1) ? kept : undefined;

    const callId = call.callId;

    return (
        <ChatToolCall
            name={call.name}
            input={call.detail === undefined ? undefined : prettyJson(call.detail)}
            icon={toolIcon(call.name)}
            // The mark goes on the shown name; our own check's note says
            // how the call was decided.
            title={call.note
                ? `${shown} · ${call.note}`
                : call.allowed && !call.name.startsWith(ALLOWED_PREFIX)
                    ? `${shown} · ${ALLOWED_MARK}`
                    : heading
                        ? shown
                        : undefined}
            // A titled call shows what it acted on after the verb; a bare
            // name keeps its argument line - without it the row says nothing.
            detail={heading
                ? heading.target
                : call.detail && !call.name.startsWith(ALLOWED_PREFIX) && !labelVerb(call.name) ? call.detail : undefined}
            onDetailClick={file ? () => onOpenFile?.(file) : undefined}
            tags={range ? [range] : undefined}
            running={!call.outcome}
            failed={failed}
            failureReason={call.outcome?.detail}
            output={output}
            durationMs={call.outcome?.ms}
            liveOutput={call.output}
            allowed={call.allowed}
            refused={call.refused}
            // Only a call with an id: it is how the runtime finds it.
            onStop={onStop && call.callId && !call.outcome ? () => onStop(call.callId!) : undefined}
            onWatch={onWatch && callId && watchable(call) ? () => onWatch(callId) : undefined}
            watching={watching}
            body={
                <ToolBody
                    name={call.name}
                    detail={call.detail}
                    asked={call.asked}
                    running={!call.outcome}
                    live={call.outcome ? undefined : call.output}
                    liveCut={call.outcome ? undefined : call.outputCut}
                    noLiveOutput={!call.outcome && call.liveOutput === false}
                    output={output || undefined}
                    args={call.args}
                    returned={keptShown}
                    onOpen={onOpenToolText && callId
                        ? ask => onOpenToolText(callId, ask, callSubject(call.name))
                        : undefined} />
            } />
    );
}
