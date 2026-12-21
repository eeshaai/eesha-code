import * as fs from "fs";
import * as path from "path";
import type { DiscoveredSpec } from "../../discovery/discover";
import { isIdea, isTerminal } from "../../model/style";
import { hasContent } from "../../../core/loader/hasContent";
import { runPhase } from "../../phase/runPhase";
import { attachmentsToSend, recordSent, sha1Of } from "../../phase/resend";
import { blockedBy } from "../../view/openQuestionGate";
import type { AgentAttachment } from "../../../core/agent";
import { modelOf, providerOf } from "../aiArgs";
import type { SddController } from "../SddController";
import { current, refreshDocument, send } from "./documents";
import { stages } from "./stages";
import { run } from "./messages";
import { fail, note, post, postSessionRuns, postSpent } from "./posting";
import { heldChat, keepBaseline, newChat, phaseRequest } from "./phaseChats";

/*
 * Starting and stopping a phase: from the panel's buttons, or for a caller that is not the spec's own page.
 */

/**
 * Starts a phase for a caller that is not the spec's own page - the
 * widget over a phase chat. Answers the chat the phase runs in as
 * soon as that chat is made, or why the phase did not start. The
 * phase itself runs on after the answer, as after Start on the page.
 *
 * The page refuses a press over open questions by itself (see
 * `openQuestionGate.ts`). This caller has no page, so the same check
 * is made here. Only a drafting phase starts this way: nothing runs
 * the Idea, and the implementation starts from the plan, by wave.
 *
 * Made with no page and refused: this instance lets go of itself,
 * as it does when a phase ends with no page.
 */
export async function startPhase(controller: SddController, stageId: string, note?: string, revise = false): Promise<{ chatId: string } | { problem: string }> {

    const working = () => ({ problem: `${controller.specName} is still working on ${controller.busyStage ?? "another phase"}. Wait for it, or stop it on the spec.` });

    const refuse = (problem: string) => {

        if (!controller.surface && !controller.busy && !controller.gone)
            controller.teardown();

        return { problem };
    };

    if (controller.busy)
        return working();

    let blocked: string | undefined;

    try {

        const found = await current(controller);

        if (!found)
            return refuse(`'${controller.specName}' is no longer under the spec root.`);

        const stage = found.spec.state?.stages.find(one => one.stage.id === stageId)?.stage;

        if (!stage)
            return refuse(`'${controller.specName}' has no phase '${stageId}'.`);

        if (isIdea(stage) || isTerminal(stage))
            return refuse(`${stage.label} does not start from here. Open the spec to work on it.`);

        const summary = (await found.core.listStyles()).find(one => one.id === found.spec.detection.style);

        blocked = blockedBy(
            await stages(controller, found.core, found.spec, summary?.blockOnOpenQuestions !== false, summary?.presets, summary?.ai, summary?.scope, summary?.native),
            stageId,
            file => path.basename(file));

    } catch (error) {

        return refuse((error as Error).message);
    }

    if (blocked)
        return refuse(blocked);

    // Another start got in while the spec was read.
    if (controller.busy)
        return working();

    return new Promise(resolve => {

        const asked: NonNullable<SddController["startAsked"]> = { stageId, answer: chatId => resolve({ chatId }) };

        controller.startAsked = asked;

        // `run` ends when the phase does. Its chat is made long before
        // that - see `post`. Ending with the start still asked means
        // no chat was made, and `asked.problem` says why.
        void run(controller, stageId, revise, note)
            .catch(error => { asked.problem ??= (error as Error).message; })
            .finally(() => {

                if (controller.startAsked !== asked)
                    return;

                controller.startAsked = undefined;
                resolve({ problem: asked.problem ?? `${stageId} did not start.` });
            });
    });
}

/**
 * Stops the phase in flight - the panel's own Stop control. The panel closing does not reach this; see `detach`.
 *
 * Cooperative flag first, stops second: the flag answers the
 * plugin's `isCancelled` checks, and the stops reach the agent
 * directly - the plugin's cancel handlers (its AbortController) and
 * any process kill, whichever registered. Nothing to await - the
 * running `runPhase` call unwinds through its own finally, which is
 * what clears the busy state.
 */
