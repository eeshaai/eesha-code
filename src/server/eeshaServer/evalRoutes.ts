import * as fs from "fs";
import * as http from "http";

import { providerIds } from "../../chat/aiChoice";
import { PICK_PREFIX } from "../../chat/ChatController";
import { listChats } from "../../chat/chatHistory";
import { serverAiEnv } from "../ServerChatHost";
import { evalCopyDir, evalDir, evalNames, evalStateFile, type EvalVariant, isEvalName, readEval, type SavedEval, variantMessage, writeEval } from "../evals";
import { copyChanges, folderBytes, turnReportsOfFile } from "../evalReport";
import { evalTasks, evalTasksDir, findingInFolder, taskClosing } from "../evalTasks";
import { runtimeVersion } from "../runtimeVersion";
import { FileStore } from "../fileStore";
import { chatEventsPath, eventsRoot } from "../../core/events/eventFile";
import { API, EVAL_TEXT_MAX, type EvalFileChange, type EvalReport, type EvalRow, type EvalVariantReport, type EvalView } from "../protocol";
import type { EeshaServer } from "../EeshaServer";
import { sendJson } from "./replies";
import { evalCreate, evalDelete, evalVariantAdd, evalVariantRemove, evalVariantRetry } from "./evalVariants";
import { entryFor, waitForTab } from "./tabChats";

/*
 * The evaluation page: list, view, send, stop, report and pick.
 */

/** An evaluation counted: each variant's changed files and copy size, by name, and the whole size. */
export interface EvalCount {

    variants: Map<string, { files?: EvalFileChange[]; filesProblem?: string; bytes: number }>;

    bytes: number;

    /** What the count was made from - see `countKey`. The same key: the count still holds. */
    key: string;
}

/** One evaluation's own saved values - its variants' runtime and model picks. */
export function evalStore(server: EeshaServer, name: string): FileStore {

    let store = server.evalStores.get(name);

    if (!store) {

        store = new FileStore(evalStateFile(name));
        server.evalStores.set(name, store);
    }

    return store;
}

export function evalWorking(server: EeshaServer, chatId: string): boolean {

    return [...server.chats].some(entry => entry.controller.chatId === chatId && entry.controller.working);
}

export function evalView(server: EeshaServer, saved: SavedEval): EvalView {

    // A chat file with a message in it, or its send written down: that variant was started - as the send counts it.
    const started = new Set(listChats(evalDir(saved.name)).map(chat => chat.id));

    return {
        name: saved.name,
        folder: saved.folder,
        createdAt: saved.createdAt,
        ...(saved.start ? { commit: saved.start.commit.slice(0, 7) } : {}),
        variants: saved.variants.map(variant => ({
            name: variant.name,
            chatId: variant.chatId,
            runtime: variant.provider,
            ...(variant.model ? { model: variant.model } : {}),
            ...(variant.mode ? { mode: variant.mode } : {}),
            ...(variant.effort ? { effort: variant.effort } : {}),
            ...(variant.extra ? { extra: variant.extra } : {}),
            ...(variant.ran?.version ? { version: variant.ran.version } : {}),
            addedAt: variant.addedAt,
            started: started.has(variant.chatId) || variant.ran !== undefined,
            working: evalWorking(server, variant.chatId)
        })),
        ...(saved.sent ? { sent: saved.sent } : {}),
        ...(saved.pick ? { pick: saved.pick } : {})
    };
}

