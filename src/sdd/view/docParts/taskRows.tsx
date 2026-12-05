import React, { useState } from "react";
import { Button, Checkbox, UiIcon } from "../../../view/ui";
import Markdown from "../../../view/Markdown";
import { isTaskDone, pendingUnder, reposOf, SpecTask, waveOf } from "../taskList";
import { NEXT_TITLE, WaveBadge, TaskText } from "../runViewHelpers";
import type { useDocRenderers } from "./renderers";

/** The task list as rows: opening a row, its run control, its box, group rows and unit rows. */
export function useTaskRows(p: Pick<ReturnType<typeof useDocRenderers>, "detailComponents" | "renderRevision" | "outOfOrder" | "stopCommand" | "runningCommands" | "runCommand" | "workflows" | "runWorkflow" | "blockEdit" | "toggleTask" | "isWorking" | "queuedTasks" | "busy" | "blockedWork" | "startTasks" | "handed" | "setLaunched" | "waveRowOf" | "waves" | "tillFace" | "askTill" | "chatFor" | "showChat">) {

    const { detailComponents, renderRevision, outOfOrder, stopCommand, runningCommands, runCommand, workflows, runWorkflow, blockEdit, toggleTask, isWorking, queuedTasks, busy, blockedWork, startTasks, handed, setLaunched, waveRowOf, waves, tillFace, askTill, chatFor, showChat } = p;

    /**
     * The rows opened to read the whole task - the detail lines under
     * the title - keyed by line. A row shows its title only; the plan's
     * `Files:`, citations and any paragraph are one click away rather
     * than always on screen, which would make the list a document.
     */
    const [openTasks, setOpenTasks] = useState<Set<number>>(new Set());

    const toggleOpen = (line: number) =>
        setOpenTasks(current => {

            const next = new Set(current);

            if (next.has(line))
                next.delete(line);
            else
                next.add(line);

            return next;
        });

    /** The chevron in front of a row that has something under it; an empty slot otherwise, so titles line up. */
    const detailsToggle = (task: SpecTask) => task.details.length
        ? (
            <Button
                fill="ghost"
                size="icon"
                className="sdd-task__open"
                title={openTasks.has(task.line) ? "Hide the task's details" : "Show the whole task - its files, citations and notes"}
                aria-expanded={openTasks.has(task.line)}
                onClick={() => toggleOpen(task.line)}>
                <UiIcon name={openTasks.has(task.line) ? "expand" : "chevron-right"} />
            </Button>
        )
        : <span className="sdd-task__open sdd-task__open--none" />;

    /**
     * The detail lines under a row, as the markdown they are. A
     * citation in them is the same hover-and-click control the Doc tab
     * draws, and it re-renders when a cited document arrives - which is
     * what `revision` carries - so the card has the words to show.
     */
    const taskDetails = (task: SpecTask) => (
        <div className="sdd-task__details">
            <Markdown components={detailComponents} revision={renderRevision}>{task.details.join("\n")}</Markdown>
        </div>
    );

    /**
     * A `Run:` row's one control, the same the Doc tab draws: nothing
     * but the box for a task done by hand, the terminal button for a
     * command, ▶ for a workflow - and never the agent's ▶, since such a
     * row is not an agent's.
     */
    const runControl = (unit: SpecTask) => {

        const run = unit.run!;

        const done = isTaskDone(unit);

        if (run.kind === "manual")
            return <span className="sdd-task__play sdd-task__play--hand" title="Done by hand - tick the box when it is"><UiIcon name="by-hand" /></span>;

        // Why this row may not start yet - the plan's order.
        const early = done ? undefined : outOfOrder([unit.id]);

        // Running now, and the host can stop it: the button is Stop.
        if (run.kind === "command" && stopCommand && runningCommands?.includes(run.command))
            return (
                <Button
                    fill="ghost"
                    size="icon"
                    className="sdd-task__play sdd-task__play--terminal"
                    title={`Stop: ${run.command}`}
                    onClick={() => stopCommand(run.command)}>
                    <UiIcon name="stop" />
                </Button>
            );

        if (run.kind === "command")
            return (
                <Button
                    fill="ghost"
                    size="icon"
                    className={`sdd-task__play sdd-task__play--terminal${done ? " sdd-task__play--done text-success" : ""}`}
                    disabled={done || early !== undefined}
                    title={done ? "Done - the checkbox in tasks.md is ticked" : early ?? `Run: ${run.command}`}
                    onClick={() => runCommand(run.command)}>
                    <UiIcon name={done ? "check" : "terminal"} />
                </Button>
            );

        const known = workflows.includes(run.name);

        return (
            <Button
                fill="ghost"
                size="icon"
                className={`sdd-task__play${done ? " sdd-task__play--done text-success" : ""}${known ? "" : " sdd-task__play--unknown text-error"}`}
                disabled={done || !known || early !== undefined}
                title={done
                    ? "Done - the checkbox in tasks.md is ticked"
                    : known
                    ? early ?? `Run the workflow '${run.name}' - tick the box when it is green`
                    : `No workflow named '${run.name}' under .eesha/workflows`}
                onClick={() => runWorkflow(run.name, {
                    task: unit.id,
                    taskTitle: unit.text,
                    ...(unit.group !== undefined ? { group: unit.group } : {}),
                    files: unit.files,
                    repos: reposOf(unit.files),
                    ...run.args
                })}>
                <UiIcon name={done ? "check" : known ? "run" : "help"} />
            </Button>
        );
    };

    /**
     * The row's own box, live: the same tick the Doc tab's box writes,
     * so a task done by hand - or by an agent that stopped before
     * ticking - is ticked here without leaving the lens. Reads the
     * row's own mark, not `isTaskDone`: a group's box is its own line
     * in the plan, whatever sits under it.
     */
    const taskBox = (task: SpecTask) => (
        <Checkbox
            className="sdd-task__box"
            checked={task.done}
            disabled={blockEdit !== undefined}
            title={task.done ? "Ticked in tasks.md - click to untick" : "Click to tick this box in tasks.md"}
            onChange={() => toggleTask(task.line)}
        />
    );

    /**
     * A group's row: a heading, not work of its own. Its ▶ starts the
     * work under it - every open agent task, any depth - and shows the
     * done mark once everything under it is ticked.
     */
    const groupRow = (task: SpecTask, depth: number) => (
        <div
            key={task.line}
            className={`sdd-task__row${openTasks.has(task.line) ? " sdd-task__row--open" : ""}`}
            style={depth ? { paddingLeft: `calc(${depth} * (var(--control-height) + var(--spacing-sm)))` } : undefined}>

            {detailsToggle(task)}

            {taskBox(task)}

            {/* The group's ▶: every agent task still open under it, at
                any depth, handed over in one press. The host splits them
                by wave and opens one chat per wave, later waves waiting
                on earlier ones - the same thing "Next: Implementation"
                does for the whole plan, limited to this group. */}
            {(() => {

                const under = pendingUnder(task);

                const fresh = under.filter(leaf => !isWorking(leaf.id) && !queuedTasks.includes(leaf.id));

                const done = isTaskDone(task);

                // Every open task under it is already in a chat or
                // waiting its turn: the group is as busy as its rows.
                const held = !done && under.length > 0 && fresh.length === 0;

                const early = fresh.length ? outOfOrder(fresh.map(leaf => leaf.id)) : undefined;

                return (
                    <Button
                        fill="ghost"
                        size="icon"
                        className={`sdd-task__play${done ? " sdd-task__play--done text-success" : ""}${held ? " sdd-task__play--working text-info" : ""}`}
                        disabled={done || fresh.length === 0 || busy || blockedWork !== undefined || early !== undefined}
                        title={done
                            ? "Done - everything under it is ticked"
                            : under.length === 0
                            ? "Nothing open under this group - only its own box is left to tick"
                            : held
                            ? "Every open task under this group is already in a chat or waiting its turn"
                            : blockedWork
                            ?? early
                            ?? `Start every open task under this group (${fresh.length}) - ${NEXT_TITLE}`}
                        onClick={() => {

                            startTasks(fresh.map(handed));
                            setLaunched(fresh[0]?.id);
                        }}>
                        <UiIcon name={done ? "check" : held ? "more" : "run"} />
                    </Button>
                );
            })()}

            <span className={`sdd-task__text sdd-task__group${isTaskDone(task) ? " sdd-task__text--done" : ""}`}>
                {task.id && `${task.id}. `}<TaskText text={task.text} />
            </span>

            {openTasks.has(task.line) && taskDetails(task)}
        </div>
    );

    /**
     * A task and everything under it, as rows: a group's heading then
     * its children one level deeper, a unit as its own row. Any depth -
     * the rule is what a row has under it, never how deep it sits.
     */
    const taskTree = (task: SpecTask, depth: number): React.ReactNode => task.subtasks.length
        ? (
            <React.Fragment key={task.line}>
                {groupRow(task, depth)}
                {task.subtasks.map(child => taskTree(child, depth + 1))}
            </React.Fragment>
        )
        : unitRow(task, depth);

    /**
     * One unit of work as a row: ▶, the text, its markers, its chat.
     *
     * The same row for a sub-task and for a task with none - the two
     * are the same thing to the agent, the graph and the count, so they
     * are the same thing here. `indented` is the only difference: a
     * sub-task sits under its group's heading.
     */
    const unitRow = (unit: SpecTask, depth: number) => (
        <div
            key={unit.line}
            data-task-id={unit.id}
            className={`sdd-task__row${openTasks.has(unit.line) ? " sdd-task__row--open" : ""}`}
            style={depth ? { paddingLeft: `calc(${depth} * (var(--control-height) + var(--spacing-sm)))` } : undefined}>

            {detailsToggle(unit)}

            {taskBox(unit)}

            {unit.run
                ? runControl(unit)
                : (() => {

                    // The same four faces the plan page's row shows, so
                    // a task reads the same wherever it is looked at.
                    const done = isTaskDone(unit);

                    const working = !done && isWorking(unit.id);

                    const queued = !done && !working && queuedTasks.includes(unit.id);

                    const early = done ? undefined : outOfOrder([unit.id]);

                    return (
                        <Button
                            fill="ghost"
                            size="icon"
                            className={`sdd-task__play${done ? " sdd-task__play--done text-success" : ""}${working || queued ? " sdd-task__play--working text-info" : ""}`}
                            disabled={done || working || queued || busy || blockedWork !== undefined || early !== undefined}
                            title={done
                                ? "Done - the checkbox in tasks.md is ticked"
                                : working
                                ? "An agent is working this task - it completes when the checkbox ticks"
                                : queued
                                ? "Waiting - queued behind the wave being worked; this starts when every task before it is ticked"
                                : blockedWork
                                ?? early
                                ?? "Start an agent chat for exactly this task - ticking its checkbox is its definition of done"}
                            onClick={() => {

                                startTasks([handed(unit)]);
                                setLaunched(unit.id);
                            }}>
                            <UiIcon name={done ? "check" : working ? "more" : queued ? "hourglass" : "run"} />
                        </Button>
                    );
                })()}

            <span className={`sdd-task__text${isTaskDone(unit) ? " sdd-task__text--done" : ""}`}>
                {unit.id && `${unit.id} `}<TaskText text={unit.text} />
            </span>

            {unit.optional && (
                <span className="sdd-task__optional" title="Optional - can be skipped for a faster first cut">
                    optional
                </span>
            )}

            <WaveBadge row={waveRowOf(unit.id)} />

            {/* "Run till here", only on a row that waits: a row that can
                start now already has its ▶, and that is the same thing. */}
            {(() => {

                const wave = waveOf(unit.id, waves);

                if (wave === undefined
                    || unit.run?.kind === "manual"
                    || isTaskDone(unit)
                    || isWorking(unit.id)
                    || queuedTasks.includes(unit.id)
                    || outOfOrder([unit.id]) === undefined)
                    return null;

                const path = tillFace(wave, unit.id);

                return (
                    <button
                        type="button"
                        className="sdd-task__till"
                        disabled={path.why !== undefined}
                        title={path.why ?? `Run what ${unit.id} waits for, then only ${unit.id}, then stop (${path.count} tasks)`}
                        onClick={() => askTill(wave, unit.id)}>
                        <UiIcon name="skip-next" />
                        Run till here{path.why === undefined ? ` · ${path.count}` : ""}
                    </button>
                );
            })()}

            {/* This row's own chat. Opens the conversation for this task
                specifically - including a finished one, which is where
                the argument about how it was done still lives. The page
                goes to that chat, with the spec beside it. */}
            {chatFor(unit.id) && (
                <button
                    className="sdd-task__session"
                    title={`Open the chat that worked task ${unit.id}`}
                    onClick={() => showChat(chatFor(unit.id)!)}>
                    session
                </button>
            )}

            {/* A chat is *working* this row: either the click this panel
                just saw, or one still on record and not yet reported
                idle. The second outlives a reload - and the `ended` half
                is what stops a row saying "in chat…" forever after the
                agent stopped without ticking the box. */}
            {openTasks.has(unit.line) && taskDetails(unit)}

            {isWorking(unit.id) && !isTaskDone(unit) && (
                <span className="sdd-task__pending" title="An agent is working this task - it completes when the checkbox ticks">
                    in chat…
                </span>
            )}
        </div>
    );

    return { openTasks, setOpenTasks, toggleOpen, detailsToggle, taskDetails, runControl, taskBox, groupRow, taskTree, unitRow };
}
