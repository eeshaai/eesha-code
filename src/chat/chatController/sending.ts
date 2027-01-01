import * as path from "path";

import { EnvService } from "../../core/env/envService";
import { currentEvents, lastSession, UNSENT_KIND } from "../../core/events/runEvents";
import { logger } from "../../core/logging/logger";
import { goBackPrompt } from "../../sdd/phase/handover";
import type { PluginHost } from "../../core/plugins/PluginHost";
import { type CallResult, runCall, type SessionCall, type SessionHost } from "../../sdd/phase/runPhase";
import type { SentToolSelection } from "../../shared/chatMessages";
import type { SentFile } from "../../shared/composeFiles";
import type { LogAttachment } from "../../core/models/run";
import { type PhaseOwner, TURN_FAILED } from "../chatHost";
import { resolveSentFiles } from "../sentFiles";
import { typedMessageIn, withSentFiles } from "../typedMessage";
import { APPLIED_PREFIX, CARRY_PREFIX, OWNER, PICK_PREFIX, type ChatController } from "../ChatController";
import { applyToolset, modelOf, pickOf, postAiChoice, postCommands, providerOf } from "./aiPick";
import { carryOf } from "./handover";
import { postChanges, snapshotsBefore } from "./fileChanges";
import { takeBack } from "./takeBack";

/*
 * Sending a message: running the turn, calling the agent, and ending the turn.
 */

/**
 * The message with one line for each ">" path in it, under it - see
 * `ChatHost.pathReferences`. `sentWith`: those lines, which the
 * thread shows under the message as typed. A path that could not be read is
 * said in the log; the message goes anyway.
 */
export async function withPathLines(controller: ChatController, message: string): Promise<{ prompt: string; sentWith?: string[] }> {

    if (!/(^|\s)>\S/.test(message))
        return { prompt: message };

    try {

        const { lines, note } = await controller.host.pathReferences(message);

        if (note)
            controller.post({ type: "log", text: `${note}\n`, stream: "system" });

        if (!lines.length)
            return { prompt: message };

        return {
            prompt: `${message}\n\n${lines.join("\n")}`,
            sentWith: lines
        };

    } catch (error) {

        controller.post({ type: "log", text: `The > paths could not be read, so the message went without them. ${(error as Error).message}\n`, stream: "system" });

        return { prompt: message };
    }
}

/**
 * One message from the compose box.
 *
 * Into the turn in flight when there is one. Otherwise a new turn on
 * this chat's conversation, carried on the way a phase's is (see
 * `SddSpecPanel.continueSession`): always on the runtime it started
 * on - only the Handover button moves it - where the same model
 * carries on and a new model reopens the conversation on it.
 *
 * `fresh` is a Handover's first message (see {@link handover}): sent
 * as it is into a new session on the chat's pick, which the Handover
 * has just set. No files, and nothing carried on.
 */
/**
 * A message from the compose box: {@link send}, then `unsent` to the
 * view when no prompt line was posted while it ran. The view drew
 * the typed text as "Sending…" the moment it was sent; without this
 * a message that never went (no folder, still starting, a failed
 * send, a runtime that would not start) would say "Sending…" for
 * good. Every way it fails ends the same way: no prompt line.
 *
 * The message is also kept in the chat's file (see {@link keepUnsent}),
 * so it is still there when the thread is drawn again.
 */
export async function sendAndSettle(controller: ChatController, text: string, files: SentFile[] | undefined, tools?: SentToolSelection): Promise<void> {

    const before = controller.promptsPosted;
    const at = Date.now();
    const sent: { attachments?: LogAttachment[] } = {};

    try {

        await send(controller, text, files, tools, false, undefined, sent);

    } finally {

        if (controller.promptsPosted === before) {

            const attachments = sent.attachments?.length ? { attachments: sent.attachments } : {};

            keepUnsent(controller, { text: `${text}\n`, at, ...attachments });

            controller.post({ type: "unsent", text, at, ...attachments });

        } else
            controller.host.typedIn?.();
    }
}

/**
 * Writes a message that never went into the chat's file, where it was
 * sent: above the error that says why, as the thread shows it.
 *
 * Not for a chat that is over: its file may be deleted already.
 */
