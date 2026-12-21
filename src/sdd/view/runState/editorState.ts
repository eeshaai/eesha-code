import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NOTHING_CLOSED, TYPE_SCALES } from "../runViewHelpers";
import type { useShownPhase } from "./shownPhase";
import type { useRunState } from "../runState";

/** The narrowest file area that starts with its outline open, in pixels: the outline takes 224 of them. */
const OUTLINE_ROOM = 760;

/** The outline as opened or closed by hand. Kept outside the view: each file of a spec is a view of its own. */
let outlinePicked: boolean | undefined;

/** The editors and the notes: whole-document editing, the block editor, the outline rail and the note composer. */
export function useEditorState(p: Pick<ReturnType<typeof useShownPhase>, "artifact"> & { props: Parameters<typeof useRunState>[0] }) {

    const { artifact, props } = p;

    /**
     * The whole document as text, being edited - the Doc tab's other
     * mode. A toggle in the document's bar, not a tab of its own.
     */
    const [editing, setEditing] = useState(false);

    /**
     * Whether the Doc tab is showing what the last run changed instead
     * of the document. The third mode, beside reading and editing.
     *
     * Its own state rather than a third value of `editing`, because the
     * two answer different questions - one is "am I writing", which
     * guards unsaved work, and this is "am I comparing", which guards
     * nothing.
     */
    const [diffing, setDiffing] = useState(false);

    /**
     * Whether the editor is asking before it closes. Escape with an
     * unsaved draft asks rather than saving or discarding. Only set
     * when the draft is dirty.
     */
    const [closing, setClosing] = useState(false);

    /**
     * The whole-document editor's field. The window keyboard handler
     * below needs to tell it apart from the inline block editor and the
     * two note composers, which own their own Escape and Ctrl+Enter.
     */
    const editorRef = useRef<HTMLTextAreaElement>(null);

    /** The inline block editor's field, for the same reason - and because Tab indents in both. */
    const blockRef = useRef<HTMLTextAreaElement>(null);

    // Leaving a document closes the editor, but never the draft - see
    // `drafts`. The comparison closes too: it is about one document,
    // and the next one has its own.
    useEffect(() => {

        setEditing(false);
        setClosing(false);
        setDiffing(false);

    }, [artifact]);


    /**
     * How large the document is being read at, as an index into
     * {@link TYPE_SCALES}. Held for as long as the panel is open.
     */
    const [typeStep, setTypeStep] = useState(TYPE_SCALES.indexOf(1));

    const typeScale = TYPE_SCALES[typeStep];

    /**
     * The block the pointer is over. Tracked in state because
     * `.md-body` and `.md-gutter` are siblings, so no CSS selector can
     * reach from a hovered paragraph to its gutter mark.
     */
    const [hoverLine, setHoverLine] = useState<number | undefined>(undefined);

    /**
     * The pinned block, as a file line. A pin is clicked once and
     * stays; the arrow keys move it without the mouse.
     */
    const [pinned, setPinned] = useState<number | undefined>(undefined);

    /** The block open for editing in place, as the source lines it covers. */
    const [blockEdit, setBlockEdit] = useState<{ start: number; end: number; text: string } | undefined>(undefined);

    /**
     * The two side rails, each with its own switch, so both can be open
     * at once. The outline starts open because a spec is long, but not
     * in an area too narrow for it and the document. Opened or closed by
     * hand, it stays that way in every file until the page is loaded again.
     */
    const [outlineOpen, setOutlineNow] = useState(outlinePicked ?? true);

    const setOutlineOpen = (change: (open: boolean) => boolean) => {

        outlinePicked = change(outlineOpen);
        setOutlineNow(outlinePicked);
    };

    useLayoutEffect(() => {

        const width = document.querySelector(".sdd-view")?.clientWidth;

        if (outlinePicked === undefined && width !== undefined && width < OUTLINE_ROOM)
            setOutlineNow(false);

    }, []);

    /**
     * The outline items collapsed in each document, by file line, keyed
     * by the document (a stage's artifact, or a prompt's path). Kept for
     * as long as the panel is open; everything starts expanded.
     */
    const [outlineClosed, setOutlineClosed] = useState<ReadonlyMap<string, ReadonlySet<number>>>(new Map());

    const closedIn = (doc: string | undefined): ReadonlySet<number> =>
        (doc !== undefined && outlineClosed.get(doc)) || NOTHING_CLOSED;

    const toggleOutlineItem = (doc: string | undefined, line: number) => {

        if (doc === undefined)
            return;

        setOutlineClosed(current => {

            const lines = new Set(current.get(doc));

            if (lines.has(line))
                lines.delete(line);
            else
                lines.add(line);

            return new Map(current).set(doc, lines);
        });
    };

    // Open on load when a note was being rewritten before a reload: the
    // rewrite is kept (see `noteEdit`), and the field is in this rail.
    const [notesOpen, setNotesOpen] = useState(() => props.savedDocDrafts?.noteEdit !== undefined);

    /** A note being rewritten, and the text so far. */
    const [noteEdit, setNoteEdit] = useState<{ id: string; text: string } | undefined>(() => props.savedDocDrafts?.noteEdit);

    /** A note being written, against the line it is about. */
    const [composing, setComposing] = useState<{ line: number; text: string } | undefined>(undefined);

    /**
     * Note text typed but not saved, by document and line. Escape and
     * an outside click close the composer but keep the text; only
     * Cancel drops it, and Add clears it by saving.
     */
    const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>(() => props.savedDocDrafts?.notes ?? {});

    const draftKey = (line: number) => `${artifact ?? ""}:${line}`;

    /**
     * The line whose notes the panel should scroll to and flash. The
     * nonce makes a second click on the same mark count as a change.
     */
    const [notesAt, setNotesAt] = useState<{ line: number; nonce: number } | undefined>(undefined);

    const notesJumps = useRef(0);

    /** The notes panel's scrolling list, so a mark can bring its own notes into view. */
    const notesBodyRef = useRef<HTMLDivElement>(null);

    const noteFlashTimer = useRef<number | undefined>(undefined);

    /** Open the notes panel on one line's notes - what a margin mark does. */
    const showNotes = (line: number) => {

        setNotesOpen(true);
        notesJumps.current += 1;
        setNotesAt({ line, nonce: notesJumps.current });
    };

    /** Open the composer on a line, with whatever was last typed against it. */
    const openComposer = (line: number) => {

        setNotesOpen(true);
        setComposing({ line, text: noteDrafts[draftKey(line)] ?? "" });
    };

    /** Close the composer and keep the text - Escape and an outside click both land here. */
    const closeComposer = () => {

        if (composing)
            setNoteDrafts(current => ({ ...current, [draftKey(composing.line)]: composing.text }));

        setComposing(undefined);
    };

    /** Forget a line's draft - it has either been saved or thrown away. */
    const dropDraft = (line: number) => setNoteDrafts(current => {

        const next = { ...current };

        delete next[draftKey(line)];

        return next;
    });

    /** Close the composer and drop the text. */
    const cancelComposer = () => {

        if (composing)
            dropDraft(composing.line);

        setComposing(undefined);
    };

    return { editing, setEditing, diffing, setDiffing, closing, setClosing, editorRef, blockRef, typeStep, setTypeStep, typeScale, hoverLine, setHoverLine, pinned, setPinned, blockEdit, setBlockEdit, outlineOpen, setOutlineOpen, closedIn, toggleOutlineItem, notesOpen, setNotesOpen, noteEdit, setNoteEdit, composing, setComposing, noteDrafts, notesAt, setNotesAt, notesBodyRef, noteFlashTimer, showNotes, openComposer, closeComposer, dropDraft, cancelComposer };
}
