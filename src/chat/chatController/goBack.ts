import * as fs from "fs";
import * as path from "path";

import { claudeCutPoint, cutsClaude, forkClaudeConversation } from "../../core/agent/providers/claudeRewind";
import { cutKiroConversation, isKiroV3 } from "../../core/agent/providers/kiroSessions";
import { chatEventsPath, stamp } from "../../core/events/eventFile";
import { currentEvents, lastSession, RunEvent } from "../../core/events/runEvents";
import { copyToolTexts } from "../../core/events/toolTexts";
import { logger } from "../../core/logging/logger";
import type { TurnChanges } from "../../core/models/run";
import { loadEngineSettings } from "../../core/settings/engineSettings";
import { handoverTranscript } from "../../sdd/phase/handover";
import type { PromptRef } from "../../shared/chatMessages";
import { newChatId } from "../chatRules";
import { changedBetween, contentAt, snapshot } from "../turnSnapshot";
import { APPLIED_PREFIX, BEFORE_GOING_BACK, CARRY_PREFIX, OWNER, PICK_PREFIX, TITLES_KEY, TOOLSET_PREFIX, type ChatController } from "../ChatController";
import { ownFile, watchedRoots } from "./fileChanges";
import { sendAndSettle } from "./sending";
import { withInBox } from "./takeBack";

/*
 * Going back to an earlier message: finding it, cutting the plan, and putting files back.
 */

/**
 * The message the view named, found in this chat's file: the whole
 * file, where the message is in it, and its line. Nothing when the
 * view's thread and the file disagree - the view is then out of date.
 */
export function findPrompt(controller: ChatController, ref: PromptRef | undefined): { events: RunEvent[]; position: number; line: RunEvent } | undefined {

    // Checked, not trusted: it comes from the page.
    if (!ref || !Number.isInteger(ref.index) || ref.index < 0 || typeof ref.text !== "string")
        return undefined;

    const events = controller.events.read();

    // Counted the way the view counts them: in the lines it was sent.
    const line = currentEvents(events).filter(event => event.kind === "prompt" && event.ownerId === OWNER)[ref.index];

    if (!line || folded(line.text ?? "") !== folded(ref.text))
        return undefined;

    const position = events.indexOf(line);

    return position < 0 ? undefined : { events, position, line };
}

/**
 * What happens to the runtime's conversation when the chat goes back
 * to the message at `position`.
 *
 * `real`: Claude's conversation is cut just before it, for free - only
 * on the two Claude runtimes, and only when the message went to the
 * conversation the chat is on now. Everything else starts a new
 * conversation (`fresh`); `reason` says why when a cut was expected.
 */
export async function cutPlan(controller: ChatController, events: readonly RunEvent[], position: number, workspace: string): Promise<
        | { how: "real"; sessionId: string; upTo: string; provider?: string; model?: string }
        | { how: "kiro"; sessionId: string; provider: string; model?: string; prompts: string[] }
        | { how: "fresh"; reason?: string }
    > {

    const last = lastSession(events, OWNER);

    if (!last)
        return { how: "fresh" };

    const kiro = !cutsClaude(last.provider) && last.provider !== undefined
        && isKiroV3(await loadEngineSettings(controller.settingsFolder), last.provider);

    if (!cutsClaude(last.provider) && !kiro)
        return { how: "fresh" };

    // The conversation the message went to: the newest one recorded
    // before it. The record is written before the message's line.
    let sentTo: string | undefined;

    for (let index = position - 1; index >= 0 && sentTo === undefined; index--) {

        const event = events[index];

        if (event.ownerId !== OWNER)
            continue;

        if (event.kind === "cleared" || event.kind === "rewound")
            break;

        if (event.kind === "session" && event.sessionId)
            sentTo = event.sessionId;
    }

    if (sentTo !== last.sessionId)
        return { how: "fresh", reason: "That message went to an earlier conversation, before a handover or an earlier go back." };

    const prompts = events.slice(position)
        .filter(event => event.kind === "prompt" && event.ownerId === OWNER)
        .map(sentText);

    // Kiro's conversation is read and cut in one go, by `goBack`: it
    // takes starting Kiro, which the dialog should not wait for.
    if (kiro)
        return { how: "kiro", sessionId: last.sessionId, provider: last.provider!, ...(last.model ? { model: last.model } : {}), prompts };

    const cut = await claudeCutPoint(last.sessionId, workspace, prompts);

    if (cut.kind === "at")
        return { how: "real", sessionId: last.sessionId, upTo: cut.upTo, provider: last.provider, model: last.model };

    return cut.kind === "empty" ? { how: "fresh" } : { how: "fresh", reason: cut.reason };
}

