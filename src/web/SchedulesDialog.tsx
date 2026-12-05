import React, { useEffect, useState } from "react";
import { runtimeLabel } from "../view/ChatView";
import { dueText } from "../view/chat/BackgroundStrip";
import { Button, Modal } from "../view/ui";
import { API, type ScheduleAsk, type ScheduleView, type Workspace, workspaceKey } from "../server/protocol";
import { bridge } from "./bridge";
import { chatAddress } from "./pageRoute";
import { ScheduleForm } from "./schedulesDialog/ScheduleForm";

/*
 * A workspace's schedules (see `server/background`), opened from the
 * Schedules card on its page. On a schedule's days at its time, a new
 * session starts in the workspace - its folders, its runtime and model
 * unless the schedule picks others - and is sent the schedule's message.
 * Only with the `backgroundTasks` feature flag on.
 *
 * The list: each schedule with when it runs next and how its last run
 * went, and Run now, Edit, Delete. Add schedule and Edit open the form in
 * the same window.
 */

/** What the server says of a workspace's schedules. `on`: the flag. Nothing until it answered. */
export function useSchedules(workspace: string): { on: boolean; schedules: ScheduleView[] } | undefined {

    const [answer, setAnswer] = useState<{ on: boolean; schedules: ScheduleView[] } | undefined>();

    useEffect(() => {

        let live = true;

        const read = (): void => {

            void bridge.request<{ on: boolean; schedules: ScheduleView[] }>(API.schedules, { workspace }).then(found => {

                if (live && Array.isArray(found.schedules))
                    setAnswer({ on: found.on === true, schedules: found.schedules });

            }).catch(() => undefined);
        };

        read();

        // Read again when one changed, and on a reconnect.
        const off = bridge.onPage(message => {

            if (message.type === "eesha.schedulesChanged" || message.type === "eesha.hello")
                read();
        });

        return () => {

            live = false;
            off();
        };
    }, [workspace]);

    return answer;
}

/** The Schedules card's grey line. */
export function schedulesNote(schedules: readonly ScheduleView[], now: number): string {

    if (!schedules.length)
        return "Start a session here on set days and times";

    const next = schedules.map(one => one.next).filter((one): one is number => one !== undefined).sort((left, right) => left - right)[0];
    const count = `${schedules.length} schedule${schedules.length === 1 ? "" : "s"}`;

    return next !== undefined ? `${count} · next ${dueText(next, now)}` : `${count} · all off`;
}

/** An empty form: weekdays at 09:00, on. */
function blank(): ScheduleAsk {

    return { name: "", text: "", days: [1, 2, 3, 4, 5], time: "09:00", on: true };
}

