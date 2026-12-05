import type { ToolArg, ToolText } from "../../../core/models/run";
import type { ToolTextAsk } from "../../../server/protocol";

/*
 * Helpers that more than one part of toolKinds.tsx uses.
 */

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
}

/** The note on a running command whose runtime sends no output until the command ends. */
export const NO_LIVE_OUTPUT_NOTE = "Live output is not supported by this runtime.";

/** The engine ends a value it cut short with "..." (see `clip`). */
export const cut = (text: string): boolean => text.endsWith("...");