/**
 * What changed in each watched repository since a message was sent:
 * from the snapshot taken before the first turn after it that changed
 * files there, to the files as they are now. Files the person changed
 * by hand since then are in it too - the dialog lists them all.
 */
export async function changesSince(controller: ChatController, events: readonly RunEvent[], position: number): Promise<TurnChanges[]> {

    const watched = await watchedRoots(controller);

    const firstBefore = new Map<string, string>();

    for (const event of events.slice(position)) {

        if (event.kind !== "files.changed" || event.ownerId !== OWNER)
            continue;

        for (const changed of [event.changed, ...(event.changedMore ?? [])]) {

            const root = changed ? watched.find(one => one === path.resolve(changed.root)) : undefined;

            if (changed && root && !firstBefore.has(root))
                firstBefore.set(root, changed.before);
        }
    }

    const found: TurnChanges[] = [];

    for (const [root, before] of firstBefore)
        try {

            const now = await snapshot(root);
            const files = await changedBetween(root, before, now);

            if (files.length)
                found.push({ root, before, after: now, files });

        } catch (error) {

            logger.warning(`Chat: could not list the files changed in ${root} since that message. ${(error as Error).message}`);
        }

    return found;
}

/** The files `changesSince` listed, as one list for the dialog. */
export function fileNames(changes: readonly TurnChanges[]): string[] {

    return changes.flatMap(one =>
        one.files.map(file => changes.length > 1 ? `${path.basename(one.root)}/${file.path}` : file.path));
}

/**
 * "Go back to here", or Send on an edited message: tells the view
 * what going back would do, for its dialog. Nothing is changed.
 */
export async function goBackCheck(controller: ChatController, ref: PromptRef, text?: string): Promise<void> {

    const workspace = controller.workspace;

    if (!workspace)
        return controller.note("Open a folder first - the session works in the workspace.");

    if (controller.busy)
        return controller.note("Still working - stop the agent first, then go back.");

    // The files the last turn changed are part of what going back puts back.
    await controller.settled();

    const found = findPrompt(controller, ref);

    if (!found)
        return controller.note("That message is not in this session any more. Reopen the session and try again.");

    const plan = await cutPlan(controller, found.events, found.position, workspace);
    const files = fileNames(await changesSince(controller, found.events, found.position));

    const earlier = found.events.slice(0, found.position).some(event => event.kind === "prompt" && event.ownerId === OWNER);

    const about = plan.how === "real"
        ? "Claude's conversation is cut at the same point, so the agent forgets everything from that message on."
        : plan.how === "kiro"
            ? "Kiro's conversation is cut at the same point, so the agent forgets everything from that message on."
            + ` If the message is not found in Kiro's conversation, the next message starts a new one${earlier ? ", and what was said before goes with it as a file" : ""}.`
            : `The next message starts a new conversation${earlier ? ", and what was said before that message goes with it as a file" : ""}.`
            + (plan.reason ? ` ${plan.reason}` : "");

    const also = controller.host.goBackNote?.(ref.index);

    controller.post({ type: "goBackInfo", prompt: ref, ...(text !== undefined ? { text } : {}), files, about: also ? `${about} ${also}` : about });
}

/**
 * Goes back to just before one of the person's messages.
 *
 * 1. The chat as it is is copied to a new chat, "<title> (before going
 *    back)", which keeps the whole conversation - and the runtime's
 *    conversation, untouched.
 * 2. This chat loses that message and everything after it.
 * 3. On Claude, its conversation is cut at the same point, into a new
 *    one this chat carries on from. Anywhere else, or when the cut
 *    cannot be made, the next message starts a new conversation and
 *    takes what was said before with it, as a file.
 * 4. With `restoreFiles`, the files are put back as they were when the
 *    message was sent. Only files in git repositories can be.
 * 5. The message goes back into the compose box - or, with `edited`,
 *    the edited text is sent with the message's files.
 */
