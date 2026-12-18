/**
 * Closes a code fence that a streaming answer has opened but not closed yet.
 *
 * Without this, everything after an open ``` shows as code until the
 * closing fence arrives. The finished answer never goes through here.
 */
export function closeOpenFence(text: string): string {

    // The fence that is open now: its mark (` or ~) and how many of them.
    let open: { mark: string; size: number } | undefined;

    for (const line of text.split("\n")) {

        const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);

        if (!fence)
            continue;

        const run = fence[1];

        if (!open) {

            // A ``` opener cannot have a ` in its info text; such a line is not a fence.
            if (run[0] === "`" && fence[2].includes("`"))
                continue;

            open = { mark: run[0], size: run.length };
        }
        // Closed by the same mark, at least as many, and nothing after it.
        else if (run[0] === open.mark && run.length >= open.size && fence[2].trim() === "")
            open = undefined;
    }

    return open ? text + (text.endsWith("\n") ? "" : "\n") + open.mark.repeat(open.size) : text;
}