/** The Evaluator page's requests. Every one is refused while the `evals` flag is off. */
export async function evalApi(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    if (!server.evals)
        return sendJson(response, 403, { problem: "The Evaluator is turned off. Turn on the 'evals' flag in Settings, under Features." });

    if (route === API.evalList) {

        const evals: EvalRow[] = evalNames().flatMap(name => {

            const saved = readEval(name);

            return saved ? [{ name, folder: saved.folder, createdAt: saved.createdAt, variants: saved.variants.length }] : [];
        });

        return sendJson(response, 200, { evals });
    }

    if (route === API.evalTasks)
        return sendJson(response, 200, { ...evalTasks(), folder: evalTasksDir() });

    const name = body.name;

    if (!isEvalName(name))
        return sendJson(response, 400, { problem: "A name is letters, digits, - and _ only, up to 60, and starts with a letter or digit." });

    if (route === API.evalGet) {

        const saved = readEval(name);

        return sendJson(response, 200, saved ? { eval: evalView(server, saved) } : {});
    }

    if (route === API.evalCreate)
        return evalCreate(server, response, name, body);

    const saved = readEval(name);

    if (!saved)
        return sendJson(response, 404, { problem: `There is no evaluation named '${name}'.` });

    switch (route) {

        case API.evalSend:
            return evalSend(server, response, saved, body);

        case API.evalVariantAdd:
            return evalVariantAdd(server, response, saved, body);

        case API.evalStop:
            return evalStop(server, response, saved, body);

        case API.evalReport:
            return evalReport(server, response, saved);

        case API.evalPick:
            return evalPick(server, response, saved, body);

        case API.evalVariantRemove:
            return evalVariantRemove(server, response, saved, body);

        case API.evalVariantRetry:
            return evalVariantRetry(server, response, saved, body);

        case API.evalDelete:
            return evalDelete(server, response, saved);
    }

    return sendJson(response, 404, { problem: "Not found." });
}

/** Send to all, or Send to new variants: the kept message - nothing is typed on the evaluation's page. */
export async function evalSend(server: EeshaServer, response: http.ServerResponse, saved: SavedEval, body: Record<string, unknown>): Promise<void> {

    const sent = await sendToVariants(server, saved, body.onlyNew === true);

    return sent.problem ? sendJson(response, sent.status, { problem: sent.problem }) : sendJson(response, 200, { ok: true });
}

/** Says which variants would get nothing: no common message, and no text of their own. */
export function emptyVariants(server: EeshaServer, text: string, variants: readonly Pick<EvalVariant, "name" | "extra">[]): string | undefined {

    const empty = variants.filter(variant => !variantMessage(text, variant));

    if (!empty.length)
        return undefined;

    return empty.length === variants.length
        ? "Type a common message, or a text of its own for every variant."
        : `Nothing to send to ${empty.map(variant => variant.name).join(", ")}: type a common message, or a text of ${empty.length === 1 ? "its" : "their"} own.`;
}

/**
 * What each of `targets` is sent: the message kept with the
 * evaluation, the variant's own text under it, and a saved task's
 * closing lines last of all. A problem when the saved task's file is
 * gone and its lines were never kept, or a variant would get nothing.
 */
export function keptMessage(server: EeshaServer, saved: SavedEval, targets: readonly EvalVariant[]): { closing: string | undefined; messageOf: (variant: EvalVariant) => string } | { problem: string; status: number } {

    const typed = saved.sent?.text ?? "";
    const taskName = saved.sent?.task;

    // A find or fix task's closing lines, which ask for the findings in one form: as they were when the
    // evaluation was made. An older evaluation kept only the task's name: its lines are read from the task now.
    let closing = saved.sent?.closing;

    if (closing === undefined && taskName !== undefined) {

        const task = evalTasks().tasks.find(one => one.name === taskName);

        if (!task)
            return { status: 400, problem: `The saved task '${taskName}' is not there any more. Put its file back in ${evalTasksDir()}.` };

        closing = taskClosing(task.kind);
    }

    const empty = emptyVariants(server, typed, targets);

    if (empty)
        return { status: 400, problem: empty };

    return {
        closing,
        messageOf: variant => {

            const joined = variantMessage(typed, variant);

            return closing ? `${joined}\n\n${closing}` : joined;
        }
    };
}

/**
 * Sends each variant its one message: the kept message to all, with
 * the variant's own text under it (either may be empty, not both). All
 * start at the same moment, or none.
 *
 * A variant gets one message, ever - a second one would spoil the
 * comparison. Without `onlyNew` it goes only while no variant got one:
 * right after the evaluation is made, or with Send to all when that
 * send did not go. `onlyNew` (Send to new variants) sends to the
 * variants that never got one - added later - so they get exactly
 * what the others got.
 *
 * Each runtime's version is written down first, so the report can
 * say months later what each variant ran on.
 *
 * `onlyChat`: only to that one variant, when it has not had its
 * message - Retry, after its old run was thrown away. Other new
 * variants are left for Send to new variants.
 */