export async function goBack(controller: ChatController, ref: PromptRef, restoreFiles: boolean, edited?: string): Promise<void> {

    const workspace = controller.workspace;

    if (!workspace)
        return controller.note("Open a folder first - the session works in the workspace.");

    if (controller.busy)
        return controller.note("Still working - stop the agent first, then go back.");

    // The files the last turn changed are part of what going back puts
    // back, and the chat's file is rewritten below.
    await controller.settled();

    if (controller.busy)
        return controller.note("Still working - stop the agent first, then go back.");

    const found = findPrompt(controller, ref);

    if (!found)
        return controller.note("That message is not in this session any more. Reopen the session and try again.");

    const { events, position, line } = found;

    let plan = await cutPlan(controller, events, position, workspace);
    const changes = restoreFiles ? await changesSince(controller, events, position) : [];

    // The copy first: nothing is cut until the chat as it was is safe.
    const title = controller.title();
    const copyId = newChatId(Date.now());
    const copyTitle = `${title}${BEFORE_GOING_BACK}`;

    if (!controller.writerFor(copyId).rewrite(events))
        return controller.fail("Could not go back: the session could not be copied first. Nothing was changed.");

    // The copy's tool calls open their whole texts too.
    copyToolTexts(controller.events.file, chatEventsPath(controller.host.historyKey(), copyId));

    for (const prefix of [PICK_PREFIX, TOOLSET_PREFIX, APPLIED_PREFIX, CARRY_PREFIX]) {

        const value = controller.host.store.get<unknown>(prefix + controller.chatId);

        if (value !== undefined)
            await controller.host.store.update(prefix + copyId, value);
    }

    await controller.host.store.update(TITLES_KEY, { ...controller.titles(), [copyId]: copyTitle });

    controller.host.copied(controller.chatId, copyId);

    // Nothing talks to the old conversation from this chat again. It
    // is the copy's now.
    await controller.letGo();

    let forked: string | undefined;

    // Who made the copy, for the thread's note.
    const cutBy = plan.how === "kiro" ? "Kiro" : "Claude";

    if (plan.how === "real") {

        const made = await forkClaudeConversation(plan.sessionId, workspace, plan.upTo, title);

        if ("sessionId" in made)
            forked = made.sessionId;
        else
            plan = { how: "fresh", reason: made.reason };

    } else if (plan.how === "kiro") {

        // After `letGo`: the chat's own Kiro has stopped, and this one
        // reads the session from disk.
        const made = await cutKiroConversation(plan.provider, plan.sessionId, workspace, plan.prompts, controller.settingsFolder);

        if (made.kind === "forked")
            forked = made.sessionId;
        else
            plan = made.kind === "empty" ? { how: "fresh" } : { how: "fresh", reason: made.reason };
    }

    const kept = events.slice(0, position);
    const at = Date.now();

    const mark: RunEvent = forked && plan.how !== "fresh"
        ? {
            kind: "session", ownerId: OWNER, at, sessionId: forked,
            ...(plan.provider ? { provider: plan.provider } : {}),
            ...(plan.model ? { model: plan.model } : {})
        }
        : { kind: "rewound", ownerId: OWNER, at };

    if (!controller.events.rewrite([...withInBox(kept, line), mark]))
        return controller.fail(`Could not go back: this session's file could not be written. It is unchanged, and '${copyTitle}' is a copy of it.`);

    // A new conversation with earlier messages: they go with the next
    // message, as a file - the same one a Handover writes.
    const said = forked ? undefined : await writeCarry(controller, kept, title, workspace);

    if (said)
        await controller.host.store.update(CARRY_PREFIX + controller.chatId, said);
    else
        await controller.host.store.update(CARRY_PREFIX + controller.chatId, undefined);

    const restored = changes.length ? await putBack(controller, changes) : undefined;

    // The thread as it is now.
    controller.post({ type: "clearLog" });
    controller.replay();

    const notes = [
        `Went back to before your message. The session as it was is kept as '${copyTitle}'.`,
        forked
            ? `${cutBy}'s conversation was cut at the same point.`
            : `The next message starts a new conversation${said ? ", and what was said before goes with it as a file" : ""}.`
            + (plan.how === "fresh" && plan.reason ? ` ${plan.reason}` : ""),
        restored
    ].filter((one): one is string => typeof one === "string" && one.length > 0);

    controller.post({ type: "log", stream: "system", text: `${notes.join(" ")}\n`, meta: { kind: "notice" } });

    await controller.host.changed(controller);
    controller.host.renamed();

    // Wakeups the AI set and jobs it started from that message on left
    // with that part. The person's last message kept says how old the
    // rest is.
    const lastKept = currentEvents(kept)
        .filter(event => event.kind === "prompt" && event.ownerId === OWNER && !event.automatic)
        .at(-1)?.at;

    controller.host.wentBack?.(line.at, lastKept);

    const files = (line.attachments ?? []).map(file => ({ path: file.path, ...(file.name ? { name: file.name } : {}) }));

    if (edited !== undefined)
        return sendAndSettle(controller, edited, files.map(file => ({ kind: "path" as const, ...file })));

    controller.post({ type: "refill", text: (line.text ?? "").replace(/\r/g, "").replace(/\n+$/, ""), files });
}

