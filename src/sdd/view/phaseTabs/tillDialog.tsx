import { splitWave, wavesOf } from "../../phase/waves";
import { Button, Checkbox, Modal } from "../../../view/ui";
import { isTaskDone, waveOf } from "../taskList";
import { TaskText } from "../runViewHelpers";
import type { useAllTabs } from "./allTabs";

/** The question every "Run till here" press asks, and its dialog. */
export function useTillDialog(p: Pick<ReturnType<typeof useAllTabs>, "tillAsk" | "tillOf" | "units" | "tillPicked" | "waves" | "isWorking" | "queuedTasks" | "unitById" | "tillFace" | "setTillAsk" | "setTillPicked" | "startTasks" | "handed" | "setLaunched">) {

    const { tillAsk, tillOf, units, tillPicked, waves, isWorking, queuedTasks, unitById, tillFace, setTillAsk, setTillPicked, startTasks, handed, setLaunched } = p;

    /**
     * The question every "Run till here" press asks: what runs, chat by
     * chat, what does not start, and which optional tasks on the way to
     * take along. Read from the plan as it is now, so a box ticked while
     * it is open is already left out.
     */
    const tillPath = tillAsk ? tillOf(tillAsk.wave, tillAsk.only) : undefined;

    // The plan's order, which is the order the host is handed them in.
    const tillRun = tillPath
        ? units.filter(unit => tillPath.tasks.includes(unit) || (tillPicked.includes(unit.id) && tillPath.optional.includes(unit)))
        : [];

    // Cut the way the host cuts them: one lane per wave, a `Run:` task a step of its own.
    const tillSteps = wavesOf(tillRun.map(unit => ({ ...unit, wave: waveOf(unit.id, waves) })))
        .flatMap(wave => splitWave(wave));

    const tillChats = tillSteps.every(step => !(step.length === 1 && step[0].run));

    // Only when one task was pressed: the rest of its wave stays as it is.
    const tillLeft = tillAsk?.only === undefined
        ? []
        : units.filter(unit => waveOf(unit.id, waves) === tillAsk.wave && !isTaskDone(unit) && !tillRun.includes(unit) && !isWorking(unit.id) && !queuedTasks.includes(unit.id));

    const tillTarget = tillAsk?.only === undefined ? undefined : unitById.get(tillAsk.only);

    const tillWhy = tillAsk ? tillFace(tillAsk.wave, tillAsk.only).why : undefined;

    const tillDialog = (
        <Modal
            show={tillAsk !== undefined}
            centered
            ariaLabel="Run till here"
            className="sdd-ask sdd-till"
            onHide={() => setTillAsk(undefined)}>

            <Modal.Header>
                <Modal.Title>
                    {tillTarget
                        ? <>Run till {tillTarget.id} <TaskText text={tillTarget.text} /></>
                        : `Run till wave ${tillAsk?.wave}`}
                </Modal.Title>
            </Modal.Header>

            <Modal.Body>
                <p className="sdd-till__lead">
                    These run one after another. Each box is one {tillChats ? "chat" : "step"}.
                    Nothing after {tillTarget ? tillTarget.id : `wave ${tillAsk?.wave}`} starts.
                </p>

                {tillSteps.map((step, index) => {

                    const run = step.length === 1 && step[0].run;

                    const last = index === tillSteps.length - 1;

                    return (
                        <div key={step[0].id} className={`sdd-till__step${last ? " sdd-till__step--target" : ""}`}>
                            <span className="sdd-till__head">
                                <b>{run ? "Run step" : `Chat ${tillSteps.slice(0, index + 1).filter(one => !(one.length === 1 && one[0].run)).length}`}</b>
                                {step[0].wave !== undefined && ` · wave ${step[0].wave}`}
                                {last && tillTarget && " · only this task"}
                            </span>
                            {step.map(unit => (
                                <span key={unit.id} className="sdd-till__task">
                                    {unit.id} <TaskText text={unit.text} />
                                </span>
                            ))}
                            {last && tillLeft.length > 0 && (
                                <span className="sdd-till__left">
                                    Not started: {tillLeft.map(unit => unit.id).join(", ")}
                                </span>
                            )}
                        </div>
                    );
                })}

                {tillPath && tillPath.optional.length > 0 && (
                    <div className="sdd-till__optional" role="group" aria-label="Optional tasks on the way">
                        <span className="sdd-till__head"><b>Optional tasks on the way - run them too?</b></span>
                        {tillPath.optional.map(unit => (
                            <Checkbox
                                key={unit.id}
                                size="sm"
                                label={`${unit.id} ${unit.text.replace(/[`*_]/g, "")} · wave ${waveOf(unit.id, waves)}`}
                                checked={tillPicked.includes(unit.id)}
                                onChange={event => setTillPicked(previous => event.target.checked
                                    ? [...previous, unit.id]
                                    : previous.filter(id => id !== unit.id))} />
                        ))}
                    </div>
                )}

                {tillWhy && <p className="sdd-till__why">{tillWhy}</p>}
            </Modal.Body>

            <Modal.Footer>

                <Button
                    size="sm"
                    onClick={() => setTillAsk(undefined)}>
                    Cancel
                </Button>

                <Button
                    variant="primary"
                    size="sm"
                    autoFocus
                    disabled={tillWhy !== undefined || tillRun.length === 0}
                    onClick={() => {

                        startTasks(tillRun.map(handed));
                        setLaunched(tillRun[0]?.id);
                        setTillAsk(undefined);
                    }}>
                    Run {tillRun.length} task{tillRun.length === 1 ? "" : "s"}
                    {tillSteps.length > 1 && ` in ${tillSteps.length} ${tillChats ? "chats" : "steps"}`}
                </Button>
            </Modal.Footer>
        </Modal>
    );

    return { tillPath, tillRun, tillSteps, tillChats, tillLeft, tillTarget, tillWhy, tillDialog };
}
