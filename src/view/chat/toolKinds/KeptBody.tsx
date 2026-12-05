import { labelVerb } from "../../../core/agent/providers/describe";
import { keptLines, toolText, WHOLE_INPUT } from "../../../core/events/shortText";
import type { ToolArg, ToolText } from "../../../core/models/run";
import type { ToolTextAsk } from "../../../server/protocol";
import { textDiffChanges } from "../../diff/textChanges";
import { TextDiff } from "../../ui";
import type { ToolBodyProps } from "./shared";
import { KeptText } from "./KeptText";
import { Label } from "./Label";
import { LiveText } from "./LiveText";
import { KeptArgs } from "./KeptArgs";
import { OpenButton } from "./OpenButton";

/**
 * An opened call drawn from its kept texts (see `ToolBodyProps.args`).
 * The same three shapes as `ToolBody`: a command as a terminal, an edit
 * as old text over new, anything else as its arguments and then what it
 * returned.
 *
 * A text of 10 lines or fewer shows whole. A longer one shows its first
 * 3 and last 3 lines, how many are left out, and a button that opens all
 * of it in the editor.
 */
export function KeptBody({ name, args = [], returned, output, running, live, liveCut, noLiveOutput, onOpen }: ToolBodyProps) {

    const verb = labelVerb(name);
    const arg = (...names: string[]): ToolArg | undefined => args.find(one => names.includes(one.name));
    const opener = (ask: ToolTextAsk): (() => void) | undefined => onOpen ? () => onOpen(ask) : undefined;
    const openInput = (one: ToolArg): (() => void) | undefined => opener({ part: "input", arg: one.name });

    // What a finished call returned. A provider that gave no whole text
    // left only the short line the log keeps: shown, with nothing to open.
    const finished = returned ?? (output !== undefined ? toolText(output) : undefined);
    const openOutput = returned ? opener({ part: "output" }) : undefined;

    // A command: the `command` argument, or the whole input when the
    // runtime sent the command alone.
    const command = verb === "Executing" ? arg("command") ?? arg(WHOLE_INPUT) : undefined;

    if (command) {

        // A long command (a script run inline) gets its own box; the
        // usual one-line command sits at the top of the output's box.
        const shell = command.text.tail === undefined ? `$ ${command.text.head}` : undefined;

        return (
            <>
                {!shell && (
                    <>
                        <KeptText text={{ ...command.text, head: `$ ${command.text.head}` }} open={openInput(command)} label="Open full command" />
                        <Label>Output</Label>
                    </>
                )}
                {running
                    ? <LiveText text={live} cut={liveCut} prefix={shell} noLiveOutput={noLiveOutput} />
                    : <KeptText text={finished ?? EMPTY} prefix={shell} open={openOutput} label="Open full output" />}
                <KeptArgs args={args} skip={[command.name]} open={openInput} />
            </>
        );
    }

    const before = verb === "Editing" ? arg("old_string", "old_str") : undefined;
    const after = verb === "Editing" ? arg("new_string", "new_str") : undefined;

    if (before && after) {

        const path = arg("file_path", "path");
        const shortened = before.text.tail !== undefined || after.text.tail !== undefined;
        const openDiff = opener({ part: "diff", before: before.name, after: after.name });

        return (
            <>
                {path && <div className="chat-tool-edit__path">{path.text.head}</div>}
                <div className="chat-tool-edit__diff">
                    <TextDiff changes={textDiffChanges(keptForm(before.text), keptForm(after.text))} />
                </div>
                {shortened && (
                    <div className="chat-tool-kept__foot">
                        <span>Shortened - the old text has {before.text.lines} lines, the new text {after.text.lines}.</span>
                        {openDiff && <OpenButton onClick={openDiff}>Open full diff</OpenButton>}
                    </div>
                )}
                <KeptArgs args={args} skip={[path?.name, before.name, after.name]} open={openInput} />
            </>
        );
    }

    return (
        <>
            <Label>Input</Label>
            {args.length
                ? <KeptArgs args={args} skip={[]} open={openInput} />
                : <div className="chat-tool-note">No arguments.</div>}
            {running && live && (
                <>
                    <Label>Output so far</Label>
                    <LiveText text={live} cut={liveCut} />
                </>
            )}
            {!running && finished && finished.lines > 0 && (
                <>
                    <Label>Output</Label>
                    <KeptText text={finished} open={openOutput} label="Open full output" />
                </>
            )}
        </>
    );
}

/** Nothing printed. */
export const EMPTY: ToolText = { head: "", lines: 0 };

/** A kept text as one text for a diff: a long one's first lines, a line saying how many are left out, its last lines. */
export function keptForm(text: ToolText): string {

    return text.tail === undefined
        ? text.head
        : `${text.head}\n... ${text.lines - keptLines(text)} lines not shown here ...\n${text.tail}`;
}