function keepUnsent(controller: ChatController, message: { text: string; at: number; attachments?: LogAttachment[] }): void {

    if (controller.closed)
        return;

    const line = { kind: UNSENT_KIND, ownerId: OWNER, stream: "stdout" as const, ...message };
    const events = controller.events.read();

    // Not above the file's own first line.
    const after = events.findIndex(event => event.kind !== "open" && event.at >= message.at);

    if (after < 0)
        controller.events.log(line);
    else
        controller.events.rewrite([...events.slice(0, after), line, ...events.slice(after)]);

    // A new chat is listed from now on, named by this message.
    controller.host.renamed();
}

/**
 * Goes to the agent with a message that is only files. Without it the
 * agent got the files and no words from the person, and Kiro answered
 * that no image had come.
 */
export const FILES_ONLY_LINE = "The user sent the attached files with no text. Look at them.";

export async function send(controller: ChatController, 
        text: string,
        files: SentFile[] | undefined,
        tools?: SentToolSelection,
        fresh = false,
        automatic?: { line: string; file?: string },
        went?: { attachments?: LogAttachment[] }): Promise<void> {

    const workspace = controller.workspace;

    if (!workspace)
        return controller.note("Open a folder first - the session works in the workspace.");

    // The runtime is busy writing its summary. The message stays in the
    // thread as "Not sent" (see `sendAndSettle`).
    if (controller.compacting)
        return controller.note("Compacting the conversation - send your message once it is done.");

    // Eesha Code's own message has no files, and nothing is waited
    // for before its turn starts: `wake` reads `busy` right after.
    const sent = automatic
        ? { attachments: [], folders: [] as string[], note: undefined }
        : await resolveSentFiles([...files ?? []], workspace, path.join(controller.host.scratchFolder(workspace), "attachments"), true);

    // Its files, for a message that never goes - see `sendAndSettle`.
    if (went)
        went.attachments = sent.attachments;

    // ">" paths (connectors): one line each goes to the
    // agent under the message. The thread shows the message as typed.
    // Not in Eesha Code's own message: nobody typed its ">" lines.
    const withPaths = automatic ? { prompt: text } as { prompt: string; sentWith?: string[] } : await withPathLines(controller, text);

    // A folder added to the context goes the same way: its path, as a
    // line under the message. It is not a folder of the session.
    // So do the chat's background jobs running and wakeups waiting,
    // under a message the person sends: the AI knows of them even
    // after its conversation was compacted, and can stop what the
    // message makes useless.
    const out = automatic ? undefined : controller.host.backgroundOut?.();
    // A message that is only files gets a line saying so.
    const under = [
        ...(!text.trim() && sent.attachments.length ? [FILES_ONLY_LINE] : []),
        ...sent.folders.map(folder => `Folder in context: ${folder}`),
        ...(out ? [out] : [])
    ];
    const prompt = under.length
        ? [withPaths.prompt, under.join("\n")].filter(part => part.trim()).join("\n\n")
        : withPaths.prompt;
    const sentWith = under.length ? [...(withPaths.sentWith ?? []), ...under] : withPaths.sentWith;

    if (sent.note)
        controller.post({ type: "log", text: `${sent.note}\n`, stream: "system" });

    let last = lastSession(controller.events.read(), OWNER);

    while (controller.busy) {

        // Eesha Code's own message waits for the turn to end - see `wake`.
        if (automatic)
            return;

        // Read again each time: the turn may have opened a new one.
        last = lastSession(controller.events.read(), OWNER);

        const session = last ? controller.host.sessions().get(last.sessionId) : undefined;

        // The first turn, before its conversation has an id.
        if (!session)
            return controller.note("Still starting - send it again in a moment.");

        // The runtime is not working on a turn: the turn failed or
        // ended, and only its end is left here. Sent into it, the
        // message reached the runtime with nothing listening, and its
        // answer was never shown. It waits for that end instead, then
        // starts a turn of its own, with its files.
        if (session.status !== "working") {

            await controller.idle();

            // Its tab was closed meanwhile: the chat is over.
            if (controller.closed)
                return;

            // The conversation the turn that ended left, to carry on.
            last = lastSession(controller.events.read(), OWNER);

            continue;
        }

        // `@name` pulls in a `manual` steering file for this message.
        const typed = withSentFiles(await typedMessageIn(text, controller.host.folders(), controller.settingsFolder, prompt), sent.attachments);

        try {

            await session.send(typed.message);

        } catch (error) {

            return controller.note(`Could not send the message: ${(error as Error).message}`);
        }

        if (typed.note)
            controller.post({ type: "log", text: `${typed.note}\n`, stream: "system" });

        // It reached the running turn.
        controller.host.personSent?.(text);

        return controller.post({
            type: "log", text: `${text}\n`, stream: "stdout",
            meta: {
                kind: "prompt",
                ...(typed.attachments.length ? { attachments: typed.attachments } : {}),
                ...(sentWith ? { sentWith } : {})
            }
        });
    }

    // Its worktree was finished: it can be read, not sent to.
    const closed = controller.host.closed?.();

    if (closed)
        return controller.note(closed);

    // A phase chat: SDD says which AI it runs on and what the turn
    // carries, and may hold it back while another phase runs.
    const owner = controller.host.owner?.();
    const refused = owner?.refuse();

    if (refused)
        return controller.note(refused);

    // The person's message starts a turn. Before it, so nothing waits
    // between the busy check and the turn's start - see `wake`.
    if (!automatic)
        controller.host.personSent?.(text);

    await runTurn(controller, {

        begun: () => owner?.started(() => controller.stop(), automatic !== undefined),

        run: async turn => {

            // Never worth holding the message back for: without the copy,
            // "What changed" only compares against an older one.
            await owner?.keepBaseline().catch(error =>
                logger.warning(`Chat: the phase document was not put aside before the turn. ${(error as Error).message}`));

            // A phase chat runs on the spec's AI, on the runtime it is
            // held to: the one it started on, or the one a Handover just
            // picked. The pickers do not choose it.
            let { ai } = owner
                ? { ai: await owner.ai(fresh ? pickOf(controller, controller.chatId) : last?.provider ? { provider: last.provider } : undefined) }
                : await controller.resolveAi();

            // A started chat stays on the runtime it started on, whatever
            // the settings' default says now - only the Handover button
            // moves it.
            if (!owner && !fresh && last?.provider && providerOf(ai.args) !== last.provider) {

                await controller.host.store.update(
                    PICK_PREFIX + controller.chatId, { provider: last.provider, ...(last.model ? { model: last.model } : {}) });

                ({ ai } = await controller.resolveAi());

                void postAiChoice(controller);

                // Held and still elsewhere: its runtime is no longer in
                // `ai.providers`. Never a silent move.
                if (providerOf(ai.args) !== last.provider)
                    throw new Error(`This session runs on ${last.provider}, which ai.providers no longer lists. Use Handover to move it to another runtime, or start a new session.`);
            }

            const provider = providerOf(ai.args);

            // The host may hold the turn back until the person has chosen
            // something - see `ChatHost.beforeTurn`.
            const held = await controller.host.beforeTurn?.(provider);

            if (held)
                throw new Error(held);

            // Its session may send a new command list, read again at the end.
            turn.runtime = provider;
            const model = modelOf(ai.args);

            // The tools and standing instructions are the chat's own. A
            // phase chat runs as SDD runs the phase: the spec's AI as it
            // is, with neither.
            const key = owner ? undefined : await applyToolset(controller, ai, provider, tools);
            const applied = controller.host.store.get<string>(APPLIED_PREFIX + controller.chatId);

            // A Handover start has already let the old session go, and
            // carries nothing on: neither of these applies to it.
            const modelChanged = !fresh && last !== undefined && last.model !== undefined && (model ?? "auto") !== last.model;

            // Tools and servers are fixed when a session starts, so a new
            // pick reopens the conversation the way a new model does.
            const toolsChanged = key !== undefined && !fresh && last !== undefined && !modelChanged && applied !== undefined && applied !== key;

            if (last && (modelChanged || toolsChanged)) {

                // Nothing will talk to the held session again: it is
                // reopened on the new model or tools - `ai@1` carries a
                // held session on as it is.
                if (controller.host.sessions().get(last.sessionId))
                    try {

                        await controller.host.sessions().end(last.sessionId);

                    } catch (error) {

                        logger.warning(`Chat: could not stop session ${last.sessionId}. ${(error as Error).message}`);
                    }

                controller.post({
                    type: "log", stream: "system",
                    text: modelChanged
                        ? `Model changed from ${last.model} to ${model ?? "auto"} - reopening the conversation.\n`
                        : "Tools or MCP servers changed - reopening the conversation with them.\n"
                });
            }

            // After going back on a runtime that could not cut its
            // conversation: this message starts a new one, so what was
            // said before goes with it as a file. The thread shows only
            // what was typed. See `goBack`.
            const carry = !fresh && !last ? carryOf(controller, controller.chatId) : undefined;

            // So the message's own line can be told from earlier ones.
            const promptsBefore = controller.promptsPosted;

            const called = await callAgent(controller,
                {
                    session: OWNER,
                    prompt: carry
                        ? goBackPrompt(currentEvents(controller.events.read()), OWNER, { path: shownPath(workspace, carry.path), lines: carry.lines }, prompt)
                        : prompt,
                    ...(carry || prompt !== text ? { shown: text } : {}),
                    attachments: [],
                    ...(sent.attachments.length ? { sentFiles: sent.attachments } : {}),

                    // Only sent on a non-verbatim call, which this never
                    // is: a chat is named by its first message.
                    title: "chat",

                    ai,
                    keep: true,

                    // An evaluation's variant runs with nobody to answer it.
                    interactive: controller.host.unattended?.() !== true,

                    // As typed. A Handover start is sent as written too.
                    verbatim: true,

                    // Nobody typed it: its "@" words pull in no steering file.
                    ...(automatic ? { automatic: true } : {}),
                    ...(last && !fresh ? { continueSession: last.sessionId } : {}),

                    // A phase chat's: the files it may not write, the plan it ticks.
                    ...(owner ? await owner.extras() : {})
                },
                { workspace, provider, model, plugins: plugins(controller, owner), sentWith, ...(automatic ? { automatic } : {}) });

            if (called.opened && key !== undefined)
                await controller.host.store.update(APPLIED_PREFIX + controller.chatId, key);

            // The new conversation has it now.
            if (carry && called.opened)
                await controller.host.store.update(CARRY_PREFIX + controller.chatId, undefined);

            if (!called.result.success && !controller.cancelRequested) {

                // A typed message the agent did nothing with goes back
                // into the box, out of the thread, with the reason in a
                // notice. Not one nobody typed, or one with no box to
                // go back to.
                const said = failureText(controller, called.result, called.problem, "The message did not go through");

                const back = !automatic
                    && !called.result.timedOut
                    && controller.host.unattended?.() !== true
                    && controller.promptsPosted > promptsBefore
                    && takeBack(controller, said);

                if (back)
                    logger.error(`Chat: ${said}`);
                else
                    sayFailure(controller, called, "The message did not go through");
            }

            return called.result.success;
        },

        // The spec reads the phase's document again. After the turn
        // is over, so a phase started from it finds the chat free.
        ended: owner
            ? succeeded => owner.ended(succeeded).catch(error =>
                logger.warning(`Chat: the spec could not finish the turn's end. ${(error as Error).message}`))
            : undefined
    });
}

