import { useContext, useEffect } from "react";
import { indent, link, wrap } from "../mdKeys";
import { fieldOf, applyToField } from "../runViewHelpers";
import { SpecPageContext } from "../specPage";
import type { useBlockEditing } from "./blockEditing";

/** The Doc tab's keyboard, in one place. */
export function useDocKeyboard(p: Pick<ReturnType<typeof useBlockEditing>, "editorRef" | "blockRef" | "promptEditorRef" | "shownTab" | "promptPath" | "promptClosing" | "setPromptClosing" | "savePrompt" | "promptDirty" | "setPromptEditing" | "artifact" | "closing" | "setClosing" | "saveNow" | "dirty" | "blockEdit" | "setEditing" | "pinned" | "setPinned" | "setFull" | "marks" | "openBlock" | "stepPin" | "fileLines" | "promptDraft">) {

    const { editorRef, blockRef, promptEditorRef, shownTab, promptPath, promptClosing, setPromptClosing, savePrompt, promptDirty, setPromptEditing, artifact, closing, setClosing, saveNow, dirty, blockEdit, setEditing, pinned, setPinned, setFull, marks, openBlock, stepPin, fileLines, promptDraft } = p;

    const { away } = useContext(SpecPageContext);

    /**
     * The Doc tab's keyboard, in one place.
     *
     * On the window rather than on the pane, so the reading keys work
     * without the reader having clicked into the document first -
     * which in a meeting they have not.
     *
     * In the CAPTURE phase, and that is not a detail. Other code on the
     * page may listen for keydown on this same window (the page's own
     * shortcuts, for one). It does not ask whether the default was
     * prevented, so `preventDefault` alone does not keep a key: Ctrl+B
     * typed into this editor could reach the page's shortcut and collapse
     * its side panel. A capture listener on the window runs before any
     * bubble listener on it, so `stopImmediatePropagation` on the
     * combinations we claim is what actually takes them. Everything we do
     * not claim passes through untouched, which is why Ctrl+Z and Ctrl+F
     * still work.
     *
     * Capture also puts this in front of each field's own React
     * `onKeyDown`, so anything claimed here has to be narrowed to the
     * exact field it is meant for - hence `editorRef` and `blockRef`.
     * The note composers are textareas too, and they keep their own
     * Escape and Ctrl+Enter.
     *
     * The reading keys below deliberately do NOT stop the event. An
     * expanded diagram listens for Escape on this same window, and
     * swallowing it here would leave the reader unable to close one.
     */
    useEffect(() => {

        // Hidden behind the file or a diff: the keys are not for this document.
        if (away)
            return;

        const onKey = (event: KeyboardEvent) => {

            const target = (event.target as HTMLElement | null) ?? document.activeElement;
            const tag = target?.tagName;

            /** Handled here, and kept from the browser and from the page's own shortcuts. */
            const take = () => {

                event.preventDefault();
                event.stopImmediatePropagation();
            };

            const mod = event.ctrlKey || event.metaKey;
            const key = event.key.toLowerCase();

            /**
             * One of the two document editors - not a note composer.
             *
             * A note is a sentence about a block. Indenting it, or
             * making a word in it bold, is not something anybody has
             * wanted, and Tab there is better spent moving to the
             * Add button.
             */
            const area = target === editorRef.current
                || target === blockRef.current
                || target === promptEditorRef.current
                ? target as HTMLTextAreaElement
                : undefined;

            /*
             * The prompt editor's own keys - the same three the document
             * editor has, and the same markdown keys, over a file with
             * no blocks and no notes.
             *
             * Written out rather than folded into the branch below,
             * because that one is about `artifact`: its Ctrl+S commits
             * an open block and its Escape asks about `dirty`, and
             * neither means anything here.
             */
            if (shownTab === "prompt" && promptPath !== undefined) {

                // The close question, from the keyboard - see the doc
                // branch below for why this comes first.
                if (promptClosing) {

                    if (event.key === "Escape") {

                        take();
                        setPromptClosing(false);

                    } else if (mod && !event.shiftKey && key === "s") {

                        take();
                        setPromptClosing(false);
                        savePrompt(true);
                    }

                    return;
                }

                if (mod && !event.shiftKey && key === "s") {

                    take();

                    if (promptDirty)
                        savePrompt(false);

                    return;
                }

                if (area === promptEditorRef.current && area) {

                    if (event.key === "Tab") {

                        take();
                        applyToField(area, indent(fieldOf(area), event.shiftKey));

                        return;
                    }

                    if (mod && !event.shiftKey) {

                        const mark = key === "b" ? "**"
                            : key === "i" ? "*"
                                : key === "e" ? "`"
                                    : undefined;

                        if (mark) {

                            take();
                            applyToField(area, wrap(fieldOf(area), mark));

                            return;
                        }

                        if (key === "k") {

                            take();
                            applyToField(area, link(fieldOf(area)));

                            return;
                        }
                    }

                    if (mod && event.key === "Enter") {

                        take();
                        savePrompt(true);

                        return;
                    }

                    if (event.key === "Escape") {

                        take();

                        if (promptDirty)
                            setPromptClosing(true);
                        else
                            setPromptEditing(false);

                        return;
                    }
                }
            }

            // Everything below is about a document on screen. Ctrl+S
            // while reading a log belongs to the browser.
            if (shownTab === "doc" && artifact !== undefined) {

                /*
                 * The question about closing, answered from the
                 * keyboard.
                 *
                 * First, because focus is on one of its buttons rather
                 * than in a field - so without this, Escape would fall
                 * through to the reading keys and drop the pin behind
                 * the dialog instead of withdrawing the question.
                 *
                 * Ctrl+S here means the Save button. The question is
                 * "save your changes?", and the key that saves is the
                 * obvious way to say yes.
                 */
                if (closing) {

                    if (event.key === "Escape") {

                        take();
                        setClosing(false);

                    } else if (mod && !event.shiftKey && key === "s") {

                        take();
                        setClosing(false);
                        saveNow(true);
                    }

                    return;
                }

                /*
                 * Write it, wherever the typing happened - reading,
                 * in a block, or in the editor.
                 *
                 * Taken even when there is nothing to save. The key
                 * means "this document is saved" and it now is; letting
                 * it through to the browser on the one press where the
                 * document happens to be clean would make the same
                 * keystroke do two different things.
                 */
                if (mod && !event.shiftKey && key === "s") {

                    take();

                    if (dirty || blockEdit)
                        saveNow(false);

                    return;
                }

                if (area) {

                    // Tab indents rather than leaving the field. In a
                    // document of nested lists, leaving is wrong every
                    // single time.
                    if (event.key === "Tab") {

                        take();
                        applyToField(area, indent(fieldOf(area), event.shiftKey));

                        return;
                    }

                    if (mod && !event.shiftKey) {

                        // The set every markdown editor has. `e` for
                        // code is GitHub's; the obvious alternative,
                        // the backtick key, is not on every layout.
                        const mark = key === "b" ? "**"
                            : key === "i" ? "*"
                                : key === "e" ? "`"
                                    : undefined;

                        if (mark) {

                            take();
                            applyToField(area, wrap(fieldOf(area), mark));

                            return;
                        }

                        if (key === "k") {

                            take();
                            applyToField(area, link(fieldOf(area)));

                            return;
                        }
                    }
                }

                // The whole-document editor's own two. Narrowed to it
                // by the ref: the block editor and the note composers
                // mean something else by both keys, and capture would
                // otherwise take them first.
                if (target === editorRef.current) {

                    // Done. The same as the Save button, and the same
                    // as Ctrl+Enter in the block editor.
                    if (mod && event.key === "Enter") {

                        take();
                        saveNow(true);

                        return;
                    }

                    /*
                     * Out of the editor.
                     *
                     * Asking first when the draft is dirty is the whole
                     * reason `closing` exists. Escape everywhere else on
                     * this surface is free - it drops a pin, it closes a
                     * block - and it cannot start meaning "lose an hour
                     * of typing" in one place.
                     */
                    if (event.key === "Escape") {

                        take();

                        if (dirty)
                            setClosing(true);
                        else
                            setEditing(false);

                        return;
                    }
                }
            }

            // Below here is the reading keyboard, and a field holding
            // focus means the reader is typing rather than reading -
            // every arrow press inside a block editor would otherwise
            // also move the pin behind it.
            if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT")
                return;

            if (event.key === "Escape") {

                // The pin first. Escape to drop it while reading full
                // screen should not also throw you out of full screen -
                // that is two undos for one keypress.
                if (pinned !== undefined)
                    setPinned(undefined);
                else
                    setFull(false);

                return;
            }

            /*
             * Enter opens the pinned block for editing.
             *
             * The pin is the keyboard cursor, and walking to a block you
             * want to fix and then reaching for the mouse to open it is
             * the flip this whole surface exists to avoid. Escape closes
             * the editor again, which the field handles itself - the
             * guard above means this never fires while it has focus.
             */
            if (event.key === "Enter" && pinned !== undefined) {

                const mark = marks.find(one => one.line === pinned);

                if (mark) {

                    event.preventDefault();
                    openBlock(mark.line, mark.end);
                }

                return;
            }

            // Arrows only. The vi pair walked the pin too, and a
            // document is a thing people type into - a stray j or k with
            // the focus anywhere but a field moved the reader instead of
            // writing a letter.
            if (event.key === "ArrowDown") {

                event.preventDefault();
                stepPin(1);

            } else if (event.key === "ArrowUp") {

                event.preventDefault();
                stepPin(-1);
            }
        };

        window.addEventListener("keydown", onKey, true);

        return () => window.removeEventListener("keydown", onKey, true);

        // `fileLines` because `openBlock` and `saveNow` both read it:
        // without it the handler could splice or write a document that
        // has since been edited. It is derived from the draft, so it
        // also covers every keystroke typed into the editor.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [marks, pinned, fileLines, shownTab, artifact, dirty, blockEdit, closing,
        promptPath, promptDraft, promptDirty, promptClosing, away]);

    return {  };
}
