import { useEffect, useState } from "react";

import MarkdownPreview from "../../view/MarkdownPreview";
import { readFile } from "./shared";

/**
 * A Markdown file, rendered. Read when it shows, and again on Reload -
 * the same way the File view reads it.
 */
export function PreviewBody({ path, specMode, reload }: { path: string; specMode: boolean; reload: number }) {

    const [text, setText] = useState<string | undefined>();
    const [problem, setProblem] = useState<string | undefined>();

    useEffect(() => {

        let live = true;

        readFile(path).then(
            read => { if (live) { setText(read); setProblem(undefined); } },
            (error: Error) => { if (live) setProblem(error.message); });

        return () => { live = false; };

    }, [path, reload]);

    if (problem)
        return <p className="eesha-md-preview-problem" role="alert">{problem}</p>;

    if (text === undefined)
        return <p className="eesha-md-preview-problem">Reading the file…</p>;

    return (
        <div className="eesha-md-preview-scroll">
            <MarkdownPreview text={text} specMode={specMode} />
        </div>
    );
}
