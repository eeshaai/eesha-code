import * as fs from "fs";
import * as http from "http";
import * as path from "path";

import { logger } from "../../core/logging/logger";
import { PICK_PREFIX } from "../../chat/ChatController";
import { listChats } from "../../chat/chatHistory";
import { newChatId } from "../../chat/chatRules";
import { dropStart, evalCopyDir, evalDir, evalScratchDir, type EvalVariant, isEvalName, makeCopy, moveAside, readEval, type SavedEval, saveStart, withoutRun, writeEval } from "../evals";
import { evalTasks, taskClosing } from "../evalTasks";
import { chatEventsPath, eventsRoot } from "../../core/events/eventFile";
import { toolTextsFolder } from "../../core/events/toolTexts";
import { EVAL_TEXT_MAX, EVAL_VARIANTS_MAX } from "../protocol";
import { checkFolders } from "../sessions";
import { checkStartPick } from "../workspaces";
import type { EeshaServer } from "../EeshaServer";
import { sendJson } from "./replies";
import { emptyVariants, evalRuntimes, evalStore, evalView, evalWorking, keptMessage, saveVariantPick, sendToVariants } from "./evalRoutes";
import { dropPrompts, send, type ChatEntry } from "./tabChats";

/*
 * Making an evaluation, and adding, removing, retrying or deleting its variants.
 */

/** The longest a variant's mode or effort is. */
export const EVAL_OPTION_LIMIT = 60;

/** What a variant runs on and is sent - everything of it but its name, its session and its copy. */
export type VariantSetup = Pick<EvalVariant, "provider" | "model" | "mode" | "effort" | "extra">;

/**
 * What the page asked a variant to be, checked: a runtime on offer,
 * and one-line values. The name is checked by the caller - a new
 * variant may have none.
 */
export function checkVariantAsk(server: EeshaServer, value: unknown, runtimes: readonly string[]): { ask: VariantSetup & { name?: string } } | { problem: string } {

    const one = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const picked = checkStartPick({ runtime: one.runtime, model: one.model }, runtimes);

    if ("problem" in picked)
        return picked;

    if (!picked.pick.runtime)
        return { problem: "pick a runtime." };

    const line = (asked: unknown, what: string): { value?: string } | { problem: string } => {

        if (asked === undefined || asked === null || asked === "")
            return {};

        return typeof asked === "string" && asked.trim() && asked.length <= EVAL_OPTION_LIMIT && !/[\r\n]/.test(asked)
            ? { value: asked.trim() }
            : { problem: `the ${what} is one line of up to ${EVAL_OPTION_LIMIT} characters.` };
    };

    const mode = line(one.mode, "mode");

    if ("problem" in mode)
        return mode;

    const effort = line(one.effort, "effort");

    if ("problem" in effort)
        return effort;

    if (one.extra !== undefined && (typeof one.extra !== "string" || one.extra.length > EVAL_TEXT_MAX))
        return { problem: `the extra text is up to ${EVAL_TEXT_MAX} characters.` };

    const extra = typeof one.extra === "string" ? one.extra.trim() : "";
    const name = typeof one.name === "string" && one.name.trim() ? one.name.trim() : undefined;

    return {
        ask: {
            ...(name ? { name } : {}),
            provider: picked.pick.runtime,
            ...(picked.pick.model ? { model: picked.pick.model } : {}),
            ...(mode.value ? { mode: mode.value } : {}),
            ...(effort.value ? { effort: effort.value } : {}),
            ...(extra ? { extra } : {})
        }
    };
}

/**
 * Makes an evaluation and sends it: the folder's starting point is
 * saved, each variant gets its own copy and its setup, the message to
 * all is kept, and every variant gets its one message. Everything is
 * typed on the create page; the evaluation's own page only watches.
 * When making it fails, what was made is removed and the name is free
 * again. When only the send fails, the evaluation stays.
 */
