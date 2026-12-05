import { useEffect, useRef } from "react";
import type { ToolText } from "../../../core/models/run";
import { Button, CodeBlock } from "../../ui";
import { KeptText } from "./KeptText";
import { NO_LIVE_OUTPUT_NOTE } from "./shared";

/** A command shown in the drawer's Run tab - see {@link WatchedCommand}. */
export interface WatchedCommandProps {

    /** The call as its row names it: "Run npm test". */
    subject: string;

    running: boolean;

    failed?: boolean;

    /**
     * What it printed while it ran: the newest part the runtime sends.
     * Once it ends, shown only when it returned nothing.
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
 * what it returned, as its row in the chat shows it: a short one whole, a
 * long one as its first and last lines and Open full output. Not what it
 * printed while it ran: that is only the newest part of a long output, so
 * it would not match the whole text in the editor.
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

    // What it returned, once it has ended and returned something.
    const ended = !running && returned ? returned : undefined;

    const text = ended ? (ended.tail === undefined ? ended.head : undefined) : printed;

    return (
        <div className="chat-run">
            <div className="chat-run__head">
                <span className="chat-run__title">{subject}</span>
                <span className="chat-run__state">{running ? "Running" : failed ? "Failed" : "Finished"}</span>
                {running && onStop && <Button type="button" size="sm" variant="danger" fill="outline" onClick={onStop}>Stop</Button>}
            </div>
            <div
                className="chat-run__out"
                ref={box}
                onScroll={event => {

                    const element = event.currentTarget;

                    atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
                }}>
                {ended && ended.tail !== undefined
                    ? <KeptText text={ended} open={onOpen} label="Open full output" />
                    : text
                        ? <CodeBlock code={text} language="text" firstLine={!ended && printedCut ? printedCut + 1 : undefined} />
                        : <div className="chat-tool-note">{running ? noLiveOutput ? NO_LIVE_OUTPUT_NOTE : "Nothing printed yet." : "It printed nothing."}</div>}
            </div>
        </div>
    );
}
