import React from "react";
import type { ToolArg } from "../../../core/models/run";
import { KeptText } from "./KeptText";

/** Arguments, one per line: the name, then the value - a long value as a kept text. Nothing when none is left after `skip`. */
export function KeptArgs({ args, skip, open }: {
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