export async function evalCreate(server: EeshaServer, response: http.ServerResponse, name: string, body: Record<string, unknown>): Promise<void> {

    // By folder too: on Windows 'Login' and 'login' are one folder.
    if (server.evalsMaking.has(name.toLowerCase()) || readEval(name) || fs.existsSync(evalDir(name)))
        return sendJson(response, 409, { problem: `There is already an evaluation named '${name}'. Open it, or pick another name.` });

    const checked = checkFolders(typeof body.folder === "string" && body.folder ? [body.folder] : []);

    if ("problem" in checked)
        return sendJson(response, 400, checked);

    const folder = checked.folders[0];

    if (!folder)
        return sendJson(response, 400, { problem: "Pick the folder the variants work on." });

    const asked = Array.isArray(body.variants) ? body.variants as unknown[] : [];

    if (!asked.length || asked.length > EVAL_VARIANTS_MAX)
        return sendJson(response, 400, { problem: `Add 1 to ${EVAL_VARIANTS_MAX} variants.` });

    const runtimes = await evalRuntimes(server);
    const variants: (VariantSetup & { name: string })[] = [];

    for (const [index, value] of asked.entries()) {

        const one = checkVariantAsk(server, value, runtimes);

        if ("problem" in one)
            return sendJson(response, 400, { problem: `Variant ${index + 1}: ${one.problem}` });

        // No name given: the evaluation's name and a number.
        const variantName = one.ask.name ?? `${name}-${index + 1}`;

        if (!isEvalName(variantName))
            return sendJson(response, 400, { problem: `Variant ${index + 1}: '${variantName}' is not a name. Use letters, digits, - and _ only, up to 60.` });

        if (variants.some(other => other.name.toLowerCase() === variantName.toLowerCase()))
            return sendJson(response, 400, { problem: `Two variants are named '${variantName}'. Each needs its own name.` });

        variants.push({ ...one.ask, name: variantName });
    }

    // The message to all and its saved task: checked before any copy is made.
    if (body.text !== undefined && typeof body.text !== "string")
        return sendJson(response, 400, { problem: "The common message is text." });

    const text = typeof body.text === "string" ? body.text : "";
    const taskName = typeof body.task === "string" && body.task ? body.task : undefined;
    const task = taskName !== undefined ? evalTasks().tasks.find(one => one.name === taskName) : undefined;

    if (taskName !== undefined && !task)
        return sendJson(response, 400, { problem: `There is no saved task named '${taskName}'. Pick another, or pick none.` });

    // Kept as they are now, so a variant added months later gets these same lines.
    const closing = task ? taskClosing(task.kind) : undefined;

    const empty = emptyVariants(server, text, variants);

    if (empty)
        return sendJson(response, 400, { problem: empty });

    server.evalsMaking.add(name.toLowerCase());

    let start: SavedEval["start"];
    let saved: SavedEval;

    try {

        start = await saveStart(name, folder);

        const createdAt = Date.now();

        // All copies at the same time. Each is waited for, also when one fails, so none is still being written when the folder is removed.
        const copies = await Promise.allSettled(variants.map(one => makeCopy({ folder, ...(start ? { start } : {}) }, evalCopyDir(name, one.name))));
        const failed = copies.find((one): one is PromiseRejectedResult => one.status === "rejected");

        if (failed)
            throw failed.reason;

        const made: EvalVariant[] = variants.map((one, index) => ({
            ...one,
            chatId: newChatId(createdAt + index),
            folder: (copies[index] as PromiseFulfilledResult<string>).value,
            addedAt: createdAt
        }));

        saved = {
            name, folder, createdAt, ...(start ? { start } : {}), variants: made,
            sent: { text, ...(taskName ? { task: taskName } : {}), ...(closing !== undefined ? { closing } : {}), at: createdAt }
        };

        writeEval(saved);

        for (const variant of made)
            await saveVariantPick(server, name, variant);

    } catch (error) {

        logger.warning(`Eesha Code: could not make evaluation ${name}. ${(error as Error).message}`);

        server.evalStores.delete(name);
        fs.rmSync(evalDir(name), { recursive: true, force: true, maxRetries: 3 });

        await dropStart(start);

        return sendJson(response, 500, { problem: `Could not make the evaluation. ${(error as Error).message}` });

    } finally {

        server.evalsMaking.delete(name.toLowerCase());
    }

    server.evalChanged(name);

    // Made: now every variant gets its message. When that does not go, the evaluation stays, and its page has Send to all.
    const sent = await sendToVariants(server, saved, false);

    return sendJson(response, 200, { eval: evalView(server, readEval(name) ?? saved), ...(sent.problem ? { sendProblem: sent.problem } : {}) });
}

