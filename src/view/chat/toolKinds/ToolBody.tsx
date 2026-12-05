import React from "react";
import { labelVerb } from "../../../core/agent/providers/describe";
import { textDiffChanges } from "../../diff/textChanges";
import { CodeBlock, TextDiff } from "../../ui";
import { NO_LIVE_OUTPUT_NOTE, cut, type ToolBodyProps } from "./shared";
import { KeptBody } from "./KeptBody";
import { Label } from "./Label";
import { Args } from "./Args";

/**
 * A call's argument line as name and value pairs.
 *
 * The engine writes a call's arguments as `name=value, name=value` (see
 * `describeArguments`). A line in any other shape - a bare command, a
 * title - gives undefined. A value that itself holds ", name=" is split
 * there: the line is all there is to go on.
 */
export function argPairs(detail: string | undefined): Array<[string, string]> | undefined {

    if (!detail || !/^[A-Za-z_][\w.-]*=/.test(detail))
        return undefined;

    return detail.split(/, (?=[A-Za-z_][\w.-]*=)/).map(part => {

        const at = part.indexOf("=");

        return [part.slice(0, at), part.slice(at + 1)] as [string, string];
    });
}

/**
 * An opened call's body, shaped by its kind:
 *
 * 1. A command is a terminal: `$ command`, then what it printed.
 * 2. An edit is its old text over its new text, the changed words marked.
 * 3. Anything else is its arguments, one per line, then what it returned.
 *
 * A call the chat kept whole texts for (`args`, `returned`) is drawn by
 * `KeptBody`: long texts as first and last lines with an Open button.
 * An older chat has only the one cut line the log kept (`detail`,
 * `output`), drawn here as it always was.
 *
 * Why a call failed is not here: the row shows it under itself, open or
 * closed.
 */
export function ToolBody(props: ToolBodyProps) {

    const { name, detail, asked, live, noLiveOutput, output, args, returned } = props;

    if (args !== undefined || returned !== undefined)
        return (
            <>
                <KeptBody {...props} />
                {asked && (
                    <>
                        <Label>Asked to run</Label>
                        <CodeBlock code={asked} language="text" />
                    </>
                )}
            </>
        );

    const verb = labelVerb(name);
    const pairs = argPairs(detail);
    const value = (...keys: string[]): string | undefined => pairs?.find(([key]) => keys.includes(key))?.[1];

    // A command: the `command` argument, or the whole line when the
    // runtime sent the command alone (Copilot's shell does).
    const command = verb === "Executing" ? (pairs ? value("command") : detail) : undefined;

    const before = verb === "Editing" ? value("old_string", "old_str") : undefined;
    const after = verb === "Editing" ? value("new_string", "new_str") : undefined;
    const isEdit = before !== undefined && after !== undefined;

    let main: React.ReactNode;

    if (command !== undefined) {

        // What it printed goes in the same box, under the command.
        const printed = live ?? output;

        main = (
            <>
                <div aria-live={live ? "polite" : undefined}>
                    <CodeBlock code={printed ? `$ ${command}\n${printed}` : `$ ${command}`} language="text" />
                </div>
                {noLiveOutput && !printed && <div className="chat-tool-note">{NO_LIVE_OUTPUT_NOTE}</div>}
                <Args pairs={pairs} skip={["command"]} />
            </>
        );
    }
    else if (isEdit) {

        const path = value("file_path", "path");

        main = (
            <>
                {path && <div className="chat-tool-edit__path">{path}</div>}
                <div className="chat-tool-edit__diff">
                    <TextDiff changes={textDiffChanges(before, after)} />
                </div>
                {(cut(before) || cut(after)) && (
                    <div className="chat-tool-note">Cut short - the log keeps only the start of each text.</div>
                )}
                <Args pairs={pairs} skip={["file_path", "path", "old_string", "old_str", "new_string", "new_str"]} />
            </>
        );
    }
    else {

        main = (
            <>
                <Label>Input</Label>
                {pairs
                    ? <Args pairs={pairs} skip={[]} />
                    : detail
                        ? <CodeBlock code={detail} language="text" />
                        : <div className="chat-tool-note">No arguments.</div>}
                {live && (
                    <>
                        <Label>Output so far</Label>
                        <div aria-live="polite">
                            <CodeBlock code={live} language="text" />
                        </div>
                    </>
                )}
                {output && (
                    <>
                        <Label>Output</Label>
                        <CodeBlock code={output} language="text" />
                    </>
                )}
            </>
        );
    }

    return (
        <>
            {main}
            {asked && (
                <>
                    <Label>Asked to run</Label>
                    <CodeBlock code={asked} language="text" />
                </>
            )}
        </>
    );
}