export async function sendToVariants(server: EeshaServer, saved: SavedEval, onlyNew: boolean, onlyChat?: string): Promise<{ problem?: string; status: number }> {

    const name = saved.name;

    // Its send was written down, a chat file with a message in it, or a turn running: that variant got its message.
    // The send is written down before the message goes, so a second press a moment later is refused.
    const started = new Set(listChats(evalDir(name)).map(chat => chat.id));
    const done = (variant: EvalVariant) => variant.ran !== undefined || started.has(variant.chatId) || evalWorking(server, variant.chatId);

    if (!onlyNew && saved.variants.some(done))
        return { status: 409, problem: "Each variant gets one message, and some already got theirs. Use Send to new variants for the ones that did not." };

    const targets = saved.variants.filter(variant => !done(variant) && (onlyChat === undefined || variant.chatId === onlyChat));

    if (!targets.length)
        return { status: 400, problem: onlyChat === undefined ? "Every variant already got its message. Add a variant first." : "This variant already got its message." };

    // The message kept with the evaluation. One made before the message was typed at create may have none yet.
    const typed = saved.sent?.text ?? "";
    const taskName = saved.sent?.task;
    const message = keptMessage(server, saved, targets);

    if ("problem" in message)
        return message;

    const { closing, messageOf } = message;

    if (server.evalsMaking.has(name.toLowerCase()))
        return { status: 409, problem: "This evaluation is being changed right now. Try again in a moment." };

    const entries = targets.map(variant => entryFor(server, variant.chatId));

    if (entries.some(entry => entry === undefined))
        return { status: 500, problem: "One of the variants could not be opened - see the server's log." };

    server.evalsMaking.add(name.toLowerCase());

    try {

        // Asked before the turns start: asking a runtime starts its program, which must not run beside the turns being timed.
        const providers = [...new Set(targets.map(variant => variant.provider))];
        const versions = new Map(await Promise.all(providers.map(async provider => [provider, await runtimeVersion(provider)] as const)));

        const at = Date.now();
        const now = readEval(name) ?? saved;
        const sentNow = targets.map(variant => variant.chatId);

        writeEval({
            ...now,
            // Kept even when empty: the top box then stays empty and locked, as it was sent.
            ...(now.sent ? {} : { sent: { text: typed, ...(taskName ? { task: taskName } : {}), ...(closing !== undefined ? { closing } : {}), at } }),
            variants: now.variants.map(variant => {

                if (!sentNow.includes(variant.chatId))
                    return variant;

                const version = versions.get(variant.provider);

                return { ...variant, ran: { at, ...(version ? { version } : {}) } };
            })
        });

        for (const [index, entry] of entries.entries()) {

            // With no frame showing it yet, it is let go once idle - like a chat whose tab closed.
            if (!entry!.tab)
                waitForTab(server, entry!);

            entry!.controller.receive({ type: "send", text: messageOf(targets[index]!) });
        }

    } finally {

        server.evalsMaking.delete(name.toLowerCase());
    }

    server.evalChanged(name);

    return { status: 200 };
}

/** A variant's runtime, model, mode and effort, saved as its chat's pick - the chat runs on it. */
export async function saveVariantPick(server: EeshaServer, name: string, variant: EvalVariant): Promise<void> {

    await evalStore(server, name).update(PICK_PREFIX + variant.chatId, {
        provider: variant.provider,
        ...(variant.model ? { model: variant.model } : {}),
        ...(variant.mode ? { mode: variant.mode } : {}),
        ...(variant.effort ? { effort: variant.effort } : {})
    });
}

export function evalRuntimes(server: EeshaServer): Promise<string[]> {

    return providerIds(serverAiEnv(text => server.toAll({ type: "eesha.note", text })));
}

/** Stop in a variant's column head: its turn ends, as Stop ends a turn in a session. */
export function evalStop(server: EeshaServer, response: http.ServerResponse, saved: SavedEval, body: Record<string, unknown>): void {

    const variant = saved.variants.find(one => one.name === body.variant);

    if (!variant)
        return sendJson(response, 404, { problem: `There is no variant named '${typeof body.variant === "string" ? body.variant : ""}' in this evaluation.` });

    const entry = [...server.chats].find(one => one.controller.chatId === variant.chatId);

    if (!entry || !entry.controller.working)
        return sendJson(response, 400, { problem: `'${variant.name}' is not working.` });

    void entry.controller.receive({ type: "cancel" });

    return sendJson(response, 200, { ok: true });
}

