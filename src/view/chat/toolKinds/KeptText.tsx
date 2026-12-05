import { keptLines } from "../../../core/events/shortText";
import type { ToolText } from "../../../core/models/run";
import { CodeBlock } from "../../ui";
import { OpenButton } from "./OpenButton";

/** The number of the first line of `tail`: the last lines of a text that has `lines` lines. */
export function tailStart(lines: number, tail: string): number {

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
export function KeptText({ text, prefix, open, label }: { text: ToolText; prefix?: string; open?(): void; label: string }) {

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
