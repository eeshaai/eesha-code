import * as fs from "fs";
import * as path from "path";

import { stamp } from "../../core/events/eventFile";
import { currentEvents, lastSession } from "../../core/events/runEvents";
import { logger } from "../../core/logging/logger";
import { handoverStartPrompt, handoverTranscript } from "../../sdd/phase/handover";
import { providerIds } from "../aiChoice";
import { listChats } from "../chatHistory";
import { CARRY_PREFIX, OWNER, PICK_PREFIX, type ChatController } from "../ChatController";
import { postAiChoice } from "./aiPick";
import { send } from "./sending";

/*
 * Handing the chat over to another runtime or model, with what it carries across.
 */

/**
 * The Handover modal's Start: this chat moves to another runtime.
 *
 * The conversation so far is written to a Markdown file in the
 * working folder first - nothing is stopped if that fails. Then the
 * old session is let go, the chat's pick becomes the new runtime and
 * model, and a new session starts whose first message points at the
 * file. It reads it, says in one line where things stand, and waits.
 *
 * A chat with no session yet has nothing to carry: the pick changes
 * and nothing else happens.
 */
export async function handover(controller: ChatController, provider: string, model: string | undefined): Promise<void> {

    const workspace = controller.workspace;

    if (!workspace)
        return controller.note("Open a folder first - the session works in the workspace.");

    if (controller.busy)
        return controller.note("Still working - stop the agent first, then hand over.");

    // The transcript it writes ends with the last turn's changed files.
    await controller.settled();

    if (controller.busy)
        return controller.note("Still working - stop the agent first, then hand over.");

    if (!(await providerIds(controller.host.ai)).includes(provider))
        return controller.note(`${provider} is not listed in ai.providers, so the session cannot move to it.`);

    const pick = { provider, ...(model ? { model } : {}) };
    const last = lastSession(controller.events.read(), OWNER);

    if (!last) {

        await controller.host.store.update(PICK_PREFIX + controller.chatId, pick);

        return postAiChoice(controller);
    }

    if (last.provider === provider)
        return controller.note(`This session is already on ${provider}.`);

    const events = currentEvents(controller.events.read());
    const at = Date.now();

    const title = controller.titles()[controller.chatId]
        ?? listChats(controller.host.historyKey()).find(chat => chat.id === controller.chatId)?.title
        ?? "Chat";

    const transcript = handoverTranscript(events, OWNER, { title, from: last.provider, model: last.model, at });
    const file = path.join(controller.host.scratchFolder(workspace), "handovers", `${controller.chatId}-${stamp(at)}.md`);

    try {

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, transcript.text, "utf8");

    } catch (error) {

        return controller.fail(`Handover stopped: could not save the conversation to ${file}. ${(error as Error).message}`);
    }

    if (controller.host.sessions().get(last.sessionId))
        try {

            await controller.host.sessions().end(last.sessionId);

        } catch (error) {

            logger.warning(`Chat: could not stop session ${last.sessionId}. ${(error as Error).message}`);
        }

    await controller.host.store.update(PICK_PREFIX + controller.chatId, pick);
    await postAiChoice(controller);

    const from = `${last.provider ?? "unknown"}${last.model ? ` (${last.model})` : ""}`;
    const to = `${provider}${model ? ` (${model})` : ""}`;

    // The divider in the thread. `detail` carries the file, which the
    // view opens on a click.
    controller.post({
        type: "log", stream: "system",
        text: `Handed over from ${from} to ${to}\n`,
        meta: { kind: "handover", detail: file }
    });

    // The path the agent is given is relative to the working folder:
    // every runtime reads inside it without asking.
    const relative = path.relative(workspace, file).split(path.sep).join("/");

    await send(controller,
        handoverStartPrompt(events, OWNER, { path: relative, lines: transcript.lines, from: last.provider }),
        undefined, undefined, true);
}

/** The file a chat's next message carries, shape-checked: saved values outlive builds. */
export function carryOf(controller: ChatController, chatId: string): { path: string; lines: number } | undefined {

    const stored = controller.host.store.get<unknown>(CARRY_PREFIX + chatId) as { path?: unknown; lines?: unknown } | undefined;

    return stored && typeof stored.path === "string" && typeof stored.lines === "number"
        ? { path: stored.path, lines: stored.lines }
        : undefined;
}