/**
 * A turn SDD hands this chat: the first message of a phase, a Revise,
 * or a wave of Implementation. It runs like a typed turn - the same
 * steps (see `runTurn`) - only the call is SDD's: the phase's prompt
 * with its title, its documents, the document it must write and the
 * files it may not. `check` says why the turn failed when the plugin
 * said it went well but the phase did not (see `RunPhaseInput.via`);
 * it is said in the thread. The owner's `started` and `ended` are not
 * called: SDD waits for this itself.
 *
 * Refused, with nothing done, while another turn runs - see `working`.
 */
export async function runOwned(controller: ChatController, call: SessionCall, check: (result: CallResult) => string | undefined = () => undefined): Promise<CallResult> {

    const workspace = controller.workspace;

    if (!workspace || controller.busy)
        return { success: false };

    const provider = providerOf(call.ai.args);
    const model = modelOf(call.ai.args);

    // Stays a failure when the turn throws before it is known.
    let result: CallResult = { success: false };

    await runTurn(controller, {

        runtime: provider,

        run: async () => {

            // Held after the turn, as every turn of a chat is.
            const called = await callAgent(controller,
                { ...call, session: OWNER, keep: true },
                { workspace, provider, model, plugins: plugins(controller, controller.host.owner?.()) });

            const missing = check(called.result);

            result = called.result;

            const succeeded = result.success && !missing;

            if (!succeeded && !controller.cancelRequested) {

                if (missing)
                    controller.fail(missing);
                else
                    sayFailure(controller, called, "The phase did not complete");
            }

            return succeeded;
        }
    });

    return result;
}