/**
 * Adds one variant to an evaluation - the same day, or months later
 * for a new model. In git its copy starts from the commit the
 * evaluation started from, so its numbers sit beside the others'.
 * Outside git it is a copy of the folder as it is today.
 */
export async function evalVariantAdd(server: EeshaServer, response: http.ServerResponse, saved: SavedEval, body: Record<string, unknown>): Promise<void> {

    const name = saved.name;

    if (saved.variants.length >= EVAL_VARIANTS_MAX)
        return sendJson(response, 400, { problem: `An evaluation holds up to ${EVAL_VARIANTS_MAX} variants.` });

    if (server.evalsMaking.has(name.toLowerCase()))
        return sendJson(response, 409, { problem: "This evaluation is being changed right now. Try again in a moment." });

    const one = checkVariantAsk(server, body.variant, await evalRuntimes(server));

    if ("problem" in one)
        return sendJson(response, 400, { problem: `The new variant: ${one.problem}` });

    const taken = (candidate: string) =>
        saved.variants.some(other => other.name.toLowerCase() === candidate.toLowerCase()) || fs.existsSync(evalCopyDir(name, candidate));

    let variantName = one.ask.name;

    if (variantName === undefined) {

        // The evaluation's name and the next number nobody has.
        let number = saved.variants.length + 1;

        while (taken(`${name}-${number}`))
            number++;

        variantName = `${name}-${number}`;
    }

    if (!isEvalName(variantName))
        return sendJson(response, 400, { problem: `'${variantName}' is not a name. Use letters, digits, - and _ only, up to 60.` });

    if (taken(variantName))
        return sendJson(response, 400, { problem: `There is already a variant named '${variantName}'. Each needs its own name.` });

    server.evalsMaking.add(name.toLowerCase());

    const made = variantName;

    try {

        const addedAt = Date.now();

        const variant: EvalVariant = {
            ...one.ask,
            name: made,
            chatId: newChatId(addedAt),
            folder: await makeCopy(saved, evalCopyDir(name, made)),
            addedAt
        };

        // Read again: the pick may have been saved while the copy was made.
        const now = readEval(name) ?? saved;
        const next: SavedEval = { ...now, variants: [...now.variants, variant] };

        writeEval(next);

        await saveVariantPick(server, name, variant);

        server.evalChanged(name);

        return sendJson(response, 200, { eval: evalView(server, next) });

    } catch (error) {

        logger.warning(`Eesha Code: could not add variant ${made} to evaluation ${name}. ${(error as Error).message}`);

        fs.rmSync(evalCopyDir(name, made), { recursive: true, force: true, maxRetries: 3 });

        return sendJson(response, 500, { problem: `Could not make the variant's copy. ${(error as Error).message}` });

    } finally {

        server.evalsMaking.delete(name.toLowerCase());
    }
}

/**
 * Removes one variant: its session ends, then its copy, scratch
 * folder, chat file and saved picks go. Refused while it works, and
 * for the last one - an evaluation always has a variant; delete the
 * evaluation instead. It cannot be brought back.
 */