/**
 * Writes what was said before the message gone back to, for the next
 * message to carry - the Handover's own file format. Nothing when
 * nothing was said, or the file could not be written (the next
 * message then starts with no history, and the thread says so).
 */
export async function writeCarry(controller: ChatController, kept: readonly RunEvent[], title: string, workspace: string): Promise<{ path: string; lines: number } | undefined> {

    const shown = currentEvents(kept);

    if (!shown.some(event => event.kind === "prompt" && event.ownerId === OWNER))
        return undefined;

    const at = Date.now();
    const last = shown.reduce<RunEvent | undefined>((found, event) => event.kind === "session" && event.ownerId === OWNER ? event : found, undefined);

    const transcript = handoverTranscript(shown, OWNER, { title, from: last?.provider, model: last?.model, at });
    const file = path.join(controller.host.scratchFolder(workspace), "handovers", `${controller.chatId}-${stamp(at)}.md`);

    try {

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, transcript.text, "utf8");

    } catch (error) {

        controller.fail(`Could not save the earlier messages to ${file}, so the next message starts with none of them. ${(error as Error).message}`);

        return undefined;
    }

    return { path: file, lines: transcript.lines };
}

/**
 * Puts files back as `changesSince` found them before: changed and
 * deleted files get their old content, added ones go to the trash.
 *
 * @returns one sentence for the thread on what was and was not done
 */
export async function putBack(controller: ChatController, changes: readonly TurnChanges[]): Promise<string> {

    const done: string[] = [];
    const failed: string[] = [];

    for (const changed of changes)
        for (const file of changed.files) {

            const name = changes.length > 1 ? `${path.basename(changed.root)}/${file.path}` : file.path;
            const absolute = await ownFile(controller, changed, file.path);

            if (!absolute)
                continue;

            try {

                if (file.status === "added") {

                    if (fs.existsSync(absolute))
                        await controller.host.trash(absolute);

                } else {

                    const content = await contentAt(changed.root, changed.before, file.path);

                    if (content === undefined)
                        throw new Error("its earlier content could not be read");

                    fs.mkdirSync(path.dirname(absolute), { recursive: true });
                    fs.writeFileSync(absolute, content);
                }

                done.push(name);

            } catch (error) {

                failed.push(`${name} (${(error as Error).message})`);
            }
        }

    return [
        done.length ? `Put back ${done.length === 1 ? "1 file" : `${done.length} files`}: ${done.join(", ")}.` : "",
        failed.length ? `Could not put back: ${failed.join(", ")}.` : ""
    ].filter(Boolean).join(" ");
}

/**
 * What the runtime's conversation holds for a message: its text, or for
 * one that was only files, the lines Eesha Code sent with it. Blank text
 * would match any message there, and the cut would be in the wrong place.
 */
export function sentText(event: RunEvent): string {

    const text = event.text ?? "";

    return text.trim() ? text : event.sentWith?.join("\n") ?? text;
}

/** Spaces and line breaks folded to one space - the view's copy of a message and the file's may differ in those. */
export function folded(text: string): string {

    return text.replace(/\s+/g, " ").trim();
}
