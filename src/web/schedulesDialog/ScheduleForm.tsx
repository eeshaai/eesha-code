import React, { useEffect, useMemo, useState } from "react";
import { runtimeLabel } from "../../view/ChatView";
import { Checkbox, Input, Select, Textarea } from "../../view/ui";
import { type AiOptions, API, type ScheduleAsk, type Workspace, worktreeOpen } from "../../server/protocol";
import { bridge } from "../bridge";

export const DAY_LETTERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** The runtime pick that means "the workspace's own". */
export const NONE = "";

/** The form of one schedule. */
export function ScheduleForm({ value, onChange, workspace }: { value: ScheduleAsk; onChange(next: ScheduleAsk): void; workspace: Workspace }): React.JSX.Element {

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
