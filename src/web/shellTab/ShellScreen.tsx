import { useEffect, useRef } from "react";

import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";

import { API, type SessionShellView, type ToPage } from "../../server/protocol";
import { bridge } from "../bridge";
import { isMac, shortcutOf, worksInShell } from "../shortcuts";
import { shellLine } from "./shellLine";

type ShellMessage = Extract<ToPage, { type: "eesha.shell" }>;

/**
 * The terminal of one shell: draws what the shell printed so far, then
 * what comes, and sends the keys. xterm draws it. Its font and colours are
 * those of `.eesha-shell__screen`, and follow the page's theme.
 *
 * @param shell     As the server gave it. Read once: a new answer is a new terminal.
 * @param onReady   Gets what takes the shell's messages; nothing when the terminal goes.
 * @param onGap     Some output never came here: the shell must be read again.
 * @param onProblem The keys did not reach the server.
 */
export function ShellScreen({ shell, onReady, onGap, onProblem }: {
    shell: SessionShellView;
    onReady(take: ((message: ShellMessage) => void) | undefined): void;
    onGap(): void;
    onProblem(problem: string): void;
}) {

    const host = useRef<HTMLDivElement>(null);

    /** The newest handlers, for the one effect that makes the terminal. */
    const calls = useRef({ onGap, onProblem });

    calls.current = { onGap, onProblem };

    useEffect(() => {

        const box = host.current!;
        const style = getComputedStyle(box);

        const colors = () => ({
            background: style.backgroundColor,
            foreground: style.color,
            cursor: style.color,
            cursorAccent: style.backgroundColor,
            selectionBackground: "rgba(90, 140, 220, 0.4)"
        });

        const term = new Terminal({
            cols: shell.cols,
            rows: shell.rows,
            fontFamily: style.fontFamily,
            fontSize: parseFloat(style.fontSize),
            theme: colors(),
            // Programs pick colours for a dark window: on the light theme they are darkened until they can be read.
            minimumContrastRatio: 4.5,
            scrollback: 5000,
            cursorBlink: true,
            disableStdin: !!shell.ended
        });
        const fit = new FitAddon();

        term.loadAddon(fit);
        term.open(box);

        const line = shellLine({
            type: text => bridge.request(API.shellType, { view: bridge.view, id: shell.id, text }),
            size: (cols, rows) => bridge.request(API.shellSize, { view: bridge.view, id: shell.id, cols, rows }),
            problem: text => calls.current.onProblem(text)
        });

        term.attachCustomKeyEventHandler(event => {

            // The page's own keys for the drawer: the page has acted on them.
            if (worksInShell(shortcutOf(event, isMac())))
                return false;

            // Ctrl+V pastes, and Ctrl+C copies when text is selected. Else Ctrl+C is the shell's: it stops a program.
            if (!isMac() && event.ctrlKey && !event.altKey && (event.code === "KeyV" || (event.code === "KeyC" && term.hasSelection())))
                return false;

            return true;
        });

        // What was printed before is drawn again. A program may have asked
        // the terminal something in it, long answered: xterm would answer
        // again, and the shell would take that as typed text.
        let again = shell.text.length > 0 && shell.at > 0;

        term.onData(text => {

            if (!again)
                line.type(text);
        });

        term.onResize(({ cols, rows }) => line.size(cols, rows));

        /** The terminal fills its box. Not while the box is hidden: it has no size then. */
        const fill = (): void => {

            if (box.clientWidth > 0 && box.clientHeight > 0)
                fit.fit();
        };

        const sizes = new ResizeObserver(fill);

        term.write(shell.text, () => {

            again = false;

            // Only now: text drawn for one width must not be drawn in another.
            sizes.observe(box);
            fill();
        });

        const themes = new MutationObserver(() => { term.options.theme = colors(); });

        themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

        /** How many of the shell's characters are drawn. */
        let drawn = shell.at;

        onReady(message => {

            if (message.id !== shell.id)
                return;

            if (message.ended)
                term.options.disableStdin = true;

            if (!message.text || message.at + message.text.length <= drawn)
                return;

            if (message.at > drawn)
                return calls.current.onGap();

            term.write(message.text.slice(drawn - message.at));
            drawn = message.at + message.text.length;
        });

        if (!shell.ended)
            term.focus();

        return () => {

            onReady(undefined);
            sizes.disconnect();
            themes.disconnect();
            term.dispose();
        };
    }, []);

    return <div className="eesha-shell__screen" ref={host} />;
}
