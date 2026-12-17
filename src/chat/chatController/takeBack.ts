import type { RunEvent } from "../../core/events/runEvents";
import { OWNER, type ChatController } from "../ChatController";

/*
 * A typed message that failed before the agent did anything with it:
 * back into the compose box, out of the thread.
 */

/**
 * The kinds of line that mean the agent did something with a message:
 * it answered, thought, ran a tool, asked, or changed files - or the
 * person sent more into the turn. A message with any of these after it
 * did not only fail.
 */
const DID_WORK = new Set(["prompt", "answer", "message", "delta", "reasoning", "tool.start", "tool.output", "tool.end", "ask", "files.changed", "background"]);

/**
 * The lines before a message that went back into the box. With no
 * message left in them, a line stands for it at their end: without it
 * the chat would leave the chat list, and the text in the box would go
 * with it. An older such line goes - one is enough.
 */
export function withInBox(before: readonly RunEvent[], line: RunEvent): RunEvent[] {

    const kept = before.filter(event => event.kind !== "inBox");

    return kept.some(event => event.kind === "prompt" && event.ownerId === OWNER)
        ? kept
        : [...kept, { kind: "inBox", ownerId: OWNER, at: line.at, text: line.text ?? "" }];
}

/**
 * A typed message whose turn failed before the agent did anything with
 * it - a network drop before the model started is the usual case. It
 * leaves the thread, with the turn's error lines, and goes back into
 * the compose box with its files, to send again. `said`: why, for the
 * notice - the thread no longer shows it.
 *
 * False, and nothing changed, when the agent did something after the
 * message - that stays in the thread, with Retry under its error - or
 * the chat's file could not be written.
 *
 * The runtime's own conversation is not cut: it may still hold the
 * message, as one that got no answer.
 */
export function takeBack(controller: ChatController, said: string): boolean {

    const events = controller.events.read();

    let position = -1;

    for (let index = events.length - 1; index >= 0 && position < 0; index--)
        if (events[index].kind === "prompt" && events[index].ownerId === OWNER)
            position = index;

    if (position < 0)
        return false;

    const line = events[position];

    if (events.slice(position + 1).some(event => event.ownerId === OWNER && DID_WORK.has(event.kind ?? "")))
        return false;

    const kept = [
        ...withInBox(events.slice(0, position), line),
        ...events.slice(position + 1).filter(event => !(event.ownerId === OWNER && event.kind === "error"))
    ];

    if (!controller.events.rewrite(kept))
        return false;

    // The thread as it is now.
    controller.post({ type: "clearLog" });
    controller.replay();

    const files = (line.attachments ?? []).map(file => ({ path: file.path, ...(file.name ? { name: file.name } : {}) }));

    controller.post({ type: "refill", text: (line.text ?? "").replace(/\r/g, "").replace(/\n+$/, ""), files });

    controller.note(`${said} Your message is back in the box - send it again when ready.`);

    // The chat is named by its first message, which may be this one.
    controller.host.renamed();

    return true;
}
