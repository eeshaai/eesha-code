import { CopyButton, Button } from "../../../view/ui";
import { blockedBy } from "../openQuestionGate";
import { fileName, NEXT_TITLE, labelOf, Icon, fileUri } from "../runViewHelpers";
import type { useDocRenderers } from "./renderers";
import { idsOnButton } from "../docParts";

/** The header and the footer: the next step beside the title, the file path, the frontmatter chips and the outline switch. */
export function useDocHeader(p: Pick<ReturnType<typeof useDocRenderers>, "planStage" | "position" | "openWork" | "specStages" | "boundary" | "gate" | "gateApproves" | "followNext" | "decide" | "isRunning" | "yourTurn" | "markDone" | "nextSessionIn" | "implementing" | "runningWave" | "draftingStage" | "setStopAfterCurrent" | "stopAfterCurrent" | "stopPhase" | "page" | "startPhase" | "blockedWork" | "nextStep" | "startTasks" | "handed" | "setLaunched" | "nextUp" | "planLabel" | "openFile" | "shownTab" | "executionLens" | "meta" | "outlineOpen" | "setOutlineOpen">) {

    const { planStage, position, openWork, specStages, boundary, gate, gateApproves, followNext, decide, isRunning, yourTurn, markDone, nextSessionIn, implementing, runningWave, draftingStage, setStopAfterCurrent, stopAfterCurrent, stopPhase, page, startPhase, blockedWork, nextStep, startTasks, handed, setLaunched, nextUp, planLabel, openFile, shownTab, executionLens, meta, outlineOpen, setOutlineOpen } = p;

    /**
     * What happens next, beside the title - so it can be pressed from
     * any phase, without first opening the one it is about.
     *
     * One primary action at a time: the parked gate's, the next
     * phase's, or the execution phase's once every document is written
     * and tasks remain. While something runs, what is running and Stop.
     * Starting a phase needs no run, only the files.
     *
     * All three read "Start <phase>", the words the box over the
     * document uses: "When it is right, start Requirements." On the spec
     * page the button sits at the end of that box's line, not in the
     * header (SddRunView.tsx), so the steps get the header's whole
     * width.
     */
    const startAll = planStage && !position && openWork.length > 0;

    // One answer for both ways past a boundary - the parked gate's
    // Next and the file-derived one below it are the same act.
    const blockedNext = blockedBy(specStages, boundary, fileName);

    const primary = gate
        ? (
            <Button
                variant="primary"
                size="sm"
                disabled={blockedNext !== undefined}
                title={blockedNext
                    ?? (gateApproves ? `Starting ${labelOf(specStages, boundary)} approves ${gateApproves}` : undefined)}
                onClick={() => {

                    if (boundary)
                        followNext(boundary);

                    decide(true);
                }}>
                Start {labelOf(specStages, boundary)}
            </Button>
        )
        : isRunning && yourTurn !== undefined
            ? (
                <>
                    <span className="sdd-view__doing">
                        {`Your turn: finish task ${yourTurn} yourself`}
                    </span>

                    {markDone && (
                        <Button
                            variant="primary"
                            size="sm"
                            title={`Tick task ${yourTurn}'s box - the next wave starts`}
                            onClick={() => markDone(yourTurn)}>
                            Mark {yourTurn} as Done
                        </Button>
                    )}
                </>
            )
        : isRunning
            ? (
                <>
                    <span className="sdd-view__doing">
                        {nextSessionIn !== undefined
                            ? `next session starts in ${nextSessionIn}s…`
                            : implementing
                                ? `implementing${runningWave !== undefined ? ` wave ${runningWave}` : ""}…`
                                : draftingStage ? `drafting ${labelOf(specStages, draftingStage)}…` : "working…"}
                    </span>

                    {/* Lets the session running now finish, and keeps the
                        queued ones from starting after it. Pressed again,
                        the sessions carry on. */}
                    {implementing && setStopAfterCurrent && (
                        <Button
                            size="sm"
                            variant={stopAfterCurrent ? "primary" : undefined}
                            title={stopAfterCurrent
                                ? "On - no new session starts after this one. Press to turn it off"
                                : "Let the current session finish, then start no more"}
                            onClick={() => setStopAfterCurrent(!stopAfterCurrent)}>
                            {stopAfterCurrent ? "✓ Stop after current session" : "Stop after current session"}
                        </Button>
                    )}

                    {/* The way out of a phase that hangs, drifts, or was
                        simply the wrong button. Only where the host
                        offers one - see SddViewProps.stopPhase. */}
                    {stopPhase && (
                        <Button
                            size="sm"
                            title={implementing
                                ? "Stop the agent now and start no further wave. Resume in its chat carries on from there"
                                : "Stop the drafting agent - the phase ends without its document"}
                            onClick={() => stopPhase()}>
                            Stop
                        </Button>
                    )}
                </>
            )
            : boundary
                ? (
                    <Button
                        variant="primary"
                        size="sm"
                        disabled={blockedNext !== undefined}
                        title={blockedNext
                            ?? (gateApproves
                                ? `Starting ${labelOf(specStages, boundary)} approves ${gateApproves}`
                                : undefined)}
                        onClick={() => {

                            // What was typed in the box beside the spec goes along: the phase's first note.
                            const note = page.note?.().trim();

                            followNext(boundary);
                            startPhase(boundary, undefined, note || undefined);
                            page.noteSent?.();
                        }}>
                        Start {labelOf(specStages, boundary)}
                    </Button>
                )
                : startAll
                    ? (
                        <Button
                            variant="primary"
                            size="sm"
                            disabled={blockedWork !== undefined}
                            title={blockedWork
                                ?? (nextStep.length
                                    ? `Starts with ${nextStep.length === 1 ? "task" : `these ${nextStep.length} tasks, in one chat`}:\n`
                                        + nextStep.map(unit => `${unit.id} ${unit.text}`).join("\n")
                                        + `\n\nThen every open task after them ${NEXT_TITLE}`
                                    : `Work every open task ${NEXT_TITLE}`)}
                            onClick={() => {

                                if (planStage)
                                    followNext(planStage.name);

                                startTasks(openWork.map(handed));

                                setLaunched(nextUp?.id);
                            }}>
                            Start {planLabel}{nextStep.length ? ` ${idsOnButton(nextStep.map(unit => unit.id))}` : ""}
                        </Button>
                    )
                    : null;

    /**
     * The file a tab is about, at the left of the panel's footer.
     *
     * It is not the first line of the document, where a long URI would take up to three lines above the text. In the footer it is the
     * file name only; the full location is in the tooltip, since the
     * two files this is drawn for - a spec document and the prompt that
     * writes it - are often called the same thing, and the location is
     * the only part that tells them apart. Clicking opens the real file. The copy
     * button after it puts the full path - the real one, not the URI -
     * on the clipboard.
     */
    const pathLine = (path: string) => {

        const uri = fileUri(path);
        const cut = uri.lastIndexOf("/") + 1;

        return (
            <div className="sdd-doc__file-row">
                <button
                    className="sdd-doc__file"
                    title={`${uri}\nOpen it`}
                    onClick={() => openFile(path)}>
                    <span className="sdd-doc__file-name">{uri.slice(cut)}</span>
                </button>
                <CopyButton text={path} label="Copy full path" className="sdd-doc__copy" />
            </div>
        );
    };

    /**
     * The header's right end: what the frontmatter says, then what
     * happens next.
     *
     * What is not here is View session - the conversation that drafted a document is not offered; what the phase said is
     * in its Logs tab, and the chats that implemented tasks are
     * reachable from their own rows - and the file name, which is in
     * the tab it is about (see `pathLine`).
     */
    // What the frontmatter says, in the header rather than as a row of
    // chips inside the document.
    const metaChip = shownTab !== "prompt" && !executionLens && meta.length > 0
        ? (
            <span
                className="sdd-doc__meta"
                title={meta.map(([key, value]) => key + ": " + value).join("\n")}>
                {(meta.find(([key]) => key === "type") ?? meta[0])[1]}
            </span>
        )
        : null;

    const actions = (
        <>
            {metaChip}
            {primary}
        </>
    );

    /**
     * The outline's switch, at the far left of the footer - the column
     * it opens is on that side of the document. `what` is what the
     * headings are of: the document or the prompt.
     */
    const outlineToggle = (what: string) => (
        <Button
            fill="ghost"
            size="icon"
            className={"sdd-doc__toggle" + (outlineOpen ? " sdd-doc__toggle--on" : "")}
            aria-label="Outline"
            title={`Outline - the ${what}'s headings`}
            onClick={() => setOutlineOpen(open => !open)}>
            <Icon name="outline" />
        </Button>
    );

    return { startAll, blockedNext, primary, pathLine, metaChip, actions, outlineToggle };
}
