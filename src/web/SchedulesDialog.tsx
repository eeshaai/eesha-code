import React, { useEffect, useMemo, useState } from "react";

import { runtimeLabel } from "../view/ChatView";
import { dueText } from "../view/chat/BackgroundStrip";
import { Button, Checkbox, Input, Modal, Select, Textarea } from "../view/ui";
import { type AiOptions, API, type ScheduleAsk, type ScheduleView, type Workspace, workspaceKey, worktreeOpen } from "../server/protocol";
import { bridge } from "./bridge";
import { chatAddress } from "./pageRoute";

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

const DAY_LETTERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** The runtime pick that means "the workspace's own". */
const NONE = "";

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

/** The form of one schedule. */
function ScheduleForm({ value, onChange, workspace }: { value: ScheduleAsk; onChange(next: ScheduleAsk): void; workspace: Workspace }): React.JSX.Element {

    const [options, setOptions] = useState<AiOptions | undefined>();

    useEffect(() => {

        let live = true;

        void bridge.request<AiOptions>(API.aiOptions, {}).then(answer => {

            if (live && Array.isArray(answer.runtimes))
                setOptions(answer);

        }).catch(() => undefined);

        return () => { live = false; };
    }, []);

    const runtimes = useMemo(() => (options?.runtimes ?? []).map(id => ({ id, label: runtimeLabel(id) })), [options]);

    const own = workspace.runtime
        ? `${runtimeLabel(workspace.runtime)}${workspace.model ? ` ${workspace.model}` : ""}`
        : options?.defaultRuntime ? runtimeLabel(options.defaultRuntime) : "the default runtime";

    const runtime = value.runtime ?? NONE;
    const models = runtime && options?.models[runtime]
        ? options.models[runtime]!.map(one => ({ id: one.id, label: one.name ?? one.id, disabled: one.disabled === true }))
        : undefined;

    const set = (change: Partial<ScheduleAsk>): void => {

        const next = { ...value, ...change };

        // No runtime picked: no model either.
        if (!next.runtime) {

            delete next.runtime;
            delete next.model;
        }

        if (next.model === NONE)
            delete next.model;

        onChange(next);
    };

    return (
        <div className="eesha-schedule-form">
            <label className="eesha-workspace-field">
                <span>Name</span>
                <Input size="sm" aria-label="Name" placeholder="Like: Morning PR check" value={value.name} onChange={event => set({ name: event.target.value })} />
            </label>

            <label className="eesha-workspace-field">
                <span>Message</span>
                <Textarea size="sm" rows={4} aria-label="Message" placeholder="What the new session is sent, as you would type it" value={value.text} onChange={event => set({ text: event.target.value })} />
            </label>

            <div className="eesha-workspace-field">
                <span>Days</span>
                <div className="eesha-schedule-form__days" role="group" aria-label="Days">
                    {DAY_LETTERS.map((day, index) => (
                        <Checkbox
                            key={day}
                            size="sm"
                            label={day}
                            checked={value.days.includes(index)}
                            onChange={event => set({ days: event.target.checked ? [...value.days, index].sort((left, right) => left - right) : value.days.filter(one => one !== index) })} />
                    ))}
                </div>
            </div>

            <label className="eesha-workspace-field">
                <span>Time</span>
                <Input size="sm" type="time" aria-label="Time" value={value.time} onChange={event => set({ time: event.target.value })} />
            </label>

            <div className="eesha-ws-start">
                <label>
                    <span>Runtime</span>
                    <Select
                        aria-label="Runtime"
                        size="sm"
                        sort={false}
                        hideSearch
                        disabled={!options}
                        placeholder="Loading runtimes…"
                        items={[{ id: NONE, label: `The workspace's (${own})` }, ...runtimes]}
                        labelKey="label"
                        valueKey="id"
                        value={options ? runtime : undefined}
                        onChange={id => set({ runtime: String(id), model: NONE })} />
                </label>

                <label>
                    <span>Model</span>
                    {runtime && !models
                        ? <Input size="sm" aria-label="Model" placeholder="Empty: the runtime's default" value={value.model ?? ""} onChange={event => set({ model: event.target.value })} />
                        : (
                            <Select
                                aria-label="Model"
                                size="sm"
                                sort={false}
                                disabled={!runtime}
                                disabledKey="disabled"
                                items={[{ id: NONE, label: runtime ? "Runtime's default" : "Pick a runtime first", disabled: false }, ...(models ?? [])]}
                                labelKey="label"
                                valueKey="id"
                                value={value.model ?? NONE}
                                onChange={id => set({ model: String(id) })} />
                        )}
                </label>
            </div>

            <Checkbox size="sm" label="On - off keeps it, but it never runs" checked={value.on} onChange={event => set({ on: event.target.checked })} />

            {worktreeOpen(workspace.worktree)
                ? (
                    <>
                        <Checkbox size="sm" label="Own branch" checked={value.sharedFolder !== true} onChange={event => set({ sharedFolder: !event.target.checked })} />
                        <p className="eesha-workspace-quiet">
                            On: each run gets a branch of its own from {workspace.worktree.branch}, so it never edits the files you work on. Off: it works in the work item's folder.
                        </p>
                    </>
                )
                : null}

            <p className="eesha-workspace-quiet">
                It runs at the Permissions level its runtime has then - the same one the message box shows. A card that asks waits for you.
            </p>
        </div>
    );
}