export function stopPhase(controller: SddController): void {

    if (!controller.busy)
        return;

    controller.cancelRequested = true;

    // Plans kept from earlier stops are dropped. The chats this Stop
    // stops are kept again below, so Resume carries on from here.
    controller.waves.forgetStoppedPlans();

    for (const stop of [...controller.phaseStops])
        try {

            stop();

        } catch {

            // One stop throwing must not keep the others from
            // firing - and must never take the panel down.
        }

    // Lanes of waves: a wave's chat has its turn stopped here, and no
    // further wave starts. The chat stays: any message typed into it
    // carries the plan on from where it stopped - see `stranded`.
    if (controller.waves.hasLanes()) {

        // Chats only: a command or workflow already started carries
        // on in its own terminal or run panel.
        const open = controller.waves.openChatLanes();

        const queued = controller.waves.queuedLanes();

        open.forEach((lane, index) => {

            const chatId = lane.chatId!;
            const chat = controller.host.phaseChat(chatId);

            if (chat?.working)
                chat.stop();

            // The queued lanes go with the first chat only, so
            // resuming two stopped chats does not queue them twice.
            controller.waves.keepStoppedPlan(chatId, { lane, queued: index === 0 ? queued : [] });
        });

        note(controller,
            open.length
                ? `Stopped - the ${open.length === 1 ? "chat's agent is" : `${open.length} chats' agents are`} stopped and no further wave will start. Press Resume in the chat, or send it a message, to carry on from where it stopped.`
                : "Stopped - no further wave will start.",
            controller.waves.firstLaneStage());
        controller.waves.endLanes();

        return;
    }

    note(controller, "Stopping - the phase's agent is being shut down.", controller.busyStage);
}

/**
 * The text a phase's first draft was started with, for a Start pressed
 * again before its document is there: the first try failed or was
 * stopped. Without it the agent would not know what the spec is about -
 * a Kiro spec's description is written down nowhere else. Text typed
 * with the new start is used instead of it.
 *
 * Read from the spec's history file, so it is still there after Eesha
 * Code was restarted.
 */
function firstNote(controller: SddController, spec: DiscoveredSpec, stageId: string): { note: string; first: true } | undefined {

    if (!spec.state?.stages.find(one => one.stage.id === stageId)?.missing.length)
        return undefined;

    const note = controller.events.read()
        .filter(event => event.kind === "start" && event.ownerId === stageId && event.first)
        .at(-1)?.text?.trim();

    return note ? { note, first: true } : undefined;
}

/**
 * Runs one phase - Start and Revise, from the buttons.
 *
 * Not the compose box. A typed message is always a turn on a
 * conversation that already exists (see `sendMessage`), so it goes
 * through `continueSession` and never through here. A phase is
 * started by its own button and by nothing else, which is what
 * makes "this phase has a session" the same fact as "this phase has
 * been started".
 */
