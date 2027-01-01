import React, { useContext } from "react";
import { createPortal } from "react-dom";
import { Button, UiIcon } from "../../../view/ui";
import { OutlineList, Icon } from "../runViewHelpers";
import type { useDocRenderers } from "./renderers";
import type { useDocHeader } from "./header";
import { SpecPageContext } from "../specPage";

/** The controls of the document and the prompt: the editor, the reading tools and the prompt's outline. */
export function useDocTools(p: Pick<ReturnType<typeof useDocRenderers>, "artifact" | "editing" | "changedBlocks" | "diffing" | "setDiffing" | "dirty" | "setEditing" | "discardDraft" | "saveDocument" | "draft" | "notesOpen" | "openNotes" | "setNotesOpen" | "promptPath" | "promptDirty" | "promptEditing" | "setPromptEditing" | "discardPrompt" | "savePrompt" | "outlineOpen" | "promptOutlineBodyRef" | "promptOutline" | "promptSection" | "closedIn" | "toggleOutlineItem" | "goToPromptLine"> & Pick<ReturnType<typeof useDocHeader>, "outlineToggle" | "pathLine" | "metaChip">) {

    /** `plain`: a plain Markdown file, no review notes. `head`: the places in the file tab's top bar. */
    const { plain, head } = useContext(SpecPageContext);

    const { artifact, editing, changedBlocks, diffing, setDiffing, dirty, setEditing, discardDraft, saveDocument, draft, notesOpen, openNotes, setNotesOpen, outlineToggle, pathLine, metaChip, promptPath, promptDirty, promptEditing, setPromptEditing, discardPrompt, savePrompt, outlineOpen, promptOutlineBodyRef, promptOutline, promptSection, closedIn, toggleOutlineItem, goToPromptLine } = p;

    /**
     * The document's reading tools: what changed, and the review notes.
     * Before Edit, wherever that is.
     */
    const docTools = artifact === undefined ? undefined : (
        <>
            {/* What the last run of this phase changed. Hidden when
                there is nothing to compare against - a first draft has
                no earlier version - and when nothing moved, because a
                button that opens "no change" is a button that wasted
                the press. Away while the editor is open: the comparison
                is about the document on disk. */}
            {!editing && changedBlocks > 0 && (
                <Button
                    fill="ghost"
                    size="icon"
                    className={"sdd-doc__toggle" + (diffing ? " sdd-doc__toggle--on" : "")}
                    aria-label="What changed"
                    aria-pressed={diffing}
                    title={`What the last run of this phase changed - ${changedBlocks} block${changedBlocks === 1 ? "" : "s"}`}
                    onClick={() => setDiffing(open => !open)}>
                    <Icon name="diff" />
                </Button>
            )}

            {/* The review notes. Away while the editor is open - there
                is nothing to leave a note on. The file is read again by
                itself when it changes on disk, so there is no Reload. */}
            {!editing && !plain && (
                <>
                    <Button
                        fill="ghost"
                        size="icon"
                        className={"sdd-doc__toggle" + (notesOpen ? " sdd-doc__toggle--on" : "")}
                        aria-label={openNotes.length
                            ? "Review notes - " + openNotes.length + " open"
                            : "Review notes"}
                        title={openNotes.length
                            ? openNotes.length + " open review note" + (openNotes.length === 1 ? "" : "s")
                            : "Review notes - leave one on any block"}
                        onClick={() => setNotesOpen(open => !open)}>
                        <Icon name="notes" />
                        {openNotes.length > 0 && (

                            /* A badge on the icon's corner, not a number
                               beside it: beside it the number widened the
                               button and read as a word next to a picture.
                               Past nine it says "9+" - three digits in a
                               small circle is a smudge, and the exact
                               number is in the title and the label. */
                            <span className="sdd-doc__badge" aria-hidden="true">
                                {openNotes.length > 9 ? "9+" : openNotes.length}
                            </span>
                        )}
                    </Button>

                </>
            )}
        </>
    );

    /** Edit, then Cancel and Save: beside the File/Doc switch, or in the footer when the tab has no top bar. */
    const docEdit = artifact === undefined ? undefined : (
        <>
            {dirty && <span className="sdd-doc__dirty" title="Unsaved changes"><UiIcon name="dot" size="xs" /></span>}

            {/* Edit is the way in. It is not a toggle: once the editor
                is open, Cancel and Save are the two ways back out, and
                an Edit button beside them would be offering something
                already being done. */}
            {!editing && !dirty && (
                <Button
                    fill="ghost"
                    size="icon"
                    aria-label="Edit"
                    title="Edit the whole document as text - Ctrl+S saves, Ctrl+Enter saves and closes, Esc leaves"
                    onClick={() => setEditing(true)}>
                    <Icon name="edit" />
                </Button>
            )}

            {/* The pair, shown whenever there is something to keep or
                throw away - typed into the editor, or edited into a
                single block in place. Same two actions either way,
                because it is the same draft. */}
            {(editing || dirty) && (
                <>
                    <Button
                        fill="ghost"
                        size="icon"
                        aria-label={editing ? "Cancel" : "Discard changes"}
                        title={dirty
                            ? "Throw away every unsaved change to this document"
                            : "Close the editor"}
                        onClick={discardDraft}>
                        <Icon name="cancel" />
                    </Button>

                    <Button
                        variant="primary"
                        fill="solid"
                        size="icon"
                        disabled={!dirty}
                        aria-label="Save"
                        title={dirty ? "Write the document to disk - Ctrl+S" : "No unsaved changes"}
                        onClick={() => {

                            saveDocument(artifact, draft);

                            // Saving finishes the edit. The document is
                            // on disk, and the rendering is what a
                            // reviewer wants back.
                            setEditing(false);
                        }}>
                        <Icon name="save" />
                    </Button>
                </>
            )}
        </>
    );

    /** The document's buttons in the file tab's top bar. Nothing when the tab has none. */
    const docHead = head && artifact !== undefined
        ? (
            <>
                {head.outline ? createPortal(outlineToggle("document"), head.outline) : null}
                {head.edit ? createPortal(<>{metaChip}{docTools}{docEdit}</>, head.edit) : null}
            </>
        )
        : undefined;

    /** The footer's left part for the document, only when the tab has no top bar for its buttons. */
    const docInfo = head ? undefined : (
        <>
            {outlineToggle("document")}
            <div className="sdd-doc__footer-tools">{docTools}{docEdit}</div>
        </>
    );

    /**
     * The prompt's own controls: Edit, then Cancel and Save, as on the
     * document. No Notes: a note is written to be handed back to the
     * phase that produced the document, and nothing rewrites a prompt.
     */
    const promptTools = promptPath === undefined ? undefined : (
        <>
            {promptDirty && <span className="sdd-doc__dirty" title="Unsaved changes"><UiIcon name="dot" size="xs" /></span>}

            {!promptEditing && !promptDirty && (
                <Button
                    fill="ghost"
                    size="icon"
                    aria-label="Edit"
                    title="Edit the prompt as text - it belongs to the style, so this changes it for every spec that follows it"
                    onClick={() => setPromptEditing(true)}>
                    <Icon name="edit" />
                </Button>
            )}

            {(promptEditing || promptDirty) && (
                <>
                    <Button
                        fill="ghost"
                        size="icon"
                        aria-label={promptEditing ? "Cancel" : "Discard changes"}
                        title={promptDirty
                            ? "Throw away every unsaved change to this prompt"
                            : "Close the editor"}
                        onClick={discardPrompt}>
                        <Icon name="cancel" />
                    </Button>

                    <Button
                        variant="primary"
                        fill="solid"
                        size="icon"
                        disabled={!promptDirty}
                        aria-label="Save"
                        title={promptDirty ? "Write the prompt to disk - Ctrl+S" : "No unsaved changes"}
                        onClick={() => savePrompt(true)}>
                        <Icon name="save" />
                    </Button>
                </>
            )}

        </>
    );

    /** The left part of the footer for the prompt: the outline's switch, its controls, then the file name. */
    const promptInfo = promptPath === undefined ? undefined : (
        <>
            {outlineToggle("prompt")}
            <div className="sdd-doc__footer-tools">{promptTools}</div>
            {pathLine(promptPath)}
        </>
    );

    /**
     * The prompt's outline, on the left - the document's rail, for the
     * other file this panel can edit.
     *
     * Its own rather than `outlineRail`: that one is built from the
     * document's headings and scrolls by the document's block marks,
     * neither of which exists here.
     */
    const promptOutlineRail = outlineOpen && promptPath !== undefined && !promptEditing && (
        <aside
            className="sdd-rail sdd-rail--left"
            aria-label="Outline">

            <div className="sdd-rail__body" ref={promptOutlineBodyRef}>

                {promptOutline.length === 0 && (
                    <div className="sdd-doc__empty">No headings in this prompt.</div>
                )}

                <OutlineList
                    items={promptOutline}
                    here={promptSection?.line}
                    closed={closedIn(promptPath)}
                    onToggle={line => toggleOutlineItem(promptPath, line)}
                    go={goToPromptLine} />
            </div>
        </aside>
    );

    return { docHead, docInfo, promptInfo, promptOutlineRail };
}