export default function SchedulesDialog({ workspace, onClose }: { workspace: Workspace; onClose(): void }): React.JSX.Element {

    const key = workspaceKey(workspace);
    const found = useSchedules(key);
    const schedules = found?.schedules ?? [];

    /** The form, open: the schedule being made or changed. */
    const [editing, setEditing] = useState<ScheduleAsk | undefined>();
    const [problem, setProblem] = useState<string | undefined>();
    const [busy, setBusy] = useState(false);

    const call = async (route: string, body: Record<string, unknown>): Promise<Record<string, unknown> | undefined> => {

        setBusy(true);
        setProblem(undefined);

        try {

            const answer = await bridge.request<Record<string, unknown>>(route, body);

            if (typeof answer.problem === "string") {

                setProblem(answer.problem);

                return undefined;
            }

            return answer;

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

            return undefined;

        } finally {

            setBusy(false);
        }
    };

    const now = Date.now();

    return (
        <Modal show onHide={onClose} className="eesha-schedules-modal">
            <Modal.Header closeButton onClose={onClose}>
                <Modal.Title>{editing ? (editing.id ? "Change the schedule" : "New schedule") : `Schedules of ${workspace.name}`}</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                {editing
                    ? <ScheduleForm value={editing} onChange={setEditing} workspace={workspace} />
                    : (
                        <>
                            <p className="eesha-workspace-quiet">
                                On the days and at the time you set, a new session starts in this workspace and is sent your message.
                                Schedules run only while Eesha Code runs; one that was due while it was not running runs once when it starts.
                            </p>

                            {!found
                                ? <p className="eesha-workspace-quiet">Reading the schedules...</p>
                                : !schedules.length
                                    ? <p className="eesha-workspace-quiet">No schedules yet.</p>
                                    : (
                                        <ul className="eesha-schedules">
                                            {schedules.map(one => (
                                                <li key={one.id} className="eesha-schedules__row">
                                                    <div className="eesha-schedules__head">
                                                        <strong>{one.name}</strong>
                                                        <span className="eesha-workspace-quiet">
                                                            {one.when}{one.runtime ? ` · ${runtimeLabel(one.runtime)}${one.model ? ` ${one.model}` : ""}` : ""}
                                                        </span>
                                                    </div>
                                                    <div className="eesha-workspace-quiet">
                                                        {one.on ? (one.next !== undefined ? `Next ${dueText(one.next, now)}` : "Next run not known") : "Off"}
                                                        {one.last
                                                            ? one.last.problem
                                                                ? ` · last run ${dueText(one.last.at, now)} did not start: ${one.last.problem}`
                                                                : one.last.chatId
                                                                    ? <> · <a href={chatAddress(one.last.chatId)}>last run {dueText(one.last.at, now)}</a></>
                                                                    : ` · last run ${dueText(one.last.at, now)}`
                                                            : null}
                                                    </div>
                                                    <div className="eesha-schedules__text" title={one.text}>{one.text}</div>
                                                    <div className="eesha-schedules__buttons">
                                                        <Button type="button" size="sm" variant="secondary" fill="outline" disabled={busy} title="Start its session now"
                                                            onClick={() => void call(API.runSchedule, { id: one.id }).then(answer => {
                                                                if (typeof answer?.chatId === "string")
                                                                    location.href = chatAddress(answer.chatId);
                                                            })}>Run now</Button>
                                                        <Button type="button" size="sm" variant="secondary" fill="outline" disabled={busy}
                                                            onClick={() => setEditing({
                                                                id: one.id, name: one.name, text: one.text, days: [...one.days], time: one.time, on: one.on,
                                                                ...(one.runtime ? { runtime: one.runtime } : {}),
                                                                ...(one.model ? { model: one.model } : {}),
                                                                ...(one.sharedFolder ? { sharedFolder: true } : {})
                                                            })}>Edit</Button>
                                                        <Button type="button" size="sm" variant="secondary" fill="outline" disabled={busy}
                                                            onClick={() => {
                                                                if (confirm(`Delete the schedule '${one.name}'? The sessions it started stay.`))
                                                                    void call(API.removeSchedule, { id: one.id });
                                                            }}>Delete</Button>
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                        </>
                    )}

                {problem ? <p className="eesha-new-spec-problem" role="alert">{problem}</p> : null}
            </Modal.Body>
            <Modal.Footer>
                {editing
                    ? (
                        <>
                            <Button variant="secondary" fill="outline" size="sm" onClick={() => { setEditing(undefined); setProblem(undefined); }}>Back</Button>
                            <Button variant="primary" size="sm" disabled={busy}
                                onClick={() => void call(API.saveSchedule, { workspace: key, schedule: editing }).then(answer => {
                                    if (answer)
                                        setEditing(undefined);
                                })}>Save</Button>
                        </>
                    )
                    : (
                        <>
                            <Button variant="secondary" fill="outline" size="sm" onClick={onClose}>Close</Button>
                            <Button variant="primary" size="sm" disabled={busy || workspace.archived === true} onClick={() => setEditing(blank())}>Add schedule</Button>
                        </>
                    )}
            </Modal.Footer>
        </Modal>
    );
}
