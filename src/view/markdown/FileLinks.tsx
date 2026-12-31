import React, { useContext } from "react";
import type { Components } from "react-markdown";
import { filePath, isWebLink, linkedFile } from "./fileLink";

/**
 * Set only by the chat (see TurnRow.tsx): web links there open in a new
 * tab, and `open`, when the chat can open files, opens a file or folder
 * named in the text. Where it is not set (the spec page, the run panel), links
 * and inline code are drawn as they always were.
 */
export const OpenFileContext = React.createContext<{ open?: (path: string) => void } | undefined>(undefined);

/** A file or folder in the text, as a button that opens it: a file in an editor tab, a folder in Explorer or Finder. */
function FileButton({ path, open, children }: { path: string; open: (path: string) => void; children: React.ReactNode }) {

    return (
        <button type="button" className="md-file-link" title={`Open ${path}`} onClick={() => open(path)}>
            {children}
        </button>
    );
}

/**
 * A link. In a chat: a web page opens in a new browser tab, so the chat
 * stays on screen, and a link to a file or folder opens it. A plain click
 * on a web link used to load it in place of Eesha Code.
 */
export const LinkRenderer: NonNullable<Components["a"]> = ({ node: _node, href, children, ...rest }) => {

    const chat = useContext(OpenFileContext);
    const open = chat?.open;

    if (chat && isWebLink(href))
        return <a {...rest} href={href} target="_blank" rel="noreferrer">{children}</a>;

    if (open) {

        const path = linkedFile(href);

        if (path)
            return <FileButton path={path} open={open}>{children}</FileButton>;
    }

    return <a {...rest} href={href}>{children}</a>;
};

/**
 * Inline code. In a chat, one that is a file path - `src/web/App.tsx` -
 * opens the file, and `src/web/` the folder. A code block's own `code` element comes here too:
 * it has a language class or ends in a line break, and is left alone.
 */
export const CodeRenderer: NonNullable<Components["code"]> = ({ node: _node, className, children, ...rest }) => {

    const open = useContext(OpenFileContext)?.open;
    const text = typeof children === "string" ? children : undefined;
    const path = open && !className && text && !text.includes("\n") ? filePath(text) : undefined;

    const code = <code {...rest} className={className}>{children}</code>;

    return path && open ? <FileButton path={path} open={open}>{code}</FileButton> : code;
};
