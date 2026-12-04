/**
 * A tool call in the chat, drawn by its kind: its icon, what a run of
 * calls did in a few words, and what an opened call shows.
 *
 * The kind is the verb the engine puts at the start of a call's title
 * ("Reading app.js", "Executing 'npm test'" - see `toolLabel`). A title
 * with no known verb, such as an MCP tool's own name or a Kiro title we
 * cannot read, gets the plain look: the wrench, and its arguments.
 */
import React, { useEffect, useRef } from "react";
import { labelVerb } from "../../core/agent/providers/describe";
import { EDGE_LINES, keptLines, linesOf, toolText, WHOLE_INPUT, WHOLE_LINES } from "../../core/events/shortText";
import type { ToolArg, ToolText } from "../../core/models/run";
import type { ToolTextAsk } from "../../server/protocol";
import { textDiffChanges } from "../diff/textChanges";
import { Button, CodeBlock, TextDiff } from "../ui";
import type { IconName } from "../ui";

/** The icon at the start of a call's row. */
export function toolIcon(name: string): IconName {

    if (name.startsWith("Searching web "))
        return "globe";

    switch (labelVerb(name)) {
        case "Reading": return "file";
        case "Writing": return "file-new";
        case "Editing": return "edit";
        case "Listing": return "folder-open";
        case "Searching": return "search";
        case "Executing": return "terminal";
        case "Fetching": return "globe";
        case "Running": return "tree";
        default: return "wrench";
    }
}

/**
 * What a run of calls did, in a few words: "read 2 files, ran 1
 * command". Each kind once, in the order it first came.
 *
 * Empty when every call is of no known kind: "8 other calls" next to the
 * group's own "Used 8 tools" says the same count twice.
 */
export function toolSummary(names: readonly string[]): string {

    const counts = new Map<string, number>();

    for (const name of names) {

        const verb = labelVerb(name) ?? "";

        counts.set(verb, (counts.get(verb) ?? 0) + 1);
    }

    if (counts.size === 1 && counts.has(""))
        return "";

    return [...counts].map(([verb, count]) => summaryPart(verb, count)).join(", ");
}

function summaryPart(verb: string, count: number): string {

    const of = (one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

    switch (verb) {
        case "Reading": return `read ${of("file", "files")}`;
        case "Writing": return `wrote ${of("file", "files")}`;
        case "Editing": return `edited ${of("file", "files")}`;
        case "Listing": return `listed ${of("folder", "folders")}`;
        case "Searching": return of("search", "searches");
        case "Executing": return `ran ${of("command", "commands")}`;
        case "Fetching": return `fetched ${of("page", "pages")}`;
        case "Running": return `started ${of("task", "tasks")}`;
        default: return of("other call", "other calls");
    }
}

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
 * A titled call's row, split in two: the verb in plain bold ("Read",
 * "Run"), then what it acted on in code font ("app.js", "npm test"), with
 * the quotes the engine put round it taken off. Undefined for a call that
 * has no title we know - a bare tool name keeps its own look.
 */
export function toolHeading(name: string): { verb: string; target: string } | undefined {

    for (const [prefix, verb] of HEADINGS) {

        if (!name.startsWith(prefix))
            continue;

        const rest = name.slice(prefix.length);
        const target = /^'(.*)'$/s.exec(rest)?.[1] ?? rest;

        return target ? { verb, target } : undefined;
    }

    return undefined;
}

/**
 * A failed call's reason as one line under a closed group of calls: the
 * call as its row names it, then why ("Read app.js: no such file"), so
 * the line says which call it is about without opening the group.
 */
export function failureLine(name: string, reason: string): string {

    const heading = toolHeading(name);

    return `${heading ? `${heading.verb} ${heading.target}` : name}: ${reason}`;
}

/** Each title's opening words and the verb the row shows for them. "Searching web" comes before "Searching". */
const HEADINGS: ReadonlyArray<[string, string]> = [
    ["Searching web ", "Search web"],
    ["Running task ", "Task"],
    ["Reading ", "Read"],
    ["Writing ", "Write"],
    ["Editing ", "Edit"],
    ["Listing ", "List"],
    ["Searching ", "Search"],
    ["Executing ", "Run"],
    ["Fetching ", "Fetch"]
];

