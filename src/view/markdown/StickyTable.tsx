import React, { useEffect, useRef } from "react";
import type { ExtraProps } from "react-markdown";
import { headShift } from "./tableHead";

/**
 * A Markdown table whose header row stays at the top of the chat while
 * any of its rows are on screen, so a long table never leaves you
 * guessing what a column is for.
 *
 * CSS `position: sticky` cannot do this here. A wide table scrolls
 * sideways inside itself (see `.md-body table` in _markdown.scss), and
 * a box that scrolls sideways also holds a sticky header back from the
 * chat's own up-and-down scroll. So the header row is moved down by
 * hand as the chat scrolls.
 *
 * Only inside the chat. Anywhere else (a spec page, a preview) the
 * table draws as a plain table, and those pages keep their own bars
 * at the top.
 */
export function StickyTable({ node: _node, children, ...rest }: React.ComponentProps<"table"> & ExtraProps) {

    const tableRef = useRef<HTMLTableElement>(null);

    useEffect(() => {

        const table = tableRef.current;
        const head = table?.querySelector("thead");
        const chat = table?.closest<HTMLElement>(".chat-view");

        if (!table || !head || !chat)
            return;

        let frame = 0;

        const place = () => {

            frame = 0;

            // The find bar sits on top of the chat when it is open.
            const findBar = chat.querySelector<HTMLElement>(":scope > .chat-find");
            const viewTop = chat.getBoundingClientRect().top + chat.clientTop + (findBar?.offsetHeight ?? 0);
            const box = table.getBoundingClientRect();
            const shift = headShift(viewTop, box.top, box.height, head.offsetHeight);

            head.style.transform = shift ? `translateY(${shift}px)` : "";
            head.classList.toggle("md-table-head--moved", shift > 0);
        };

        // At most once a frame, however fast the scroll events come.
        const schedule = () => {
            if (!frame)
                frame = requestAnimationFrame(place);
        };

        chat.addEventListener("scroll", schedule, { passive: true });

        // A table still being written grows; the pane can be resized.
        const sizes = new ResizeObserver(schedule);
        sizes.observe(table);
        sizes.observe(chat);

        place();

        return () => {
            chat.removeEventListener("scroll", schedule);
            sizes.disconnect();
            cancelAnimationFrame(frame);
        };
    }, []);

    return <table ref={tableRef} {...rest}>{children}</table>;
}