export async function evalVariantRemove(server: EeshaServer, response: http.ServerResponse, saved: SavedEval, body: Record<string, unknown>): Promise<void> {

    const name = saved.name;
    const variant = saved.variants.find(one => one.name === body.variant);

    if (!variant)
        return sendJson(response, 404, { problem: `There is no variant named '${String(body.variant ?? "")}' in this evaluation.` });

    if (saved.variants.length <= 1)
        return sendJson(response, 400, { problem: "This is the evaluation's only variant. Delete the evaluation instead." });

    if (evalWorking(server, variant.chatId))
        return sendJson(response, 409, { problem: `'${variant.name}' is still working. Stop it, or wait until it has finished, then remove it.` });

    if (server.evalsMaking.has(name.toLowerCase()))
        return sendJson(response, 409, { problem: "This evaluation is being changed right now. Try again in a moment." });

    server.evalsMaking.add(name.toLowerCase());

    try {

        for (const entry of [...server.chats])
            if (entry.controller.chatId === variant.chatId)
                await dropEntry(server, entry);

        server.unseen.delete(variant.chatId);
        server.answers.removeChat(variant.chatId);

        // Out of the list first: when a file cannot be removed, the variant is gone from the page all the same.
        const now = readEval(name) ?? saved;
        const next: SavedEval = { ...now, variants: now.variants.filter(one => one.chatId !== variant.chatId) };

        writeEval(next);

        await evalStore(server, name).update(PICK_PREFIX + variant.chatId, undefined);

        server.evalCounts.delete(name);

        const remove = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };

        try {

            await fs.promises.rm(evalCopyDir(name, variant.name), remove);
            await fs.promises.rm(evalScratchDir(name, variant.name), remove);
            await fs.promises.rm(chatEventsPath(evalDir(name), variant.chatId), { force: true, maxRetries: 5, retryDelay: 200 });
            await fs.promises.rm(toolTextsFolder(chatEventsPath(evalDir(name), variant.chatId)), remove);

        } catch (error) {

            logger.warning(`Eesha Code: removed variant ${variant.name} of ${name}, but not all of its files. ${(error as Error).message}`);
        }

        server.evalChanged(name);

        return sendJson(response, 200, { eval: evalView(server, next) });

    } finally {

        server.evalsMaking.delete(name.toLowerCase());
    }
}

/**
 * Retry: runs one variant again from the start. Its old run is thrown
 * away - its session ends, and its copy, chat, scratch folder and
 * numbers go. It gets a new copy from where the evaluation started, a
 * new chat, and the same message the others got. Its name, setup and
 * own text stay. Refused while it works, and before it had its message
 * (Send to new variants sends that). It cannot be brought back.
 */
export async function evalVariantRetry(server: EeshaServer, response: http.ServerResponse, saved: SavedEval, body: Record<string, unknown>): Promise<void> {

    const name = saved.name;
    const variant = saved.variants.find(one => one.name === body.variant);

    if (!variant)
        return sendJson(response, 404, { problem: `There is no variant named '${String(body.variant ?? "")}' in this evaluation.` });

    if (evalWorking(server, variant.chatId))
        return sendJson(response, 409, { problem: `'${variant.name}' is still working. Stop it, or wait until it has finished, then retry it.` });

    if (variant.ran === undefined && !listChats(evalDir(name)).some(chat => chat.id === variant.chatId))
        return sendJson(response, 400, { problem: `'${variant.name}' has not had its message yet. Send to new variants sends it.` });

    // Checked before the old run is thrown away: the message it is to get again.
    const message = keptMessage(server, saved, [variant]);

    if ("problem" in message)
        return sendJson(response, message.status, { problem: message.problem });

    if (server.evalsMaking.has(name.toLowerCase()))
        return sendJson(response, 409, { problem: "This evaluation is being changed right now. Try again in a moment." });

    server.evalsMaking.add(name.toLowerCase());

    const copy = evalCopyDir(name, variant.name);

    // A name no variant can have - a dot is not allowed in one. The old copy waits there until the new one is made.
    const old = `${copy}.old-${Date.now()}`;

    let retried: EvalVariant;

    try {

        // Its session ends first: its program may hold files in the copy open.
        for (const entry of [...server.chats])
            if (entry.controller.chatId === variant.chatId)
                await dropEntry(server, entry);

        server.unseen.delete(variant.chatId);
        server.answers.removeChat(variant.chatId);

        await moveAside(copy, old);

        try {

            retried = { ...withoutRun(variant), chatId: newChatId(Date.now()), folder: await makeCopy(saved, copy) };

        } catch (error) {

            // The old copy goes back, so the variant stays as it was.
            fs.rmSync(copy, { recursive: true, force: true, maxRetries: 3 });
            await fs.promises.rename(old, copy).catch(() => undefined);

            throw error;
        }

        // Read again: the pick may have been saved while the copy was made.
        const now = readEval(name) ?? saved;

        writeEval({ ...now, variants: now.variants.map(one => one.chatId === variant.chatId ? retried : one) });

        await evalStore(server, name).update(PICK_PREFIX + variant.chatId, undefined);
        await saveVariantPick(server, name, retried);

        server.evalCounts.delete(name);

        // The old run's files. One that cannot be removed now is only left on disk; the variant is new all the same.
        const remove = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };

        try {

            await fs.promises.rm(old, remove);
            await fs.promises.rm(evalScratchDir(name, variant.name), remove);
            await fs.promises.rm(chatEventsPath(evalDir(name), variant.chatId), { force: true, maxRetries: 5, retryDelay: 200 });
            await fs.promises.rm(toolTextsFolder(chatEventsPath(evalDir(name), variant.chatId)), remove);

        } catch (error) {

            logger.warning(`Eesha Code: retried variant ${variant.name} of ${name}, but not all of its old files were removed. ${(error as Error).message}`);
        }

    } catch (error) {

        logger.warning(`Eesha Code: could not retry variant ${variant.name} of ${name}. ${(error as Error).message}`);

        return sendJson(response, 500, { problem: `Could not retry '${variant.name}'. ${(error as Error).message}` });

    } finally {

        server.evalsMaking.delete(name.toLowerCase());
    }

    server.evalChanged(name);

    // Its one message, as the others got it. When it does not go, the variant waits for Send to new variants.
    const sent = await sendToVariants(server, readEval(name) ?? saved, true, retried.chatId);

    return sendJson(response, 200, { eval: evalView(server, readEval(name) ?? saved), ...(sent.problem ? { sendProblem: sent.problem } : {}) });
}

