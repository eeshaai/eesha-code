import React, { useMemo } from "react";
import ReactMarkdown, { Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Mermaid, mermaidSource } from "./Mermaid";
import { CodeFence, fenceMeta } from "./markdown/CodeFence";
import { linkedFile, keepBackslashes } from "./markdown/fileLink";
import { CodeRenderer, LinkRenderer } from "./markdown/FileLinks";
import { StickyTable } from "./markdown/StickyTable";

export { CodeFence, fenceMeta } from "./markdown/CodeFence";

/**
 * The one markdown renderer every page surface uses, so a feature
 * (a diagram, GFM tables) lands once for all of them.
 *
 * Renders no wrapper of its own. The caller owns the box around the
 * document: the `.md-body` class, its pointer handlers, its ref.
 */
export interface MarkdownProps {

    children: string;

    /**
     * Element renderers layered over the defaults. Pass a stable object
     * (a module constant or a `useMemo` result): react-markdown treats
     * these as component types, so a new object on every render makes
     * React mount them from scratch and a drawn diagram is thrown away
     * on each pointer move.
     */
    components?: Components;

    /**
     * Whether a diagram offers its expand button. Off inside a dialog
     * that is already the expanded view, where a second overlay would
     * take two Escapes to leave.
     */
    expandableDiagrams?: boolean;

    /**
     * What the renderers read besides the text - a pinned line, a
     * task's state - folded into one value. The memo below compares
     * props, so a renderer that reads state through a ref draws that
     * state only when this changes. Leave it out when the renderers
     * read nothing but the text.
     */
    revision?: unknown;

    /**
     * Plugins that run over the rendered document before React draws
     * it - the diff view's word marks. Pass a stable array, for the
     * same reason `components` must be stable: a new one means a new
     * document, and the whole text is parsed again.
     */
    rehypePlugins?: React.ComponentProps<typeof ReactMarkdown>["rehypePlugins"];
}

/** A ```mermaid fence is a diagram; any other fence is a code block. */
function preRenderer(expandable: boolean): NonNullable<Components["pre"]> {

    return ({ children, node }) => {

        const diagram = mermaidSource(children);

        return diagram === undefined
            ? <CodeFence meta={fenceMeta(node)}>{children}</CodeFence>
            : <Mermaid code={diagram} expandable={expandable} />;
    };
}

const PRE_EXPANDABLE = preRenderer(true);
const PRE_FIXED = preRenderer(false);

const REMARK_PLUGINS = [remarkGfm, keepBackslashes];

/**
 * react-markdown empties an address it does not know, to stop
 * `javascript:` links. It took the drive in `D:/Work/a.md` and the line in
 * `a.md:42` for such an address, so those links did nothing. A link to a
 * file is kept as written; everything else is cleaned as before.
 */
function keepFileLinks(url: string, key: string): string {

    return key === "href" && linkedFile(url) ? url : defaultUrlTransform(url);
}

function Markdown({ children, components, expandableDiagrams = true, rehypePlugins }: MarkdownProps) {

    // `revision` is read by the memo's compare, never here.

    const pre = expandableDiagrams ? PRE_EXPANDABLE : PRE_FIXED;

    // Merged once per distinct input, so the identity react-markdown
    // sees changes only when a caller's own renderers do.
    // Links and inline code open files in a chat (see FileLinks.tsx);
    // a table's header row follows the chat's scroll (see
    // StickyTable.tsx); a caller's own renderers win.
    const merged = useMemo<Components>(() => ({ pre, a: LinkRenderer, code: CodeRenderer, table: StickyTable, ...components }), [pre, components]);

    return (
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} urlTransform={keepFileLinks} rehypePlugins={rehypePlugins} components={merged}>
            {children}
        </ReactMarkdown>
    );
}

/**
 * Memoized, because react-markdown parses its text on every render
 * and a spec document is long. Without this, every render of the
 * panel around it - a streamed log line, the status clock's tick, a
 * keystroke in a note box - parsed the whole document again. The
 * text is a string and the renderers are stable by contract (see
 * `components`), so a shallow compare is exact.
 */
export default React.memo(Markdown);