/** The argument names a file's path comes under, in the order `toolPath` tries them. */
const PATH_KEYS = ["file_path", "path", "filePath", "file", "target", "notebook_path"];

/**
 * The file a read opened, when the row can open it too: a full path that
 * the log did not cut short. A path relative to some folder is left
 * alone - a file is opened by its full path.
 */
export function readFile(name: string, detail: string | undefined): string | undefined {

    if (labelVerb(name) !== "Reading")
        return undefined;

    const pairs = argPairs(detail);
    const path = PATH_KEYS.map(key => pairs?.find(([one]) => one === key)?.[1]).find(Boolean);

    return path && !cut(path) && /^(?:[A-Za-z]:[\\/]|[\\/])/.test(path) ? path : undefined;
}

/**
 * Which lines a read asked for, as "lines 1-200" or "from line 40".
 * Claude sends `offset` (the first line) and `limit` (how many); Copilot
 * sends `view_range` as [first, last], where a last of -1 is the end of
 * the file. Undefined when the read took the whole file.
 */
export function readRange(name: string, detail: string | undefined): string | undefined {

    if (labelVerb(name) !== "Reading")
        return undefined;

    const pairs = argPairs(detail);
    const value = (key: string): string | undefined => pairs?.find(([one]) => one === key)?.[1];

    const range = /^\[(\d+),\s*(-?\d+)\]$/.exec(value("view_range") ?? "");

    if (range) {

        const [from, to] = [Number(range[1]), Number(range[2])];

        return to < 0 ? `from line ${from}` : `lines ${from}-${to}`;
    }

    const offset = Number(value("offset") ?? NaN);
    const limit = Number(value("limit") ?? NaN);

    if (Number.isInteger(limit) && limit > 0) {

        const from = Number.isInteger(offset) && offset > 0 ? offset : 1;

        return `lines ${from}-${from + limit - 1}`;
    }

    return Number.isInteger(offset) && offset > 0 ? `from line ${offset}` : undefined;
}

/** What an opened call is drawn from. */
export interface ToolBodyProps {

    /** The call's title. Its verb picks the shape. */
    name: string;

    /** What the call was given, as the engine wrote it. */
    detail?: string;

    /** What the runtime asked to run, on a call the engine allowed by itself, when it differs from `detail`. */
    asked?: string;

    /** The call has not ended. */
    running?: boolean;

    /** What a running command has printed so far. */
    live?: string;

    /**
     * How many lines were cut from the front of `live`, so the lines shown
     * carry their real numbers. Absent when not known.
     */
    liveCut?: number;

    /**
     * The call is still running and its runtime sends no output until it
     * ends. A running command says so in a small note.
     */
    noLiveOutput?: boolean;

    /** What a finished call returned. */
    output?: string;

    /**
     * Each argument the call was given, as the chat keeps it: whole when
     * short, else its first and last lines. Absent on a chat saved before
     * arguments were kept like this - `detail` is drawn then.
     */
    args?: readonly ToolArg[];

    /** What a finished call returned, kept the same way. Absent on such an older chat - `output` is drawn then. */
    returned?: ToolText;

    /** Opens one whole text of the call in the editor. Absent: the whole text was not kept, so there is no Open button. */
    onOpen?(ask: ToolTextAsk): void;

    /** Shows a running command's output in the drawer, where it has room. */
    onWatch?(): void;
}

export type { ToolTextAsk };

/** The note on a running command whose runtime sends no output until the command ends. */
export const NO_LIVE_OUTPUT_NOTE = "Live output is not supported by this runtime.";