/**
 * The steps every turn of this chat takes, whether the person typed
 * it or SDD handed it, so a change to them reaches both:
 *
 * 1. Busy on, then `begun`.
 * 2. Each watched repository's working tree is put aside, so what the
 *    turn changed can be listed, diffed and undone - see
 *    `turnSnapshot.ts`.
 * 3. `run`, which answers whether the turn went well. A throw is said
 *    in the thread and counts as a failed turn.
 * 4. The turn's end, however it went - see `endTurn` - then `ended`.
 *
 * `runtime`: the one the turn runs on, when it is known before `run`
 * starts. `run` sets `turn.runtime` once it knows.
 */
export async function runTurn(controller: ChatController, steps: {
        runtime?: string;
        begun?(): void;
        run(turn: { runtime?: string }): Promise<boolean>;
        ended?(succeeded: boolean): Promise<void>;
    }): Promise<void> {

    controller.busy = true;
    controller.cancelRequested = false;
    controller.stopAt = undefined;
    controller.toolsRan = false;
    controller.doing = undefined;
    controller.turnSince = Date.now();
    controller.turnFrom = controller.promptCount();
    controller.postBusy();

    steps.begun?.();

    const turn = { runtime: steps.runtime };

    let before: { root: string; tree: string }[] = [];
    let succeeded = false;

    // Ends the waits before the agent is called: on a large repository
    // they take minutes, and Stop did nothing until they were over.
    const stopped = new Promise<void>(resolve => { controller.stops.add(resolve); });

    try {

        // The last turn's files are listed first: what this turn
        // changes must not be counted as that turn's.
        if (controller.settling)
            controller.setDoing("listing the last turn's changed files");

        await Promise.race([controller.settled(), stopped]);

        if (controller.cancelRequested)
            return;

        controller.setDoing("taking a snapshot of your files");

        const snapping = Date.now();
        const taking = snapshotsBefore(controller);
        const taken = await Promise.race([taking, stopped]);

        if (!taken || controller.cancelRequested) {

            // Git is still working on it. The next turn waits for it, so
            // two snapshots never run at once.
            const left = taking.then(() => undefined, () => undefined);

            controller.settling = left;

            void left.then(() => {

                if (controller.settling === left)
                    controller.settling = undefined;
            });

            return;
        }

        before = taken;

        // It runs before the message is sent, so its time shows nowhere
        // else: on a large repository it is most of the wait.
        if (before.length)
            controller.post({ type: "log", stream: "system", text: `Snapshot before the turn took ${seconds(Date.now() - snapping)}.\n` });

        // Until the message's own line - see `sessionHost`.
        controller.setDoing("starting the session");

        succeeded = await steps.run(turn);

    } catch (error) {

        controller.fail((error as Error).message);

    } finally {

        await endTurn(controller, before, turn.runtime, succeeded);

        await steps.ended?.(succeeded);

        // Last, once the spec too has heard: a job's end that came
        // while this turn ran is sent now, not on the next retry.
        controller.host.turnOver?.();
    }
}

