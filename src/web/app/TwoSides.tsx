import { useEffect, useState, type ReactNode } from "react";

import { SidePanel } from "../../view/ui";
import { useEditorSide } from "../editorSide";
import { CHAT_BESIDE, CHAT_MAX, CHAT_MIN, EDITOR_RIGHT_MIN, editorMost, editorWidth, pageWidth } from "../sideState";
import { AgentDrawer } from "./AgentDrawer";
import { useApp } from "./context";
import { EditorColumn } from "./EditorColumn";

/** The window's width, kept as the window is resized. */
function useWindowWidth(): number {

    const [width, setWidth] = useState(window.innerWidth);

    useEffect(() => {

        const read = () => setWidth(window.innerWidth);

        window.addEventListener("resize", read);

        return () => window.removeEventListener("resize", read);
    }, []);

    return width;
}

/**
 * A session (or a stage of a spec with no session yet) with its open
 * files beside it. The files are on the right and the session in the
 * center, or the other way round - see editorSide.ts. The side one can
 * be dragged; the center one takes the rest. No file open: the session
 * has the whole row.
 *
 * Both sides are one element each, with a key, wherever they stand, so
 * moving the files to the other side draws neither of them anew.
 *
 * The drawer opens under whichever is in the center.
 */
export function TwoSides({ editor, beside, className, children }: {

    /** The files show: a tab is open and not hidden. */
    editor: boolean;

    /** What `children` is, for the hover text of the maximize button. */
    beside: "chat" | "session";

    className?: string;
    children: ReactNode;
}) {

    const { widths, setWidths, besideHidden, listOpen, navWidth } = useApp();
    const side = useEditorSide();
    const windowWidth = pageWidth(useWindowWidth());

    const right = side === "right";
    const room = { windowWidth, list: listOpen ? navWidth : undefined };
    const maximized = editor && besideHidden;

    // In the center, or alone in the row: it takes the room that is left.
    const chatFills = !editor || right;
    const editorFills = !right || maximized;

    const chat = (
        <SidePanel
            key="chat"
            width={widths.chat}
            min={CHAT_MIN}
            max={CHAT_MAX}
            edge="left"
            label="Width of the chat"
            className={`eesha-chat${className ? ` ${className}` : ""}${chatFills ? " eesha-side--fill" : ""}`}
            hidden={maximized}
            onWidth={next => setWidths(current => ({ ...current, chat: next }))}>
            {children}
            {chatFills && !maximized ? <AgentDrawer /> : null}
        </SidePanel>
    );

    const files = editor
        ? (
            <SidePanel
                key="editor"
                width={editorWidth(widths.editor, room)}
                min={EDITOR_RIGHT_MIN}
                max={editorMost(room)}
                edge="left"
                label="Width of the editor area"
                className={`eesha-editor-side${editorFills ? " eesha-side--fill" : ""}`}
                onWidth={next => setWidths(current => ({ ...current, editor: next }))}>
                <EditorColumn beside={beside} drawer={editorFills} />
            </SidePanel>
        )
        : null;

    return (
        <div className="eesha-stage" data-editor-area={side} style={{ "--eesha-chat-least": `${CHAT_BESIDE}px` } as React.CSSProperties}>
            {right ? [chat, files] : [files, chat]}
        </div>
    );
}