export async function launch(controller: SddController, 
        stageId: string,
        start: { revision?: { note: string; first?: boolean }; files?: AgentAttachment[] }): Promise<void> {

    if (controller.busy)
        return note(controller, `Already working - ${stageId} was not started.`, stageId);

    // Set before the first await, so a second click that is already
    // in the queue finds it - the same guard `implement` documents.
    // Two presses of Start are two agents handed the same phase in
    // the same repository, and the second is never what anybody
    // meant.
    controller.busy = true;
    controller.busyStage = stageId;
    controller.cancelRequested = false;

    try {

        const found = await current(controller);

        if (!found)
            return fail(controller, `'${controller.specName}' is no longer under the spec root.`, stageId);

        post(controller, { type: "busy", stageId });

        // Put the document this phase is about to rewrite aside
        // *first*. A moment later the old text is gone, and the only
        // baseline left would be the draft the reader is already
        // looking at - which answers nothing about what changed.
        await keepBaseline(controller, found, stageId);

        const revision = start.revision ?? firstNote(controller, found.spec, stageId);

        const request = await phaseRequest(controller, found, stageId, revision);
        const provider = providerOf(request.ai.args);
        const model = modelOf(request.ai.args);

        // Read before this attempt records anything of its own, so
        // it answers "was there already a conversation" rather than
        // "is there one now". The phase's chat carries it on only
        // when the conversation it holds was opened by the runtime
        // about to be used: a session id belongs to whoever issued
        // it, so a spec drafted on Claude and revised with
        // `provider: ghcp` gets a new chat rather than hand Copilot
        // an id it has never seen.
        const held = heldChat(controller, stageId);
        const continuing = held?.session && (held.session.provider === undefined || held.session.provider === provider)
            ? held.session.sessionId
            : undefined;

        // A marker, not a deletion: the file is append-only and
        // rewriting it to cut a section out is the one operation
        // that could lose the rest. Written only for a genuine
        // restart - no conversation to carry on, so what this phase
        // wrote last time stops being the current draft. A revise
        // that continues the same conversation is not a restart: the
        // agent still has every earlier turn, and cutting the view
        // here would hide forty of them behind the one line about to
        // be sent.
        if (!continuing)
            controller.events.control("restart", stageId);

        // A fresh start is a new chat: a clean session for each run of
        // a phase. A Revise that carries the conversation on stays in
        // the chat it was in.
        const chat = continuing ? held!.chat : await newChat(controller, stageId, request.stage.label);

        if (!chat)
            return fail(controller, `The ${stageId} session could not be made.`, stageId);

        // The revise note rides on the record, so the sessions pane
        // can name this run by what the person asked for.
        const note = revision?.note.trim();

        controller.events.control("start", stageId, {
            ...(note ? { text: note } : {}),
            ...(note && revision?.first ? { first: true as const } : {}),
            chatId: chat.chatId
        });

        // The page goes to the chat the phase runs in.
        post(controller, { type: "phaseChat", stageId, chatId: chat.chatId });

        if (!continuing)
            postSessionRuns(controller);

        // The view's own copy of this stage's conversation, wiped to
        // match a genuine restart - `sessionOpened` below reconciles
        // state mid-run via `send()`, which must not also imply "a
        // phase started" or every run would clear itself out from
        // under its own first reply. Left alone on a continue: the
        // conversation on screen is still the true one, and a
        // reopened panel would show all of it right back anyway.
        if (!continuing) {

            post(controller, { type: "clearLog", stageId });

            // The lines just wiped still count towards what the
            // phase has cost - see `postSpent`.
            postSpent(controller, controller.events.read(), stageId);
        }

        // A continued conversation already holds every file it was
        // sent - only the ones that changed since go again. See
        // `attachmentsToSend`.
        const fingerprint = sha1Of(file => fs.readFileSync(file));
        const attachments = attachmentsToSend(continuing, request.attachments, fingerprint);

        // Taken now, so the documents are fingerprinted as they were
        // sent, not as the agent leaves them.
        const sentPrints = new Map(request.attachments.map(one => [one.path, fingerprint(one.path)] as const));

        // The panel's Stop stops the chat's turn.
        controller.phaseStops.add(() => chat.stop());

        const outcome = await runPhase(
            {
                request: attachments.length === request.attachments.length
                    ? request
                    : { ...request, attachments },
                workspace: controller.workspace,
                keep: true,
                continueSession: continuing,
                ...(start.files?.length ? { sentFiles: start.files } : {}),

                // A person is at this spec, so a question the agent
                // asks has someone to wait for - the phase's chat
                // shows it and takes the answer. Only a spec run says
                // this; a workflow run stays unattended.
                interactive: true,

                // In the phase's chat, which writes the conversation
                // down, draws it, and keeps its own stop and session id.
                via: (call, check) => chat.runOwned(call, check)
            },
            // `resolve`, not `join`: a target is repository-relative
            // when specs live in the repository and absolute when the
            // settings name a root elsewhere. `resolve` takes the
            // absolute one as-is and anchors the other, where `join`
            // would glue them into a path that exists nowhere.
            // `hasContent`, not `existsSync`: a phase that left a
            // zero-byte document did not produce it.
            target => hasContent(path.resolve(controller.workspace, target)));

        // Recorded whether or not the phase succeeded, since the
        // conversation behind a failure is the one most worth
        // reopening. The chat has it in its own file; the spec's
        // file keeps it so a later Revise can tell whether to carry
        // it on.
        if (outcome.sessionId) {

            recordSent(outcome.sessionId, request.attachments, file => sentPrints.get(file));
            controller.events.session(stageId, outcome.sessionId, provider, model);
        }

        // The reason travels with the record, not only in a toast
        // that closes and a log line nothing writes down - a
        // reopened panel could otherwise see a `start` with no
        // explanation for why there was never an `end` worth having.
        controller.events.control(
            "end", stageId,
            { status: outcome.success ? "success" : "failed", ...(outcome.message ? { text: outcome.message } : {}) });

        if (!outcome.success)
            fail(controller, outcome.message ?? "The phase did not complete.", stageId);

    } catch (error) {

        // The phase threw rather than returning, so nothing above
        // wrote its ending. A phase with a `start` and no `end` is a
        // phase that died, which is worth being able to see - but
        // "died" is what an unfinished file already says, and saying
        // it explicitly is better than leaving a reader to infer it.
        controller.events.control("end", stageId, { status: "failed", text: (error as Error).message });

        fail(controller, (error as Error).message, stageId);

    } finally {

        controller.busy = false;
        controller.busyStage = undefined;
        controller.phaseStops.clear();
        post(controller, { type: "busy" });

        // Attached: redraw for whoever is looking at it. Not: the
        // tab that was here closed mid-phase (see `detach`),
        // which held this instance open only for this moment - now
        // that the phase is done, there is nothing left to watch.
        if (controller.surface) {

            await send(controller);
            await refreshDocument(controller, stageId);

        } else
            controller.teardown();
    }
}