/**
 * One call to the agent from this chat, with this chat's ids, file and
 * view (see `sessionHost`). The conversation is written down the
 * moment the plugin opens it, or from the result when the plugin never
 * said. `opened`: a conversation was opened, either way. `problem`:
 * the last error line the plugin printed - the turn's reason when it
 * fails. `sentWith`, `automatic`: see `sessionHost`.
 */
export async function callAgent(controller: ChatController, 
        call: SessionCall,
        where: {
            workspace: string; provider: string; model: string | undefined; plugins: PluginHost;
            sentWith?: string[]; automatic?: { line: string; file?: string };
        }): Promise<{ result: CallResult; opened: boolean; problem?: string; said: string[] }> {

    const { workspace, provider, model } = where;

    // So the write below does not repeat what `onSession` did.
    let recorded: string | undefined;
    let problem: string | undefined;
    const said: string[] = [];

    const result = await runCall(
        call,
        sessionHost(controller, workspace, provider, model, {
            recorded: id => { recorded = id; },
            problem: line => { problem = line; },
            said: line => { said.push(line); },
            ...(where.sentWith ? { sentWith: where.sentWith } : {}),
            ...(where.automatic ? { automatic: where.automatic } : {})
        }),
        where.plugins);

    if (result.sessionId && result.sessionId !== recorded)
        controller.events.session(OWNER, result.sessionId, provider, model);

    return { result, opened: Boolean(result.sessionId || recorded), problem, said };
}

