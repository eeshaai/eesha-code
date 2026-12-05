import { EDGE_LINES, linesOf, WHOLE_LINES } from "../../../core/events/shortText";
import { CodeBlock } from "../../ui";
import { NO_LIVE_OUTPUT_NOTE } from "./shared";

/**
 * What a running command has printed so far. Short, it shows whole.
 * Longer, or cut at the front, only its last lines show here - the drawer
 * has room for the rest. The runtime sends only the newest part of a long
 * output, so no line count is given: it would not be the real one. `cut`:
 * how many lines were cut from the front of `text`, so the last lines show
 * their real numbers; not known, they count from 1.
 */
export function LiveText({ text, cut, prefix, noLiveOutput }: { text?: string; cut?: number; prefix?: string; noLiveOutput?: boolean }) {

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
        </div>
    );
}
