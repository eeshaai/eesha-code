import type { ChatController } from "../ChatController";
import { send } from "./sending";

/*
 * Background jobs and resume: posting them to the page, and waking the chat when a job is done.
 */

/**
 * The strip above the message box: this chat's wakeups waiting and
 * jobs running (see `server/background`). Public: the server calls it
 * whenever they change.
 */
export function postBackground(controller: ChatController): void {

    if (controller.host.backgroundItems)
        controller.post({ type: "background", items: controller.host.backgroundItems() });
}

/**
 * The footer's list: what this chat's connector writes made, and the
 * files in its artifacts folder. Public: the server calls it when either
 * changes.
 */
export function postMade(controller: ChatController): void {

    if (controller.host.madeItems)
        controller.post({ type: "made", items: controller.host.madeItems(), files: controller.host.madeFiles?.() ?? [] });
}

/**
 * A message nobody typed just then, sent as a new turn - see
 * `server/background`. `from`:
 * - "schedule": the person's own words, written in a schedule. Sent as
 *   typed, with `line` across the thread above it.
 * - "ai", "job": Eesha Code's own message - a wakeup the AI set, a
 *   background job's end. The thread draws `line` in its place, not a
 *   message of the person's, with an Output button for `file`. No
 *   `@name` or `>` path in it does anything: a command's output is
 *   full of both, and none of them is the person asking.
 * False, with nothing done, while a turn runs, or while the spec of a
 * phase chat runs another phase: the caller keeps the message and
 * tries again later. For "ai" and "job", true only once the turn has
 * started: nothing waits between the check and the start, so a
 * message the person sends at the same moment cannot push this one
 * out.
 */
export function wake(controller: ChatController, line: string, text: string, from: "ai" | "job" | "schedule", file?: string): boolean {

    // Compacting counts as busy: the wakeup is tried again on the next tick.
    if (controller.busy || controller.compacting || controller.host.closed?.() || controller.host.owner?.()?.refuse())
        return false;

    // A schedule's message is the person's own words, written ahead:
    // sent as typed, under a line that says which schedule.
    if (from === "schedule") {

        backgroundLine(controller, line);

        void send(controller, text, undefined).catch(error => controller.fail((error as Error).message));

        return true;
    }

    // `send` starts the turn before its first wait - see there.
    void send(controller, text, undefined, undefined, false, { line, ...(file ? { file } : {}) })
        .catch(error => controller.fail((error as Error).message));

    return controller.busy;
}

/**
 * A line across the thread - a wakeup set, a job started or stopped -
 * kept in the chat's file, so it is drawn now or the next time the
 * chat is opened. `file`: an Output button under it opens it.
 */
export function backgroundLine(controller: ChatController, text: string, file?: string): void {

    controller.post({ type: "log", stream: "system", text: `${text}\n`, meta: { kind: "background", ...(file ? { detail: file } : {}) } });
}

/**
 * Whether the thread offers Resume: a phase chat a stopped plan waits
 * on. Public: SDD calls it when the plan stops at the chat or carries
 * on from it - see `SddHost.resumeChanged`.
 */
export function postResume(controller: ChatController): void {

    controller.post({ type: "resumable", on: controller.host.owner?.()?.resumable() === true });
}