/**
 * Says in the thread that a turn did not go well - see
 * {@link failureText}. Only in the log when the runtime's own error
 * line in the thread already gives the same reason: two red lines
 * saying the same thing read as two failures.
 */
export function sayFailure(controller: ChatController, called: { result: CallResult; problem?: string; said: readonly string[] }, what: string): void {

    const text = failureText(controller, called.result, called.problem, what);
    const reason = called.problem?.replace(/^The agent could not finish:\s*/, "").trim();

    if (!called.result.timedOut && reason && called.said.some(line => sameReason(line, reason))) {

        logger.error(`Chat: ${text}`);

        return;
    }

    controller.fail(text);
}

/** Whether an error line and a turn's reason say the same thing - one may carry a little more around it. */
function sameReason(line: string, reason: string): boolean {

    const shown = line.trim();

    return shown.length > 0 && (shown === reason || shown.includes(reason) || reason.includes(shown));
}

/**
 * What the thread says about a turn that did not go well. `what`: the
 * thing that did not happen - "The message did not go through", "The
 * phase did not complete".
 */
export function failureText(controller: ChatController, result: CallResult, problem: string | undefined, what: string): string {

    if (result.timedOut)
        return "The turn hit its time limit and was stopped.";

    return problem
        ? `${what}. ${problem.replace(/^The agent could not finish:\s*/, "")}`
        : `${what}, and the runtime gave no reason. ${controller.host.logPlace} has the full log.`;
}

/**
 * Where a turn runs and who hears from it: this chat's ids, its file
 * and its view. `recorded` hears the session id the moment the plugin
 * opens it; `problem` hears the last error line - the plugin host
 * writes the plugin's own reason last. `sentWith`: the ">" path lines
 * that go under the message - see `withPathLines`. `automatic`: the
 * message is Eesha Code's own, and its line says so - see `wake`.
 */
export function sessionHost(controller: ChatController, 
        workspace: string,
        provider: string,
        model: string | undefined,
        hear: { recorded(id: string): void; problem(line: string): void; said?(line: string): void; sentWith?: string[]; automatic?: { line: string; file?: string } }): SessionHost {

    return {
        specId: `chat:${controller.chatId}`,
        workspace,
        runId: `chat:${controller.chatId}`,
        processEnv: EnvService.machine(),
        onOutput: (line, stream, meta) => {

            // The thread draws no log lines, so the reason goes into
            // the failure it shows.
            if (stream === "stderr" && !meta?.kind && line.trim())
                hear.problem(line.trim());

            // An error the thread draws - see `sayFailure`.
            if (meta?.kind === "error")
                hear.said?.(line);

            controller.post({
                type: "log", text: line, stream,
                meta: meta?.kind === "prompt" && (hear.sentWith || hear.automatic)
                    ? {
                        ...meta,
                        ...(hear.sentWith ? { sentWith: hear.sentWith } : {}),
                        ...(hear.automatic ? { automatic: hear.automatic.line, ...(hear.automatic.file ? { detail: hear.automatic.file } : {}) } : {})
                    }
                    : meta
            });

            // The message is on its way: the status line reads the log
            // from here on.
            if (meta?.kind === "prompt") {

                controller.turnSince = undefined;
                controller.setDoing(undefined);
            }
        },
        onSession: id => {

            hear.recorded(id);
            controller.events.session(OWNER, id, provider, model);
        },
        registerKill: kill => { controller.stops.add(kill); },
        isCancelled: () => controller.cancelRequested
    };
}