/** Lets a kept chat go now, and waits until its session has ended. A tab showing it is told the chat is gone. */
export async function dropEntry(server: EeshaServer, entry: ChatEntry): Promise<void> {

    const tab = entry.tab;

    if (tab) {

        entry.controller.detach(tab.surface);
        entry.tab = undefined;
        tab.chat = undefined;
        tab.surface = undefined;

        dropPrompts(server, tab);
        send(server, tab, { type: "eesha.unknownChat", chatId: entry.controller.chatId });
    }

    clearTimeout(entry.idle);

    server.chats.delete(entry);

    await entry.controller.close().catch(error =>
        logger.warning(`Eesha Code: could not close session ${entry.controller.chatId}. ${(error as Error).message}`));
}

/**
 * Deletes an evaluation: its variants' sessions end, then their
 * copies, chats and saved values go, and the starting commit's name
 * is taken out of the source repository. The source folder's files
 * and branches are not touched.
 */
export async function evalDelete(server: EeshaServer, response: http.ServerResponse, saved: SavedEval): Promise<void> {

    const name = saved.name;

    if (saved.variants.some(variant => evalWorking(server, variant.chatId)))
        return sendJson(response, 409, { problem: "A variant is still working. Stop it, or wait until it has finished its turn, then delete." });

    if (server.evalsMaking.has(name.toLowerCase()))
        return sendJson(response, 409, { problem: "This evaluation is being changed right now. Try again in a moment." });

    server.evalsMaking.add(name.toLowerCase());

    try {

        for (const variant of saved.variants) {

            for (const entry of [...server.chats])
                if (entry.controller.chatId === variant.chatId)
                    await dropEntry(server, entry);

            server.unseen.delete(variant.chatId);
            server.answers.removeChat(variant.chatId);
        }

        server.evalStores.delete(name);
        server.evalCounts.delete(name);

        const remove = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };

        // The copies first: when one cannot be removed, the evaluation is still listed and Delete can be pressed again.
        await fs.promises.rm(path.join(evalDir(name), "copies"), remove);
        await fs.promises.rm(eventsRoot(evalDir(name)), remove);
        await fs.promises.rm(evalDir(name), remove);

        await dropStart(saved.start);

    } catch (error) {

        logger.warning(`Eesha Code: could not delete evaluation ${name}. ${(error as Error).message}`);

        return sendJson(response, 500, { problem: `Could not delete everything. ${(error as Error).message} Close any program that has a file of the copies open, then press Delete again.` });

    } finally {

        server.evalsMaking.delete(name.toLowerCase());
    }

    server.evalChanged(name);

    return sendJson(response, 200, { ok: true });
}
