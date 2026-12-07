import React, { useContext, useMemo, useRef } from "react";
import { Components } from "react-markdown";
import { Button, CommentBox } from "../../../view/ui";
import { CodeFence, fenceMeta } from "../../../view/Markdown";
import { Mermaid, mermaidSource } from "../../../view/Mermaid";
import { PhaseItem, PhaseState } from "../../../view/PhaseSteps";
import { anchorFor, reviseInstruction } from "../../../view/templates/reviewNotes";
import { highlightEars, OutlineList } from "../runViewHelpers";
import { SpecPageContext } from "../specPage";
import type { useDocParts } from "../docParts";

/** How the document is drawn: the markdown renderers, the outline and notes rails, and the card above the tabs. */
export function useDocRenderers(p: { ctx: Parameters<typeof useDocParts>[0] }) {

    const { ctx } = p;

    /** The page around the spec: what was typed in the box beside it. */
    const page = useContext(SpecPageContext);

    const {
        specStages, documents, requestDocument, saveDocument, gate, decide, isRunning, startPhase,
        startTasks, runCommand, runningCommands, stopCommand, runWorkflow, workflows, queuedTasks, markDone, openFile, stopPhase,
        docDiff, stopAfterCurrent, setStopAfterCurrent, nextSessionIn, position, executionLens,
        docStage, artifact, busy, draftingStage, current, promptPath, pointPane, followNext, notesToChat,
        shownTab, editing, setEditing, diffing, setDiffing, typeStep, setTypeStep, typeScale, pinned,
        blockEdit, outlineOpen, setOutlineOpen, closedIn, toggleOutlineItem, notesOpen, setNotesOpen,
        composing, setComposing, notesBodyRef, closeComposer, cancelComposer, full, setFull, draft,
        dirty, promptEditing, setPromptEditing, promptDirty, meta, knownByArtifact, inlinePlan,
        outline, docSection, outlineBodyRef, anchored, orphans, openNotes, changedBlocks, planStage,
        planLabel, launched, setLaunched, chats, chatFor, isWorking, waves, implementing, yourTurn,
        doneIds, runningWave, waveRowOf, openWork, nextUp, nextStep, showChat, waitingStages,
        boundary, gateApproves, blockedWork, toggleTask, handed, tillFace, askTill, outOfOrder,
        blockProps, savePrompt, discardPrompt, promptOutline, promptSection, promptOutlineBodyRef,
        goToPromptLine, discardDraft, goToLine, addNote, noteContents, citation, legacyCitation,
        planRow, citingTasks, followTask
    } = ctx;

    /**
     * After a requirement or a criterion: the tasks that cite it - "Tasks
     * 1.2, 3.1" - or "No task" in the warning colour. Only the document
     * the plan cites has any.
     *
     * Each task id is its own button, which opens the plan at that
     * task's row. Pressed through the ref, so a press always uses this
     * render's plan, not the one the memoized document was drawn with.
     */
    const taskMark = (node: { position?: { start: { line: number } } } | undefined): React.ReactNode => {

        const tasks = node?.position ? citingTasks.get(node.position.start.line) : undefined;

        if (!tasks)
            return null;

        if (!tasks.length)
            return <span className="sdd-task-mark sdd-task-mark--none">No task</span>;

        return (
            <span className="sdd-task-mark">
                {tasks.length === 1 ? "Task" : "Tasks"}{" "}
                {tasks.map((id, index) => (
                    <React.Fragment key={id}>
                        {index > 0 && ", "}
                        <button
                            type="button"
                            className="sdd-task-mark__id"
                            title={`Open task ${id} in the plan`}
                            onClick={() => renderers.current.followTask(id)}>
                            {id}
                        </button>
                    </React.Fragment>
                ))}
            </span>
        );
    };

    const renderers = useRef({ blockProps, citation, legacyCitation, planRow, taskMark, followTask });

    renderers.current = { blockProps, citation, legacyCitation, planRow, taskMark, followTask };

    /**
     * Everything the renderers above read through the ref, as one
     * string: the memoized document re-renders when this changes and
     * at no other time. A row's ▶ turning into "…", a pin moving -
     * each is in here; a log line streaming past is not.
     *
     * What changed since the last run is not in here. The
     * reading view draws no mark for it, so none of these renderers
     * reads it - the diff view does, and it is its own component.
     */
    const renderRevision = [
        specStages.map(stage => `${stage.name}:${stage.exists ? 1 : 0}`).join(","),
        Object.entries(documents).map(([path, text]) => `${path}:${text?.length ?? -1}`).join(","),
        Object.keys(knownByArtifact).join(","),
        pinned,
        inlinePlan,
        workflows.join(","),
        busy,
        blockedWork,
        blockEdit?.start,
        launched,
        queuedTasks.join(","),
        (runningCommands ?? []).join("\n"),
        [...doneIds].join(","),
        chats.map(chat => `${chat.sessionId}:${chat.ended ? 1 : 0}`).join(","),
        [...citingTasks].map(([line, tasks]) => `${line}:${tasks.join(",")}`).join(";")
    ].join("|");

    /**
     * The renderers for a task's detail lines in the implement lens -
     * only the citation ones. The lines are a snippet cut out of the
     * plan, so their line numbers are the snippet's, not the file's:
     * the block marks and row controls below would land on the wrong
     * lines, and the details have no headings or checkbox rows anyway.
     */
    const detailComponents = useMemo<Components>(() => ({
        a: ({ children, href }) => renderers.current.citation(href, children),
        em: ({ children }) => renderers.current.legacyCitation(children, <em>{children}</em>),
        strong: ({ children }) => renderers.current.legacyCitation(children, <strong>{children}</strong>)
    }), []);

    const markdownComponents = useMemo<Components>(() => ({
        p: ({ children, node }) => <p {...renderers.current.blockProps(node)}>{highlightEars(children)}</p>,
        td: ({ children }) => <td>{highlightEars(children)}</td>,

        /* A table is numbered once, at its own first line. A number per
           row would have to live inside the table's box and would break the
           column alignment the table is drawn for - and nobody says "line 61"
           about a table row anyway, they say "the url row". */
        table: ({ children, node }) => <table {...renderers.current.blockProps(node)}>{children}</table>,
        blockquote: ({ children, node }) => <blockquote {...renderers.current.blockProps(node)}>{children}</blockquote>,

        /* Headings and list items carry the anchors a reference lands on -
           `### Requirement 2` and each of its numbered criteria. An element
           with no anchor on its line renders as plain markdown. A
           requirement heading (H2 to H4) and a criterion also end with
           the tasks that cite them. */
        h1: ({ children, node }) => <h1 {...renderers.current.blockProps(node)}>{children}</h1>,
        h2: ({ children, node }) => <h2 {...renderers.current.blockProps(node)}>{children}{renderers.current.taskMark(node)}</h2>,
        h3: ({ children, node }) => <h3 {...renderers.current.blockProps(node)}>{children}{renderers.current.taskMark(node)}</h3>,
        h4: ({ children, node }) => <h4 {...renderers.current.blockProps(node)}>{children}{renderers.current.taskMark(node)}</h4>,
        h5: ({ children, node }) => <h5 {...renderers.current.blockProps(node)}>{children}</h5>,
        h6: ({ children, node }) => <h6 {...renderers.current.blockProps(node)}>{children}</h6>,
        /* A plan's checkbox row carries its own controls - a live box and
           the ▶ that starts it - ahead of the text. The disabled box GFM
           drew is hidden by the class, not removed: the row's text still
           reads exactly as written. */
        li: ({ children, node, className }) => {

            const controls = renderers.current.planRow(node);

            const props: { className?: string } = renderers.current.blockProps(node);

            // GFM's own class on a checkbox row (`task-list-item`) is
            // what hides the bullet - kept, whatever else is added.
            const classes = [className, props.className, controls ? "sdd-inline__row" : undefined].filter(Boolean).join(" ");

            return (
                <li {...props} className={classes || undefined}>
                    {controls}
                    {highlightEars(children)}
                    {renderers.current.taskMark(node)}
                </li>
            );
        },

        /* A citation is a link to a `.md` file whose text is a name and some
           numbers. Every other link stays a link. */
        a: ({ children, href }) => renderers.current.citation(href, children),

        /* And the plain-text emphasis spelling - read so a spec somebody
           else made works untouched. Anything else emphasised stays
           emphasis; EARS highlighting still comes from the enclosing
           block, so nothing here re-wraps it. */
        em: ({ children }) => renderers.current.legacyCitation(children, <em>{children}</em>),
        strong: ({ children }) => renderers.current.legacyCitation(children, <strong>{children}</strong>),

        /* A ```mermaid fence is a diagram; any other fence is the UI
           library's CodeBlock. Both sit in a box that carries the block's
           line number, like every other block. */
        pre: ({ children, node }) => {

            const diagram = mermaidSource(children);

            return diagram === undefined
                ? <div {...renderers.current.blockProps(node)}><CodeFence meta={fenceMeta(node)}>{children}</CodeFence></div>
                : <div {...renderers.current.blockProps(node)}><Mermaid code={diagram} /></div>;
        }
    }), []);


    /**
     * Whether a rail can be shown at all.
     *
     * Nothing to put a rail beside while the execution lens is on or
     * before the phase has written its document.
     */
    const railsAllowed = !executionLens && Boolean(docStage?.exists);

    /**
     * The outline, on the left.
     *
     * It is a map of the document and belongs beside its start, so it
     * takes the left edge and the notes take the right. Two panels
     * rather than one that moves: they are open independently, and
     * a panel that changed sides depending on what was in it would put
     * the outline somewhere new the moment the notes came out.
     */
    const outlineRail = outlineOpen && railsAllowed && (
            <aside
            className="sdd-rail sdd-rail--left"
            aria-label="Outline">

                {/* No head: no title, no tabs, no close button.

                    Outline and Notes each have a button in the bar
                    above, those buttons light up to say which is
                    showing, and pressing the lit one closes that rail.
                    A title would repeat what the lit button already says,
                    tabs would be the same switch twice, and a close
                    button would be a third way to do what the toggle does. */}

                <div className="sdd-rail__body" ref={outlineBodyRef}>

                    {outline.length === 0 && (
                        <div className="sdd-doc__empty">No headings in this document.</div>
                    )}

                    <OutlineList
                        items={outline}
                        here={docSection?.line}
                        closed={closedIn(artifact)}
                        onToggle={line => toggleOutlineItem(artifact, line)}
                        go={goToLine} />
                </div>
            </aside>
    );

    /**
     * The notes, on the right.
     *
     * A note belongs beside the text it is about, which is the right
     * margin - the same side the inline cards use, so a note is found
     * on the same edge whether the panel is wide enough to spell it out
     * or not.
     */
    const notesRail = notesOpen && railsAllowed && (
            <aside
            className="sdd-rail sdd-rail--right"
            aria-label="Review notes">

                <div className="sdd-rail__body" ref={notesBodyRef}>

                    {anchored.length === 0 && !composing && (
                        <div className="sdd-doc__empty">
                            No notes yet. The {"+"} beside any line leaves one.
                        </div>
                    )}

                    {[...anchored]
                        .sort((left, right) =>
                            Number(left.resolved) - Number(right.resolved)
                            || (left.at ?? Number.MAX_SAFE_INTEGER) - (right.at ?? Number.MAX_SAFE_INTEGER))
                        .map(note => (
                            <div
                                key={note.id}

                                // Where the margin mark scrolls to. The note's
                                // anchored position, not the line it was written
                                // against - the mark is drawn at the anchored one.
                                data-note-line={note.at}
                                className="sdd-note">

                                {noteContents(note)}
                            </div>
                        ))}

                    {/* The loop closing. Every open note, quoted against
                        the line it is about, put in the message box of
                        the phase's chat - which is the one thing a
                        markdown editor cannot do with a comment. The page
                        goes to that chat when another one is beside the
                        spec; nothing is sent until Send is pressed there,
                        so whoever clicks this still reads and can edit
                        the text.

                        Targets `docStage`, the document the notes are
                        actually anchored to (`openNotes` is already
                        scoped to it) - never some other phase, since
                        more than one can be current. */}
                    {docStage?.revisable && openNotes.length > 0 && (
                        <Button
                            variant="primary"
                            size="sm"
                            className="sdd-rail__send"
                            disabled={busy || !notesToChat}
                            title={"Put all " + openNotes.length + " open notes in the message box of this phase's chat as one message - you read it back there before it goes"}
                            onClick={() => notesToChat?.(docStage.name, reviseInstruction(openNotes, draft))}>
                            Send {openNotes.length} note{openNotes.length === 1 ? "" : "s"} to the chat
                        </Button>
                    )}

                    {orphans.length > 0 && (
                        <div className="sdd-rail__foot">
                            {orphans.length} note{orphans.length === 1 ? " is" : "s are"} orphaned -
                            the text they were written against is no longer in the document.
                        </div>
                    )}
                </div>

                {/*
                    The composer, under the list rather than in it.

                    It is not the first card in the rail's body, which would scroll: on a document with twenty notes you would press + and the field you meant to type into would be somewhere above the top of the panel. Pinned here it is
                    in the same place every time, and the list keeps its own
                    scroll behind it.
                */}
                {composing && (
                    <div className="sdd-rail__compose">

                        <div className="sdd-note sdd-note--new">

                            {/* The UI library's CommentBox, with the line it is
                                about quoted. Escape closes it and keeps the text
                                (see `noteDrafts`), and does not also drop the
                                pin; Cancel throws the text away. */}
                            <CommentBox
                                where={`Line ${composing.line}`}
                                quote={anchorFor(draft, composing.line) || undefined}
                                placeholder="What is wrong with this block?"
                                value={composing.text}
                                onChange={text => setComposing({ ...composing, text })}
                                onSubmit={() => addNote(composing.line, composing.text)}
                                onCancel={cancelComposer}
                                onEscape={closeComposer}
                                autoFocus />
                        </div>
                    </div>
                )}
            </aside>
    );

    /** What the rail draws for each phase - four renderings, on the run panel's discs. */
    const items: PhaseItem[] = specStages.filter(stage => !stage.hidden).map(stage => {

        const done = Boolean(stage.artifact && stage.exists);
        const active = stage.name === position?.name;
        const label = stage.label ?? stage.name;

        // Done, running (an agent is drafting this phase's document
        // right now - even a done one, mid-revise), active (the
        // position, idle or parked), pending.
        const state: PhaseState = stage.name === draftingStage
            ? "running"
            : done ? "done" : active ? "active" : "pending";

        return {
            id: stage.name,
            label,
            state,
            ...(waitingStages.has(stage.name) ? { waiting: true } : {}),
            title: stage.artifact ?? `${label} - execution phase`
        };
    });


    /**
     * What is wrong with the spec as a whole, above the tabs. Only a
     * definition that resolved no artifacts, so far - what the spec is
     * doing or asking sits beside the title instead.
     */
    const card = !specStages.some(stage => stage.artifact)
        ? (
            <div className="phase-card">
                <span className="phase-card__text sdd-plugin__why--blocked">
                    no artifacts resolved - the definition&apos;s stages declare no artifact:, or the spec&apos;s params could not resolve
                </span>
            </div>
        )
        : undefined;

    const currentLabel = current ? current.label ?? current.name : "";

    /** The file name - the last `parts` of its path - and the way to open the file once it is on disk. */
    const nameOf = (path: string, exists: boolean, parts = 1) => {

        const shown = path.split(/[\\/]/).slice(-parts).join("/");

        return (
            <span className="sdd-doc__name">
                {exists ? (
                    <button
                        className="sdd-doc__open"
                        title={`Open ${path}`}
                        onClick={() => openFile(path)}>
                        {shown}
                    </button>
                ) : shown}
            </span>
        );
    };

    return { page, specStages, requestDocument, saveDocument, gate, decide, isRunning, startPhase, startTasks, runCommand, runningCommands, stopCommand, runWorkflow, workflows, queuedTasks, markDone, openFile, stopPhase, docDiff, stopAfterCurrent, setStopAfterCurrent, nextSessionIn, position, executionLens, artifact, busy, draftingStage, promptPath, followNext, shownTab, editing, setEditing, diffing, setDiffing, typeStep, setTypeStep, typeScale, blockEdit, outlineOpen, setOutlineOpen, closedIn, toggleOutlineItem, notesOpen, setNotesOpen, full, setFull, draft, dirty, promptEditing, setPromptEditing, promptDirty, meta, openNotes, changedBlocks, planStage, planLabel, setLaunched, chatFor, isWorking, waves, implementing, yourTurn, runningWave, waveRowOf, openWork, nextUp, nextStep, showChat, boundary, gateApproves, blockedWork, toggleTask, handed, tillFace, askTill, outOfOrder, savePrompt, discardPrompt, promptOutline, promptSection, promptOutlineBodyRef, goToPromptLine, discardDraft, renderers, renderRevision, detailComponents, markdownComponents, railsAllowed, outlineRail, notesRail, items, card, currentLabel, nameOf };
}
