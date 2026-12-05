import { useEffect, useRef } from "react";

import { EditorIconButton } from "../../view/ui";

/**
 * The previous and next arrows. Alt+F5 and Shift+Alt+F5 do the same while
 * the cursor is in this tab, or nowhere in particular (a click on the
 * diff's text leaves it nowhere).
 */
export function ChangeArrows({ count, onStep, previous = "Previous change (Shift+Alt+F5)", next = "Next change (Alt+F5)" }: {
    count: number;
    onStep(by: 1 | -1): void;
    previous?: string;
    next?: string;
}) {

    const mark = useRef<HTMLSpanElement>(null);
    const step = useRef(onStep);

    step.current = onStep;

    useEffect(() => {

        const onKey = (event: KeyboardEvent) => {

            if (event.key !== "F5" || !event.altKey || event.ctrlKey || event.metaKey)
                return;

            const view = mark.current?.closest(".ee-editor-view");
            const target = event.target instanceof Node ? event.target : null;

            if (!view || !(target === document.body || (target && view.contains(target))))
                return;

            event.preventDefault();
            step.current(event.shiftKey ? -1 : 1);
        };

        document.addEventListener("keydown", onKey);

        return () => document.removeEventListener("keydown", onKey);
    }, []);

    return (
        <>
            <span ref={mark} hidden />
            <EditorIconButton icon="arrow-up" label={previous} disabled={!count} onClick={() => onStep(-1)} />
            <EditorIconButton icon="arrow-down" label={next} disabled={!count} onClick={() => onStep(1)} />
        </>
    );
}