/** The engine ends a value it cut short with "..." (see `clip`). */
const cut = (text: string): boolean => text.endsWith("...");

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
function KeptBody({ name, args = [], returned, output, running, live, liveCut, noLiveOutput, onOpen, onWatch }: ToolBodyProps) {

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
                    ? <LiveText text={live} cut={liveCut} prefix={shell} noLiveOutput={noLiveOutput} onWatch={onWatch} />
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
const EMPTY: ToolText = { head: "", lines: 0 };

/** A kept text as one text for a diff: a long one's first lines, a line saying how many are left out, its last lines. */
function keptForm(text: ToolText): string {

    return text.tail === undefined
        ? text.head
        : `${text.head}\n... ${text.lines - keptLines(text)} lines not shown here ...\n${text.tail}`;
}

/** The number of the first line of `tail`: the last lines of a text that has `lines` lines. */
function tailStart(lines: number, tail: string): number {

    return lines - tail.split("\n").length + 1;
}

/**
 * One kept text. A short one whole. A long one as its first lines, how
 * many lines are left out, its last lines, and a button that opens all of
 * it in the editor, each line numbered by where it sits in the whole
 * text. `prefix`: a line put above it - a command's `$ npm test` over what
 * it printed. In the same box when the text is short; in a box of its own
 * when it is long, so the first lines keep their own numbers.
 */
function KeptText({ text, prefix, open, label }: { text: ToolText; prefix?: string; open?(): void; label: string }) {

    if (text.tail === undefined) {

        const whole = prefix === undefined ? text.head : text.head ? `${prefix}\n${text.head}` : prefix;

        return whole ? <CodeBlock code={whole} language="text" /> : null;
    }

    const shown = keptLines(text);

    return (
        <div className="chat-tool-kept">
            {prefix !== undefined && <CodeBlock code={prefix} language="text" />}
            <CodeBlock code={text.head} language="text" />
            <div className="chat-tool-kept__gap">{text.lines - shown} lines not shown here</div>
            <CodeBlock code={text.tail} language="text" firstLine={tailStart(text.lines, text.tail)} />
            <div className="chat-tool-kept__foot">
                <span>{open ? `${shown} of ${text.lines} lines` : `${shown} of ${text.lines} lines - only these were kept`}</span>
                {open && <OpenButton onClick={open}>{label}</OpenButton>}
            </div>
        </div>
    );
}

/**
 * What a running command has printed so far. Short, it shows whole.
 * Longer, or cut at the front, only its last lines show here - the drawer
 * has room for the rest. The runtime sends only the newest part of a long
 * output, so no line count is given: it would not be the real one. `cut`:
 * how many lines were cut from the front of `text`, so the last lines show
 * their real numbers; not known, they count from 1.
 */
function LiveText({ text, cut, prefix, noLiveOutput, onWatch }: { text?: string; cut?: number; prefix?: string; noLiveOutput?: boolean; onWatch?(): void }) {

    const lines = linesOf(text ?? "");
    const long = lines.length > WHOLE_LINES || (cut ?? 0) > 0;
    const top = [prefix, long ? undefined : lines.join("\n")].filter(Boolean).join("\n");
    const last = lines.slice(-EDGE_LINES);

    return (
        <div className="chat-tool-kept" aria-live="polite">
            {top && <CodeBlock code={top} language="text" />}
            {long && (
                <>
                    <div className="chat-tool-kept__gap">Earlier lines are not shown here</div>
                    <CodeBlock
                        code={last.join("\n")}
                        language="text"
                        firstLine={cut === undefined ? undefined : cut + lines.length - last.length + 1} />
                </>
            )}
            {noLiveOutput && !lines.length && <div className="chat-tool-note">{NO_LIVE_OUTPUT_NOTE}</div>}
            {onWatch && !noLiveOutput && (
                <div className="chat-tool-kept__foot">
                    <span>{long ? `The last ${EDGE_LINES} lines` : ""}</span>
                    <OpenButton onClick={onWatch}>Watch in drawer</OpenButton>
                </div>
            )}
        </div>
    );
}

/** Arguments, one per line: the name, then the value - a long value as a kept text. Nothing when none is left after `skip`. */
function KeptArgs({ args, skip, open }: {
    args: readonly ToolArg[];
    skip: ReadonlyArray<string | undefined>;
    open(arg: ToolArg): (() => void) | undefined;
}) {

    const shown = args.filter(one => !skip.includes(one.name));

    if (!shown.length)
        return null;

    return (
        <dl className="chat-tool-args">
            {shown.map((one, index) => (
                <React.Fragment key={`${one.name}-${index}`}>
                    <dt>{one.name}</dt>
                    <dd>
                        {one.text.tail === undefined
                            ? one.text.head
                            : <KeptText text={one.text} open={open(one)} label="Open full input" />}
                    </dd>
                </React.Fragment>
            ))}
        </dl>
    );
}

/** A command shown in the drawer's Run tab - see {@link WatchedCommand}. */
export interface WatchedCommandProps {

    /** The call as its row names it: "Run npm test". */
    subject: string;

    running: boolean;

    failed?: boolean;

    /**
     * What it printed while it ran: the newest part the runtime sends.
     * Kept after it ends, so the drawer does not shrink to the six lines
     * the chat keeps.
     */
    printed?: string;

    /** How many lines were cut from the front of `printed`, so its lines show their real numbers. Absent when not known. */
    printedCut?: number;

    /** What it returned, as the chat keeps it. */
    returned?: ToolText;

    /** The runtime sends nothing while a command runs. */
    noLiveOutput?: boolean;

    /** Opens what it returned, whole, in the editor. */
    onOpen?(): void;

    /** Stops it - the same as Stop on its row. */
    onStop?(): void;
}

/**
 * One command in the drawer, where it has room: what it prints as it
 * prints it, kept scrolled to the end unless you scroll up. Once it ends,
 * the button that opens all of what it returned.
 */
export function WatchedCommand({ subject, running, failed, printed, printedCut, returned, noLiveOutput, onOpen, onStop }: WatchedCommandProps) {

    const box = useRef<HTMLDivElement>(null);

    // Stays at the end while new lines come, unless you scrolled up.
    const atEnd = useRef(true);

    useEffect(() => {

        const element = box.current;

        if (element && atEnd.current)
            element.scrollTop = element.scrollHeight;

    }, [printed]);

    const text = printed ?? (returned && returned.tail === undefined ? returned.head : undefined);

    return (
        <div className="chat-run">
            <div className="chat-run__head">
                <span className="chat-run__title">{subject}</span>
                <span className="chat-run__state">{running ? "Running" : failed ? "Failed" : "Finished"}</span>
                {running && onStop && <Button type="button" size="sm" variant="danger" fill="outline" onClick={onStop}>Stop</Button>}
                {!running && onOpen && returned?.tail !== undefined && <OpenButton onClick={onOpen}>Open full output</OpenButton>}
            </div>
            <div
                className="chat-run__out"
                ref={box}
                onScroll={event => {

                    const element = event.currentTarget;

                    atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
                }}>
                {text
                    ? <CodeBlock code={text} language="text" firstLine={printed !== undefined && printedCut ? printedCut + 1 : undefined} />
                    : !running && returned?.tail !== undefined
                        ? <KeptText text={returned} open={onOpen} label="Open full output" />
                        : <div className="chat-tool-note">{running ? noLiveOutput ? NO_LIVE_OUTPUT_NOTE : "Nothing printed yet." : "It printed nothing."}</div>}
                {printed && !running && returned?.tail !== undefined && (
                    <div className="chat-tool-note">What it printed while it ran - a long output shows only its newest part. Open full output has all {returned.lines} lines.</div>
                )}
            </div>
        </div>
    );
}

/** The small button that opens a whole text. */
function OpenButton({ onClick, children }: { onClick(): void; children: React.ReactNode }) {

    return <Button type="button" size="sm" variant="secondary" fill="outline" onClick={onClick}>{children}</Button>;
}

/** A heading inside the body, in the library's own look. */
function Label({ children }: { children: React.ReactNode }) {

    return <p className="ee-tool-panel__section-label">{children}</p>;
}

/** Arguments, one per line: the name, then the value. Nothing when none is left after `skip`. */
function Args({ pairs, skip }: { pairs: Array<[string, string]> | undefined; skip: readonly string[] }) {

    const shown = pairs?.filter(([key]) => !skip.includes(key)) ?? [];

    if (!shown.length)
        return null;

    return (
        <dl className="chat-tool-args">
            {shown.map(([key, text], index) => (
                <React.Fragment key={`${key}-${index}`}>
                    <dt>{key}</dt>
                    <dd>{text}</dd>
                </React.Fragment>
            ))}
        </dl>
    );
}
