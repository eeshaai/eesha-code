import { useMemo, useState } from "react";
import { namesOf, openBefore, tillHere } from "../../../shared/waveOrder";
import { Button, Textarea } from "../../../view/ui";
import { answerQuestion, openQuestions as questionsIn } from "../../documents/openQuestions";
import { blockedBy } from "../openQuestionGate";
import { stageOf } from "../sessionRuns";
import { allTasks, isTaskDone, SpecTask, toggleCheckbox, waveOf } from "../taskList";
import { CardFace, TillFace } from "../WaveGraph";
import { needsLabel } from "../waveLayout";
import { hasOpenAsk, fileName } from "../runViewHelpers";
import type { usePlanChats } from "./planChats";

/** Acting on the plan: questions waiting, the boundary, ticking boxes, answering questions, Run till here and the wave graph. */
export function usePlanActions(p: Pick<ReturnType<typeof usePlanChats>, "logsByTask" | "specStages" | "chats" | "paneStageOf" | "draftingStage" | "current" | "gate" | "position" | "planStage" | "inlineRows" | "units" | "artifact" | "draft" | "setDrafts" | "dirty" | "saveDocument" | "docStage" | "editing" | "waves" | "isWorking" | "queuedTasks" | "busy" | "startTasks" | "setLaunched" | "chatFor">) {

    const { logsByTask, specStages, chats, paneStageOf, draftingStage, current, gate, position, planStage, inlineRows, units, artifact, draft, setDrafts, dirty, saveDocument, docStage, editing, waves, isWorking, queuedTasks, busy, startTasks, setLaunched, chatFor } = p;

    /**
     * The phase with a question nobody has answered yet - read across
     * every phase's log, not only the one on screen. It marks the
     * phase's row in the sessions pane. It never moves the reader to
     * another phase.
     */
    const askingStage = useMemo(
        () => {

            for (const [name, log] of Object.entries(logsByTask)) {

                if (!specStages.some(stage => stage.name === name))
                    continue;

                if (hasOpenAsk(log.lines))
                    return name;
            }

            return undefined;
        },
        [logsByTask, specStages]);

    /**
     * The phases in the rail with a question or permission request
     * nobody has answered - the phase's own, or one from an
     * implementation chat, marked on the phase whose page holds that
     * chat (a hidden gate's chats are on the plan's page). The mark is
     * how a question in a phase you are not on gets seen, because the panel does not move you to it.
     *
     * A chat that has ended counts for nothing: its ask was left behind
     * unanswered, and nothing waits on it any more.
     */
    const waitingStages = useMemo(
        () => {

            const waiting = new Set<string>();

            for (const [owner, log] of Object.entries(logsByTask)) {

                if (!specStages.some(stage => stage.name === stageOf(owner)) || !hasOpenAsk(log.lines))
                    continue;

                const at = owner.indexOf("@");

                if (at >= 0) {

                    const chat = chats.find(entry => entry.task === owner.slice(at + 1));

                    if (!chat || chat.ended)
                        continue;
                }

                waiting.add(paneStageOf(owner));
            }

            return waiting;
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [logsByTask, specStages, chats]);

    // A question is answered in the phase chat, where it is asked. The
    // spec does not move the reader to it: the rail chip's waiting mark
    // says a question is there.

    /**
     * The phase on screen is the one drafting - so an empty log is a
     * log that has not started arriving, not a phase that never ran.
     *
     * The guard is not redundant: `draftingStage` is undefined when
     * nothing is running and `current` is undefined before a phase is
     * picked, and two undefineds match - an idle panel would otherwise
     * claim to be loading.
     */
    const logsLoading = draftingStage !== undefined && draftingStage === current?.name;

    // The phase the primary plugin would start: the parked gate's stage
    // when a run is waiting, otherwise the position - starting a phase
    // needs no run to be waiting, only the files.
    const boundary = gate?.stage ?? position?.name;

    // "starting design approves requirements.md" - the last document
    // that *exists* before the boundary. Existence matters: when design
    // was skipped (a gap in the phases), starting tasks approves
    // requirements.md, and naming the absent design.md would say the
    // press meant something it did not.
    const approves = useMemo(() => {

        if (!boundary)
            return undefined;

        const index = specStages.findIndex(stage => stage.name === boundary);

        return [...specStages.slice(0, index < 0 ? undefined : index)]
            .reverse()
            .find(stage => stage.artifact && stage.exists);
    }, [boundary, specStages]);

    const gateApproves = approves?.artifact ? fileName(approves.artifact) : undefined;

    /**
     * The plan is started by starting the execution phase, so what
     * blocks it is every drafting document - `tasks.md` included,
     * because the execution phase comes last and everything is before
     * it. See `openQuestionGate.ts`.
     */
    const blockedWork = blockedBy(specStages, planStage?.name, fileName);

    /**
     * The plan worked from its own page.
     *
     * When the document on screen is the plan the execution phase
     * reads, every checkbox row in it gets a live box and each unit of
     * work gets the same ▶ the implement lens gives it - so a plan is
     * started from where it is read, and nobody has to change phase to
     * press play.
     *
     * Rows are read from the text being rendered (`settled`), so a row
     * and its controls agree on the line even with an unsaved edit in
     * the document. What a ▶ starts, and what state it shows, comes
     * from the plan on disk (`units`), looked up by id: a row typed a
     * moment ago and not yet saved has a box but nothing to start.
     */
    // `planArtifact`, `inlinePlan` and `inlineRows` are declared above
    // the outline, which folds the plan's rows into itself.

    /** Every checkbox row of the rendered plan by its file line - groups included, since a group has a box too. */
    const inlineRowAt = useMemo(() => {

        const rows = new Map<number, { row: SpecTask; group: boolean }>();

        for (const task of allTasks(inlineRows))
            rows.set(task.line, { row: task, group: task.subtasks.length > 0 });

        return rows;

    }, [inlineRows]);

    const unitById = useMemo(() => new Map(units.map(unit => [unit.id, unit])), [units]);

    /**
     * A person's click on a box - the one write this product makes into
     * a plan by itself. Flipped in the draft so the box moves at once,
     * and written to disk unless the document already holds edits that
     * were not saved: then the tick joins them and Save writes both,
     * rather than a click on a checkbox quietly saving a half-finished
     * paragraph.
     */
    const toggleTask = (fileLine: number) => {

        if (artifact === undefined)
            return;

        const text = toggleCheckbox(draft, fileLine);

        if (text === draft)
            return;

        setDrafts(previous => ({ ...previous, [artifact]: text }));

        if (!dirty)
            saveDocument(artifact, text);
    };

    /** What is typed in each open question's answer box, by document and the question's place. */
    const [answers, setAnswers] = useState<Record<string, string>>({});

    /**
     * Writes an answer under an open question: an `**A:**`
     * line, saved at once like a ticked box. With unsaved edits it goes
     * into the draft instead, and is saved with them.
     */
    const answerOpen = (index: number) => {

        if (artifact === undefined)
            return;

        const key = `${artifact}#${index}`;
        const text = answerQuestion(draft, index, answers[key] ?? "");

        if (text === draft)
            return;

        setDrafts(previous => ({ ...previous, [artifact]: text }));
        setAnswers(previous => ({ ...previous, [key]: "" }));

        if (!dirty)
            saveDocument(artifact, text);
    };

    /**
     * The unanswered questions of the document on screen, each with a
     * box to answer it in. Only while the style blocks on them - the
     * panel sends `openQuestions` only then - and not while the whole
     * file is being edited, where the reader types the line by hand.
     */
    const questionBoxes = artifact !== undefined && !!docStage?.openQuestions?.length && !editing
        ? (
            <div className="sdd-questions" role="group" aria-label="Open questions">

                <div className="sdd-questions__head">
                    Open questions - answer each one to unblock the next phase
                </div>

                {questionsIn(draft).map((question, index) => question.answer !== undefined ? null : (
                    <div key={index} className="sdd-questions__item">

                        <div className="sdd-questions__text">
                            {question.id && <strong>{question.id} </strong>}
                            {question.text}
                        </div>

                        <div className="sdd-questions__answer">

                            <Textarea
                                rows={1}
                                aria-label={`Answer to ${question.id ?? `question ${index + 1}`}`}
                                placeholder="Type the answer"
                                value={answers[`${artifact}#${index}`] ?? ""}
                                onChange={event => {

                                    const value = event.target.value;

                                    setAnswers(previous => ({ ...previous, [`${artifact}#${index}`]: value }));
                                }}
                                onKeyDown={event => {

                                    if (event.key === "Enter" && !event.shiftKey) {

                                        event.preventDefault();
                                        answerOpen(index);
                                    }
                                }} />

                            <Button
                                size="sm"
                                variant="primary"
                                disabled={!(answers[`${artifact}#${index}`] ?? "").trim()}
                                title="Write this answer under the question in the document, as an A: line"
                                onClick={() => answerOpen(index)}>
                                Save answer
                            </Button>
                        </div>
                    </div>
                ))}
            </div>
        )
        : undefined;

    /**
     * A unit as the host is handed it: id, title, wave, and the plan's
     * own detail lines with the line they sit on - so the implement
     * prompt carries the whole task, not its title.
     */
    const handed = (unit: SpecTask) => ({
        id: unit.id,
        text: unit.text,
        wave: waveOf(unit.id, waves),
        line: unit.line,
        details: unit.details,
        ...(unit.run ? { run: unit.run } : {}),
        ...(unit.group !== undefined ? { group: unit.group } : {})
    });

    /**
     * What "Run till here" would hand over for a wave, or for one task
     * of it: the open work of the waves it waits for, then the wave (or
     * just the task). Tasks already in a chat or queued are left out -
     * they are being worked anyway. `manual` is the by-hand tasks on the
     * way: no chat can do those, so any one of them turns the button off.
     */
    const tillOf = (wave: number, only?: string) => {

        const order = units.map(unit => ({ id: unit.id, wave: waveOf(unit.id, waves), done: isTaskDone(unit), optional: unit.optional }));

        const path = tillHere(order, waves, wave, only);

        const free = (ids: string[]) => ids
            .map(id => unitById.get(id))
            .filter((unit): unit is SpecTask => unit !== undefined && !isWorking(unit.id) && !queuedTasks.includes(unit.id));

        const tasks = free(path.tasks);

        return {
            tasks,
            optional: free(path.optional).filter(unit => unit.run?.kind !== "manual"),
            manual: tasks.filter(unit => unit.run?.kind === "manual")
        };
    };

    /** A "Run till here" button's count, and why it is off when it is. */
    const tillFace = (wave: number, only?: string): TillFace => {

        const path = tillOf(wave, only);

        const why = busy
            ? "The panel is busy - wait for the work running now to finish"
            : blockedWork
            ?? (path.manual.length
                ? `Not yet - ${namesOf(path.manual.map(unit => unit.id))} ${path.manual.length === 1 ? "is a by-hand task" : "are by-hand tasks"} on the way. Do ${path.manual.length === 1 ? "it" : "them"}, tick the box, then this works`
                : path.tasks.length === 0
                ? "Nothing left to run - every task on the way is ticked or already in a chat"
                : undefined);

        return { count: path.tasks.length, why };
    };

    /** The "Run till here" press waiting on its question, and the optional tasks ticked in it. */
    const [tillAsk, setTillAsk] = useState<{ wave: number; only?: string } | undefined>(undefined);

    const [tillPicked, setTillPicked] = useState<string[]>([]);

    const askTill = (wave: number, only?: string) => {

        setTillPicked([]);
        setTillAsk({ wave, only });
    };

    /** The row's ▶: the same hand-over the implement lens's row makes. */
    const startUnit = (unit: SpecTask) => {

        startTasks([handed(unit)]);
        setLaunched(unit.id);
    };

    /**
     * Why these tasks may not start yet, or undefined when they may.
     *
     * The plan's order: a task starts only once every task of the
     * waves its wave waits for is ticked - or is in a chat or queued
     * ahead of it, which gets worked first. The host refuses the same press; this
     * only greys the button out so nobody has to press to find out.
     */
    const outOfOrder = (ids: string[]): string | undefined => {

        const order = units.map(unit => ({
            id: unit.id,
            wave: waveOf(unit.id, waves),
            done: isTaskDone(unit),
            optional: unit.optional
        }));

        const ahead = new Set(units.filter(unit => isWorking(unit.id) || queuedTasks.includes(unit.id)).map(unit => unit.id));

        const before = openBefore(order, ids, ahead, waves);

        return before.length
            ? `Not yet - the plan puts ${namesOf(before)} first, and ${before.length === 1 ? "it is" : "they are"} not ticked`
            : undefined;
    };


    /**
     * A Wave graph card's look and whether it may be pressed - the same
     * answer the Tasks tab's ▶ gets for the same task, said in words.
     */
    const graphFace = (unit: SpecTask): CardFace => {

        if (isTaskDone(unit))
            return {
                state: "done",
                // Ticked with no chat on record here: someone else's
                // work, pulled in with git, or a box ticked by hand.
                line: chatFor(unit.id) ? "done" : "done · no chat here",
                title: chatFor(unit.id)
                    ? "Done - the checkbox in tasks.md is ticked"
                    : "Done - the checkbox in tasks.md is ticked, but no chat in this panel worked it: ticked by hand, or by someone else and pulled in with git",
                canStart: false
            };

        if (isWorking(unit.id))
            return { state: "running", line: "running on this laptop", title: "An agent is working this task - it completes when the checkbox ticks", canStart: false };

        if (queuedTasks.includes(unit.id))
            return { state: "queued", line: "queued", title: "Queued - this starts when the work ahead of it is ticked", canStart: false };

        const early = outOfOrder([unit.id]);

        if (early !== undefined) {

            const order = units.map(one => ({ id: one.id, wave: waveOf(one.id, waves), done: isTaskDone(one), optional: one.optional }));

            const blockers = openBefore(order, [unit.id], new Set(), waves);

            const blocking = [...new Set(blockers.map(id => waveOf(id, waves)))]
                .filter((wave): wave is number => wave !== undefined)
                .sort((left, right) => left - right);

            return {
                state: "waiting",
                line: blocking.length
                    ? needsLabel(blocking).replace(/^after/, "waits for")
                    : "waits for earlier tasks",
                waits: blocking,
                title: early,
                canStart: false
            };
        }

        const held = busy ? "The panel is busy - wait for the work running now to finish" : blockedWork;

        return {
            state: "open",
            line: unit.run ? "Run step · can start now" : "can start now",
            title: held ?? (unit.run
                ? "Run this step - the engine runs it, not an agent"
                : "Start an agent chat for exactly this task - ticking its checkbox is its definition of done"),
            canStart: held === undefined
        };
    };

    return { askingStage, waitingStages, logsLoading, boundary, approves, gateApproves, blockedWork, inlineRowAt, unitById, toggleTask, answers, setAnswers, answerOpen, questionBoxes, handed, tillOf, tillFace, tillAsk, setTillAsk, tillPicked, setTillPicked, askTill, startUnit, outOfOrder, graphFace };
}