/**
 * Every variant's numbers, read off its chat file and its copy. The
 * changed files and sizes are counted only while no variant works:
 * counting reads every file of every copy, and would slow the
 * variants being timed. Meanwhile the last count is shown. Once all
 * are done, the last count is shown again until a turn ran since, or
 * a variant was added or removed.
 */
export async function evalReport(server: EeshaServer, response: http.ServerResponse, saved: SavedEval): Promise<void> {

    const paused = saved.variants.some(variant => evalWorking(server, variant.chatId));
    const kept = server.evalCounts.get(saved.name);
    const key = countKey(server, saved);
    const counts = paused || kept?.key === key ? kept : await countEval(server, saved, key);

    const variants: EvalVariantReport[] = saved.variants.map(variant => {

        const counted = counts?.variants.get(variant.name);

        return {
            name: variant.name,
            turns: turnReportsOfFile(chatEventsPath(evalDir(saved.name), variant.chatId), evalWorking(server, variant.chatId))
                .map(turn => turn.findings ? { ...turn, findings: turn.findings.map(finding => findingInFolder(finding, variant.folder)) } : turn),
            ...(counted?.files ? { files: counted.files } : {}),
            ...(counted?.filesProblem ? { filesProblem: counted.filesProblem } : {}),
            bytes: counted?.bytes ?? 0
        };
    });

    const report: EvalReport = { name: saved.name, variants, bytes: counts?.bytes ?? 0, ...(paused ? { paused: true } : {}) };

    return sendJson(response, 200, { report });
}

/**
 * What a count depends on: the variants, and when each one's chat file
 * last changed. A turn writes to its chat file, so a count is made
 * again after a turn ran. A copy changed by hand outside a turn is not
 * seen until then.
 */
export function countKey(server: EeshaServer, saved: SavedEval): string {

    return saved.variants.map(variant => {

        let changed = 0;

        try {

            changed = fs.statSync(chatEventsPath(evalDir(saved.name), variant.chatId)).mtimeMs;

        } catch {

            // No message yet: no chat file.
        }

        return `${variant.name}:${changed}`;

    }).join("|");
}

/** Counts each copy's changed files and size, and the whole evaluation's size - each folder once - and keeps the count. */
export async function countEval(server: EeshaServer, saved: SavedEval, key: string): Promise<EvalCount> {

    const start = saved.start;
    const variants = new Map<string, { files?: EvalFileChange[]; filesProblem?: string; bytes: number }>();

    for (const variant of saved.variants) {

        const copy = evalCopyDir(saved.name, variant.name);

        let files: EvalFileChange[] | undefined;
        let filesProblem: string | undefined;

        if (start)
            try {

                files = await copyChanges(copy, start.commit);

            } catch (error) {

                filesProblem = (error as Error).message;
            }

        variants.set(variant.name, { ...(files ? { files } : {}), ...(filesProblem ? { filesProblem } : {}), bytes: await folderBytes(copy) });
    }

    const copies = [...variants.values()].reduce((sum, one) => sum + one.bytes, 0);

    // The copies are counted above; the rest of the folder, and the chats, here.
    const counted = {
        variants,
        bytes: copies + await folderBytes(evalDir(saved.name), ["copies"]) + await folderBytes(eventsRoot(evalDir(saved.name))),
        key
    };

    server.evalCounts.set(saved.name, counted);

    return counted;
}

/** The person's own pick and note. With neither, the pick is taken away. */
export function evalPick(server: EeshaServer, response: http.ServerResponse, saved: SavedEval, body: Record<string, unknown>): void {

    const variant = typeof body.variant === "string" && body.variant ? body.variant : undefined;

    if (variant !== undefined && !saved.variants.some(one => one.name === variant))
        return sendJson(response, 400, { problem: `There is no variant named '${variant}' in this evaluation.` });

    if (body.note !== undefined && (typeof body.note !== "string" || body.note.length > EVAL_TEXT_MAX))
        return sendJson(response, 400, { problem: `The note is up to ${EVAL_TEXT_MAX} characters.` });

    const note = typeof body.note === "string" ? body.note.trim() : "";
    const { pick: _old, ...rest } = saved;

    void _old;

    const next: SavedEval = variant !== undefined || note
        ? { ...rest, pick: { ...(variant !== undefined ? { variant } : {}), note, at: Date.now() } }
        : rest;

    writeEval(next);

    server.evalChanged(saved.name);

    return sendJson(response, 200, { eval: evalView(server, next) });
}