/** The plugins a turn runs with: a phase chat's are the spec's. */
export function plugins(controller: ChatController, owner: PhaseOwner | undefined): PluginHost {

    return owner ? owner.plugins() : controller.host.plugins();
}

/**
 * The end of every turn, however it went: the files it changed, busy
 * off, the host told. `runtime`: the one it ran on, whose session may
 * have sent a new command list.
 */
export async function endTurn(controller: ChatController, before: readonly { root: string; tree: string }[], runtime: string | undefined, succeeded: boolean): Promise<void> {

    // An evaluation's variant: a turn that failed is written down, so
    // the Evaluator's report does not compare it with the finished
    // ones. A stopped turn was written down already, by `stop`. Not
    // drawn in the thread.
    if (controller.host.unattended?.() === true && !controller.cancelRequested && !succeeded)
        controller.post({ type: "log", stream: "system", text: "The turn failed.\n", meta: { kind: TURN_FAILED } });

    // Read now: a message that waited for this turn's end starts the
    // next turn below, and that one clears the flag.
    const stopped = controller.cancelRequested;

    if (stopped && controller.stopAt !== undefined) {

        const took = `The turn ended ${seconds(Date.now() - controller.stopAt)} after Stop.`;

        controller.post({ type: "log", stream: "system", text: `${took}\n` });
        logger.info(`Chat ${controller.chatId}: ${took}`);
    }

    // The turn is over: "Working" goes off now, so Retry shows and a
    // new message starts a turn of its own. Not after the files are
    // listed - on a large repository that takes minutes, and the chat
    // said "Working" all that time after a turn that had failed.
    controller.busy = false;
    controller.doing = undefined;
    controller.turnSince = undefined;
    controller.turnFrom = undefined;
    controller.stops.clear();
    controller.asking.clear();

    // Our own question tool's cards stay: the call is over with the turn,
    // so an answer from now on goes as the person's next message.
    // They stay on the waiting list, so the chat still reads as waiting.
    for (const ask of controller.toolAsks.values()) {

        delete ask.settle;
        controller.asking.set(ask.open.askId, ask.open);
    }
    controller.postBusy();
    controller.turnEnded();

    // Whatever the turn's outcome: a turn stopped halfway can
    // still have written half the files. The next turn, and anything
    // that reads or swaps the chat's file, waits for this - see
    // `ChatController.settled`.
    const listingFrom = Date.now();

    // A turn that ran no tool changed no file: the agent only wrote.
    // Listing would only read the whole repository again for nothing.
    const listing = before.length && controller.toolsRan
        ? postChanges(controller, before)
            .then(() => controller.post({ type: "log", stream: "system", text: `Listing the files the turn changed took ${seconds(Date.now() - listingFrom)}.\n` }))
            .catch(error =>
                logger.warning(`Chat: could not list the files the turn changed. ${(error as Error).message}`))
        : undefined;

    if (listing) {

        controller.settling = listing;

        void listing.then(() => {

            if (controller.settling === listing)
                controller.settling = undefined;
        });
    }

    // A runtime's first session sends its command list: the box
    // has it from this turn on, not only from the next chat.
    if (runtime)
        void postCommands(controller, runtime);

    // Its tab closed while the turn ran: the session it opened
    // may only have been recorded after the close let go.
    if (controller.closed)
        await controller.letGo();
    else
        await controller.host.changed(controller);

    // After `changed`, so a name the runtime just gave the chat
    // is the one the notice shows. Not for a turn the person
    // stopped: they pressed Stop, and know.
    if (!stopped)
        controller.host.notify(controller, { kind: "ended", outcome: succeeded ? "done" : "failed" });

    await listing;
}

/** Milliseconds as seconds with one decimal: "12.3s". */
function seconds(ms: number): string {

    return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * A file's path as the agent is told it: relative to the working folder
 * when it is inside it - every runtime reads there without asking - and
 * full otherwise.
 */
export function shownPath(workspace: string, file: string): string {

    const relative = path.relative(workspace, file);

    return relative && !relative.startsWith("..") && !path.isAbsolute(relative)
        ? relative.split(path.sep).join("/")
        : file;
}
