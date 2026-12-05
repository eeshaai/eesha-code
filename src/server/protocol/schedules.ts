

/*
 * Background jobs: what the schedule list shows and what saving one sends.
 */

/** `POST /api/ai` - the runtimes on offer, and each one's models when its list is known. */
/**
 * A workspace's schedule as the page shows it - see `server/background`.
 * On its days at its time, a new session starts in the workspace and is
 * sent its message.
 */
export interface ScheduleView {

    id: string;

    name: string;

    /** The message the new session is sent. */
    text: string;

    /** Picked for it. None: the workspace's own runtime and model. */
    runtime?: string;

    model?: string;

    /** 0 is Sunday, 6 is Saturday. */
    days: number[];

    /** "HH:MM" on this computer's clock. */
    time: string;

    on: boolean;

    /** Each run works in the work item's worktree folder. Unset: each gets its own session branch. */
    sharedFolder?: true;

    /** "weekdays at 09:00". */
    when: string;

    /** When it runs next, epoch ms. None: it is off. */
    next?: number;

    /** Its last run: when, the session it started, or why it did not start. */
    last?: { at: number; chatId?: string; problem?: string };
}

/** A schedule as the page sends it - see `API.saveSchedule`. No id: a new one. */
export interface ScheduleAsk {

    id?: string;

    name: string;

    text: string;

    runtime?: string;

    model?: string;

    days: number[];

    time: string;

    on: boolean;

    /** In a workspace with its own worktree: true runs it in the work item's folder, with no session branch. */
    sharedFolder?: boolean;
}
