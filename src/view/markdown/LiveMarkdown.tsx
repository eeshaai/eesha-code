import { useEffect, useRef, useState } from "react";
import type { Components } from "react-markdown";
import Markdown from "../Markdown";
import { CodeFence, fenceMeta } from "./CodeFence";
import { closeOpenFence } from "./liveText";

/** How often a streaming answer redraws, at most. */
const REDRAW_MS = 100;

/**
 * Every fence shows as code while the answer streams, Mermaid included:
 * half a diagram fails to draw. The diagram shows once the turn ends.
 */
const LIVE_COMPONENTS: Components = {
    pre: ({ children, node }) => <CodeFence meta={fenceMeta(node)}>{children}</CodeFence>
};

/**
 * Hands back `text`, but changes at most once every `ms`. The latest
 * text always shows within `ms` of arriving.
 */
function useThrottledText(text: string, ms: number): string {

    const [shown, setShown] = useState(text);
    const lastAt = useRef(0);

    useEffect(() => {

        const wait = lastAt.current + ms - Date.now();

        if (wait <= 0) {
            lastAt.current = Date.now();
            setShown(text);
            return;
        }

        const timer = setTimeout(() => {
            lastAt.current = Date.now();
            setShown(text);
        }, wait);

        return () => clearTimeout(timer);
    }, [text, ms]);

    return shown;
}

/** An AI answer as markdown while it is still being written. */
export function LiveMarkdown({ children }: { children: string }) {

    const shown = useThrottledText(children, REDRAW_MS);

    return <Markdown components={LIVE_COMPONENTS}>{closeOpenFence(shown)}</Markdown>;
}
