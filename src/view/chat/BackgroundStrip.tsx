import React from "react";

import type { BackgroundAction, BackgroundItem } from "../../shared/chatMessages";
import { Button, ElapsedTimer, UiIcon } from "../ui";

/*
 * This chat's wakeups waiting and its background jobs running, one row
 * each (see `server/background`). On the page it is the drawer's Jobs
 * tab; where no drawer is given it shows above the message box. A
 * wakeup has Run now and Cancel, a job Output and Stop. The hover text
 * is the wakeup's message, or the job's command and folder. No strip
 * when there is nothing - and none with the `backgroundTasks` flag off,
 * as the host then sends nothing.
 */

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "at 14:20", "tomorrow at 09:00", "on Mon 30 Nov at 09:00". */
export function dueText(at: number, now: number): string {

    const date = new Date(at);
    const pad = (value: number) => String(value).padStart(2, "0");
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;

    const dayOf = (when: Date) => new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime();
    const days = Math.round((dayOf(date) - dayOf(new Date(now))) / (24 * 60 * 60_000));

    if (days <= 0)
        return `at ${clock}`;

    if (days === 1)
        return `tomorrow at ${clock}`;

    return `on ${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} at ${clock}`;
}

/** "3 min", "1 h 5 min" - how long a job has run. */
function ranText(ms: number): string {

    const minutes = Math.floor(ms / 60_000);

    if (minutes < 1)
        return "under a minute";

    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export default function BackgroundStrip({ items, onAct }: {
    items: readonly BackgroundItem[];
    onAct(action: BackgroundAction, id: string): void;
}): React.JSX.Element | null {

    if (!items.length)
        return null;

    const now = Date.now();

    return (
        <div className="background-strip" role="list" aria-label="Background work of this chat">
            {items.map(item => (
                <div key={item.id} className="background-strip__row" role="listitem" title={item.detail}>

                    <UiIcon name={item.kind === "wakeup" ? "hourglass" : "terminal"} size="sm" />

                    <span className="background-strip__when">
                        {item.kind === "wakeup"
                            ? `Wakes ${dueText(item.at, now)}`
                            : <>Running for <ElapsedTimer active since={item.at} format={ranText} /></>}
                    </span>

                    <span className="background-strip__text">{item.text}</span>

                    {item.kind === "wakeup"
                        ? (
                            <>
                                <Button type="button" size="sm" variant="secondary" fill="outline" title="Send its message now" onClick={() => onAct("runNow", item.id)}>Run now</Button>
                                <Button type="button" size="sm" variant="secondary" fill="outline" title="Do not send it" onClick={() => onAct("cancel", item.id)}>Cancel</Button>
                            </>
                        )
                        : (
                            <>
                                <Button type="button" size="sm" variant="secondary" fill="outline" title="What it has printed so far" onClick={() => onAct("output", item.id)}>Output</Button>
                                <Button type="button" size="sm" variant="secondary" fill="outline" title="Stop it and everything it started" onClick={() => onAct("stop", item.id)}>Stop</Button>
                            </>
                        )}
                </div>
            ))}
        </div>
    );
}
