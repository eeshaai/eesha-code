import React from "react";
import { UiIcon } from "../../../view/ui";
import type { IconName } from "../../../view/ui";
import type { SpecTask } from "../taskList";
import { STATE_WORD, plain, usePeek, type CardFace, type TaskInfo, type Tie, type TillFace } from "./shared";

/**
 * A task card: one button over the whole card that starts the task, and
 * the popup a resting pointer opens on it - what it builds on, what uses
 * it, and what edits the same file on another branch. The file links
 * live here, in words, instead of as lines over the graph.
 */
export function TaskCard({ unit, look, icon, className, info, line, start, goTask, till }: {
    unit: SpecTask;
    look: CardFace;
    icon: IconName;
    className: string;
    info: TaskInfo;
    line: React.ReactNode;
    start(): void;
    goTask(id: string): void;

    /** "Run till this task" - only on a card that waits. */
    till?: { face: TillFace; run(): void };
}) {

    const { peek, host, card, rest, leave, close, cancelClose } = usePeek<HTMLButtonElement>();

    const section = (heading: string, ties: Tie[], warn = false) => ties.length > 0 && (
        <span className="sdd-peek__item">
            <span className={`sdd-waves__peek-heading${warn ? " sdd-waves__peek-heading--warn" : ""}`}>{heading}</span>
            {ties.map(tie => (
                <span className="sdd-peek__item" key={tie.id}>
                    <span className="sdd-peek__head">
                        <button
                            type="button"
                            className={`sdd-ref sdd-waves__ref${warn ? " sdd-waves__ref--warn" : ""}`}
                            aria-label={`Go to ${tie.id} ${plain(tie.text)}`}
                            onClick={() => { close(); goTask(tie.id); }}>
                            {tie.id}
                        </button>
                        <span className="sdd-peek__text">{plain(tie.text)}</span>
                        · {STATE_WORD[tie.state]}
                    </span>
                    <span className={`sdd-waves__peek-path${warn ? " sdd-waves__peek-path--warn" : ""}`}>{tie.paths.join(", ")}</span>
                </span>
            ))}
        </span>
    );

    const tied = info.buildsOn.length + info.usedBy.length + info.clashes.length > 0;

    return (
        <div data-task={unit.id} className={className}>
            <button
                ref={host}
                type="button"
                className="sdd-waves__task-hit"
                aria-label={`${unit.id} ${plain(unit.text)}`}

                // Not `disabled`: the browser sends a disabled button no
                // pointer events, and a card that cannot start is the one
                // whose popup says why.
                aria-disabled={!look.canStart}
                onMouseEnter={rest}
                onMouseLeave={leave}
                onFocus={rest}
                onBlur={leave}
                onClick={() => {

                    // A card that cannot start keeps its popup open: the
                    // popup is the answer to the press.
                    if (!look.canStart)
                        return;

                    close();
                    start();
                }} />
            <UiIcon name={icon} className="sdd-waves__task-icon" />
            <span className="sdd-waves__task-body">
                <span className="sdd-waves__task-title">
                    <b>{unit.id}</b> {plain(unit.text)}
                </span>
                <span className="sdd-waves__task-line">{line}</span>

                {/* Its own button, above the card's: a stray click on a
                    waiting card must not start several chats. */}
                {till && (
                    <button
                        type="button"
                        className="sdd-waves__till"
                        disabled={till.face.why !== undefined}
                        title={till.face.why ?? `Run what this task waits for, then only this task, then stop (${till.face.count} tasks)`}
                        onClick={() => { close(); till.run(); }}>
                        <UiIcon name="skip-next" />
                        Run till this task{till.face.why === undefined ? ` · ${till.face.count}` : ""}
                    </button>
                )}
            </span>

            {peek && (
                <span
                    ref={card}
                    className="sdd-peek"
                    role="tooltip"
                    style={{ left: peek.left, top: peek.top, bottom: peek.bottom }}
                    onMouseEnter={cancelClose}
                    onMouseLeave={leave}>

                    <span className="sdd-peek__item">
                        <span className="sdd-peek__head">
                            <span className="sdd-peek__id">{unit.id}</span>
                            {STATE_WORD[look.state]}
                        </span>
                        <span className="sdd-peek__text">{plain(unit.text)}</span>
                    </span>

                    {section("Builds on", info.buildsOn)}
                    {section("Used by", info.usedBy)}
                    {section("Same file on another branch", info.clashes, true)}

                    <span className="sdd-peek__hint">
                        {look.title}{tied ? " · click a task id to go to it" : ""}
                    </span>
                </span>
            )}
        </div>
    );
}
