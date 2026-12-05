import React from "react";

/** Arguments, one per line: the name, then the value. Nothing when none is left after `skip`. */
export function Args({ pairs, skip }: { pairs: Array<[string, string]> | undefined; skip: readonly string[] }) {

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
