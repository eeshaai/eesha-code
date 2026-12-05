import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SpecStage } from "../../../shared/runMessages";
import { changedCount } from "../../../view/diff/blockDiff";
import { chainAt, outlineOf, sectionAt, withRows } from "../outline";
import { useScrolledLine } from "../scrolledLine";
import { anchorNotes, notesByLine } from "../../../view/templates/reviewNotes";
import { anchorId } from "../specRefs";
import { allTasks, SpecTask } from "../taskList";
import { OUTLINE_TASK_LEVELS, FLASH, FLASH_MS, NOTE_FLASH, keepHereInView, samePath } from "../runViewHelpers";
import type { useDocumentState } from "./documentState";
import type { useShownPhase } from "./shownPhase";
import type { useEditorState } from "./editorState";

/** Reading the document: the outline, notes placed against the text, the margin, and following references. */
export function useReadingState(p: Pick<ReturnType<typeof useShownPhase>, "artifact" | "shownTab" | "executionLens" | "notes" | "openFile" | "setSelectedName" | "specStages" | "content"> & Pick<ReturnType<typeof useEditorState>, "editing" | "typeScale" | "pinned" | "outlineOpen" | "setPinned" | "composing" | "closeComposer" | "notesAt" | "notesOpen" | "notesBodyRef" | "setNotesAt" | "noteFlashTimer"> & Pick<ReturnType<typeof useDocumentState>, "inlinePlan" | "body" | "offset" | "inlineRows" | "bodyRef" | "full" | "settled" | "margin" | "blockChanges" | "planArtifact" | "scrollTops" | "draft" | "flashTimer">) {

    const { inlinePlan, body, offset, inlineRows, bodyRef, artifact, editing, full, typeScale, shownTab, executionLens, pinned, outlineOpen, notes, settled, margin, blockChanges, openFile, setSelectedName, planArtifact, specStages, content, scrollTops, draft, setPinned, flashTimer, composing, closeComposer, notesAt, notesOpen, notesBodyRef, setNotesAt, noteFlashTimer } = p;

    /**
     * This document's headings, with the file's own line numbers - and,
     * on the plan, its tasks under them, so the outline is a map of the
     * work rather than one heading over all of it.
     *
     * Three levels of task, no deeper: a top-level row is often a whole
     * user story, and its sub-tasks are where the work is. Below `1.1.1`
     * the outline would be longer than the plan.
     */
    const outline = useMemo(() => {

        if (!inlinePlan)
            return outlineOf(body, offset);

        const rows: { line: number; text: string; level: number }[] = [];

        const collect = (tasks: readonly SpecTask[], level: number) => {

            for (const task of tasks) {

                rows.push({ line: task.line, text: task.id ? `${task.id}. ${task.text}` : task.text, level });

                if (level < OUTLINE_TASK_LEVELS)
                    collect(task.subtasks, level + 1);
            }
        };

        collect(inlineRows, 1);

        return withRows(outlineOf(body, offset), rows);

    }, [body, offset, inlinePlan, inlineRows]);

    /** The line at the top of the document pane, and whether the pinned block is still on screen. */
    const docScroll = useScrolledLine(
        bodyRef,
        [artifact, body, editing, full, typeScale, shownTab, executionLens],
        pinned);

    /**
     * Where the outline marks the reader as being: the pinned block
     * while it is on screen, else what is at the top of the pane. The
     * pin first, because a heading clicked near the end of a document
     * cannot scroll to the top - the pane runs out first - and the
     * outline should still light up what was clicked.
     */
    const docHere = pinned !== undefined && docScroll.keepInView ? pinned : docScroll.top;

    const docSection = sectionAt(outline, docHere ?? 0);

    /** The parent headings of what is at the top of the pane, for the bar over it. */
    const docChain = useMemo(() => chainAt(outline, docScroll.top ?? 0), [outline, docScroll.top]);

    /** The outline's scrolling list, so the lit entry can be kept in sight. */
    const outlineBodyRef = useRef<HTMLDivElement>(null);

    useEffect(() => keepHereInView(outlineBodyRef.current), [docSection?.line, outlineOpen]);

    /** Every note on the document on screen, placed against it as it stands now. */
    const anchored = useMemo(
        () => artifact
            ? anchorNotes(notes.filter(note => note.artifact === artifact), settled)
            : [],
        [notes, artifact, settled]);

    const notesHere = useMemo(() => notesByLine(anchored), [anchored]);

    /** Notes whose text is no longer in the document. Shown apart rather than dropped. */
    const orphans = anchored.filter(note => note.at === undefined && !note.resolved);

    const openNotes = anchored.filter(note => !note.resolved);

    /**
     * How much room is left beside the prose, and whether a note fits.
     * Below the limit nothing is drawn in the margin at all.
     */
    const marginLeft = margin.edge + 24;

    const marginRoom = margin.width - marginLeft;

    const notesInline = marginRoom >= 220;

    // `notesInline`, `marginRef` and `folded` belong to the inline
    // margin layout, which is not drawn.

    /** The margin column, so its cards can be pushed apart after they render. */
    const marginRef = useRef<HTMLDivElement>(null);

    /**
     * Cards that would overlap, pushed down. Done after the render
     * because a card's height is only known once it is drawn: each card
     * takes the lower of where it wants to be and where the one above
     * ended.
     */
    useLayoutEffect(() => {

        const column = marginRef.current;

        if (!column)
            return;

        let taken = 0;

        for (const slot of Array.from(column.children) as HTMLElement[]) {

            const wants = Number(slot.dataset.top ?? 0);
            const at = Math.max(wants, taken);

            slot.style.transform = at === wants ? "" : "translateY(" + (at - wants) + "px)";

            taken = at + slot.offsetHeight + 8;
        }
    });

    /**
     * How many blocks differ from the version put aside before this
     * phase last ran - what the "What changed" button says, and whether
     * it is offered at all.
     *
     * The document itself carries no mark. A bar in the margin
     * would say only "look here" and leave the reader to find what moved
     * inside the block; the button shows them.
     */
    const changedBlocks = changedCount(blockChanges);

    /**
     * A reference the reader followed - the document to show, and the
     * criteria to flash once it is on screen. Cleared when the flash
     * ends, so returning to that document later restores the reader's
     * own position rather than jumping again.
     *
     * With `task`, it lands on that task's row in the plan instead - a
     * task id pressed in a mark on the requirements page.
     */
    const [jump, setJump] = useState<{ artifact: string; target: string; refs: string[]; task?: string; nonce: number } | undefined>(undefined);

    const jumps = useRef(0);

    /**
     * Following a citation. One of this spec's own documents moves the
     * panel to it and flashes the criteria. Anything else has no chip
     * to switch to, so it opens as a file tab.
     */
    const followCitation = (path: string, stage: SpecStage | undefined, refs: string[]) => {

        if (!stage?.artifact)
            return openFile(path);

        jumps.current += 1;

        setSelectedName(stage.name);
        setJump({ artifact: stage.artifact, target: stage.name, refs, nonce: jumps.current });
    };

    /**
     * Following a task id in a mark on the requirements page: the panel
     * moves to the plan and flashes that task's row. A plan that is not
     * one of this spec's phases opens as a file tab instead.
     */
    const followTask = (id: string) => {

        if (!planArtifact)
            return;

        const stage = specStages.find(one => samePath(one.artifact, planArtifact));

        if (!stage?.artifact)
            return openFile(planArtifact);

        jumps.current += 1;

        setSelectedName(stage.name);
        setJump({ artifact: stage.artifact, target: stage.name, refs: [], task: id, nonce: jumps.current });
    };

    /**
     * Where the reader was in each document, remembered as they leave
     * it. Recorded in the effect's cleanup rather than on every scroll
     * event, so a programmatic scroll is never mistaken for the reader's.
     */
    useEffect(() => {

        const element = bodyRef.current;

        // Nothing until the document is on screen. Running while the
        // pane still says "Loading…" would record a clamped zero over
        // the position being restored.
        if (!element || !artifact || content === undefined)
            return;

        // A pending jump owns the scroll; restoring first would fight it.
        if (jump?.artifact !== artifact)
            element.scrollTop = scrollTops.current[artifact] ?? 0;

        return () => {

            scrollTops.current[artifact] = element.scrollTop;
        };

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [artifact, content]);

    /**
     * The file lines lit by a landing, read by `blockProps` so a render
     * during the flash draws the class again rather than wiping it -
     * pinning the landing is one such render.
     */
    const flashing = useRef<Set<number>>(new Set());

    /**
     * The landing: scroll to the first criterion the reference named,
     * pin it so the outline points at it, and flash every one of them.
     *
     * The class is put on the elements directly as well as through
     * `flashing`, so the highlight shows at once rather than after the
     * pin's render. Nothing else writes these class names.
     */
    useEffect(() => {

        if (!jump || jump.artifact !== artifact || content === undefined || editing)
            return;

        // The document is drawn from `settled`, which lags `draft` by a
        // deferred render. On the render that switches documents the
        // pane still holds the one the citation was clicked in, so the
        // landing is not there yet. Waiting for the next run - this
        // effect follows `settled` - rather than clearing the jump, which
        // would leave the reader at the old document's scroll offset with
        // nothing highlighted.
        if (settled !== draft)
            return;

        const gentle = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

        const frame = requestAnimationFrame(() => {

            // A task lands on its row, found by id in the plan as it is
            // drawn - the same rows the ▶ controls sit on. A citation
            // lands on the anchors it named.
            const row = jump.task === undefined
                ? undefined
                : allTasks(inlineRows).find(task => task.id === jump.task);

            const landings = (jump.task !== undefined
                ? [row ? bodyRef.current?.querySelector<HTMLElement>(`[data-line="${row.line}"]`) ?? null : null]
                : jump.refs.map(ref => document.getElementById(anchorId(jump.target, ref))))
                .filter((element): element is HTMLElement => element !== null);

            // Nothing to land on - clear the jump rather than leaving it
            // armed, or it would fire the moment the document changes.
            if (landings.length === 0) {

                setJump(undefined);

                return;
            }

            // A task row lands at the top of the pane, as the outline's
            // does: a group row holds every row under it and can be
            // taller than the pane, so centred, its title would sit
            // above the fold.
            landings[0].scrollIntoView({ block: jump.task !== undefined ? "start" : "center", behavior: gentle ? "auto" : "smooth" });

            const lines = landings
                .map(landing => Number(landing.closest<HTMLElement>("[data-line]")?.dataset.line))
                .filter(line => Number.isFinite(line));

            flashing.current = new Set(lines);

            for (const landing of landings)
                landing.classList.add(FLASH);

            // The outline's "you are here" follows the pin, so the
            // landing takes it - otherwise the rail would keep pointing at
            // whatever was pinned the last time this document was open.
            if (lines.length > 0)
                setPinned(lines[0]);

            window.clearTimeout(flashTimer.current);

            flashTimer.current = window.setTimeout(() => {

                flashing.current = new Set();

                for (const landing of landings)
                    landing.classList.remove(FLASH);

                setJump(undefined);

            }, FLASH_MS);
        });

        return () => cancelAnimationFrame(frame);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [jump, artifact, content, editing, settled, draft]);

    useEffect(() => () => window.clearTimeout(flashTimer.current), []);

    /**
     * A click outside the notes panel closes the composer and keeps the
     * text, like Escape. The controls that open the composer are
     * excluded, or pressing one would close it in the same gesture.
     */
    useEffect(() => {

        if (!composing)
            return;

        const outside = (event: MouseEvent) => {

            const target = event.target as HTMLElement | null;

            if (target?.closest(".sdd-rail--right, .md-gutter__note, .md-marks__mark"))
                return;

            closeComposer();
        };

        window.addEventListener("mousedown", outside, true);

        return () => window.removeEventListener("mousedown", outside, true);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [composing]);

    /**
     * A margin mark's landing: scroll the panel to that line's notes
     * and flash them. Scrolled by `scrollTop` rather than
     * `scrollIntoView`, which would also scroll every ancestor and move
     * the document beside it.
     */
    useEffect(() => {

        if (!notesAt || !notesOpen)
            return;

        const gentle = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

        const frame = requestAnimationFrame(() => {

            const body = notesBodyRef.current;

            const cards = body
                ? Array.from(body.querySelectorAll<HTMLElement>(`[data-note-line="${notesAt.line}"]`))
                : [];

            // Nothing there. Clear the request rather than leaving it
            // armed.
            if (!body || cards.length === 0) {

                setNotesAt(undefined);

                return;
            }

            body.scrollTo({
                top: Math.max(0, cards[0].offsetTop - body.clientHeight / 2 + cards[0].offsetHeight / 2),
                behavior: gentle ? "auto" : "smooth"
            });

            // The class the UI library's CommentBox lights itself with.
            for (const card of cards)
                card.firstElementChild?.classList.add(NOTE_FLASH);

            window.clearTimeout(noteFlashTimer.current);

            noteFlashTimer.current = window.setTimeout(() => {

                for (const card of cards)
                    card.firstElementChild?.classList.remove(NOTE_FLASH);

                setNotesAt(undefined);

            }, FLASH_MS);
        });

        return () => cancelAnimationFrame(frame);

    }, [notesAt, notesOpen]);

    useEffect(() => () => window.clearTimeout(noteFlashTimer.current), []);

    return { outline, docScroll, docHere, docSection, docChain, outlineBodyRef, anchored, notesHere, orphans, openNotes, marginLeft, marginRoom, notesInline, marginRef, changedBlocks, jump, setJump, jumps, followCitation, followTask, flashing };
}
