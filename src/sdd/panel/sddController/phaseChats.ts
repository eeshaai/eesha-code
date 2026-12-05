import * as os from "os";
import * as path from "path";
import { DiscoveredSpec } from "../../discovery/discover";
import type { HandedTask } from "../../phase/assemble";
import { SddCore } from "../../SddCore";
import { snapshot } from "../reviewStore";
import { endChatTask, reopenChatTask, taskSessions } from "../taskSessions";
import { RunEvent, currentChat, currentEvents, lastSession, lineFrom, sessionRuns } from "../../../core/events/runEvents";
import { profileDirectory } from "../../../core/loader/profilePaths";
import { AiPick } from "../../config/sddConfig";
import type { PhaseOwner } from "../../../chat/chatHost";
import type { PhaseChat } from "../sddHost";
import { providerOf } from "../aiArgs";
import type { SddController } from "../SddController";
import { stages } from "./stages";
import { current, refreshDocument, send } from "./documents";
import { post, postSpent } from "./posting";

/*
 * The chats a phase runs in: SDD's side of a phase chat, the request a phase runs with, and putting a conversation back on screen.
 */

/**
 * A fresh core every time, so a settings or style edit is in
 * effect on the next phase without reopening the panel.
 *
 * @param aiPick only for a phase whose conversation is already on
 * another runtime than the files say - see `heldPick`. Otherwise
 * style.yml and settings.json decide.
 */
export async function freshCore(controller: SddController, aiPick?: AiPick): Promise<SddCore> {

    return SddCore.create({
        workspace: controller.workspace,
        resources: controller.host.resources,
        home: os.homedir(),
        profile: profileDirectory()
    }, { aiPick });
}

/**
 * The pick a phase's conversation holds it to: the runtime and model
 * it was opened on. A started phase stays there whatever style.yml
 * and settings.json say now - only Handover or New Session moves it.
 * Nothing for a phase with no
 * conversation.
 *
 * @param now the runtime the phase would run on with no hold.
 */
export function heldPick(controller: SddController, stageId: string, now: string, events: readonly RunEvent[] = controller.events.read()): AiPick | undefined {

    const last = lastSession(events, stageId);

    if (!last?.provider || last.provider === now)
        return undefined;

    return { provider: last.provider, ...(last.model ? { model: last.model } : {}) };
}

/**
 * The chat of the phase's current run, and the conversation it holds.
 * Nothing when the run has no chat - a fresh phase, a run from before
 * phase chats were sessions, or a chat deleted since.
 */
export function heldChat(controller: SddController, phase: string): { chat: PhaseChat; session?: { sessionId: string; provider?: string; model?: string } } | undefined {

    const chatId = currentChat(controller.events.read(), phase);
    const chat = chatId ? controller.host.phaseChat(chatId) : undefined;

    return chat ? { chat, session: chat.held() } : undefined;
}

/**
 * Copies `stageId`'s document aside, so "What changed" compares the
 * next draft against it. Before every turn that may rewrite it: a
 * phase's Start and Revise, and a message typed into its chat.
 *
 * `false`: this wants the artifact paths and nothing else, and
 * reading every document for questions nobody is going to look at is
 * a file read per stage for nothing.
 */
export async function keepBaseline(controller: SddController, found: { core: SddCore; spec: DiscoveredSpec }, stageId: string): Promise<void> {

    for (const stage of await stages(controller, found.core, found.spec, false))
        if (stage.name === stageId && stage.artifact && stage.exists)
            snapshot(found.spec.folder, controller.workspace, stage.artifact);
}

/**
 * A new chat for a run of `phase`, named after the spec and the
 * phase, numbered from its second run on.
 */
export async function newChat(controller: SddController, phase: string, label: string): Promise<PhaseChat | undefined> {

    const runs = sessionRuns(controller.events.read()).filter(run => run.ownerId === phase).length;
    const chatId = await controller.host.newPhaseChat(phase, `${controller.specName} · ${label}${runs ? ` #${runs + 1}` : ""}`);

    return controller.host.phaseChat(chatId);
}

/**
 * SDD's side of a phase chat (see `PhaseOwner`), asked on every turn
 * the person types there. The turn runs on the phase's AI, carries
 * the phase's write block, and holds the spec busy - so no other
 * phase starts under it - until it ends, when the phase's document
 * is read again.
 *
 * Made by the server for a spec no tab shows, too. Such an instance
 * lets go of itself once the turn ends.
 *
 * A wave chat - `implement@wave:2` - runs on the implementation
 * phase's AI and can tick the plan's boxes. A plan stopped at it
 * (Stop, or a box left unticked) carries on once its turn ends.
 */
export function phaseOwner(controller: SddController, chatId: string, phase: string): PhaseOwner {

    // The stage the chat's phase is: a wave chat's is the part before `@`.
    const at = phase.indexOf("@");
    const stage = at < 0 ? phase : phase.slice(0, at);
    const wave = at >= 0;

    // The task ids a wave chat was handed, from its record.
    const handed = () => {

        // The newest record of the chat: one chat holds every wave of the phase.
        const record = [...taskSessions(controller.host.store, controller.specName)].reverse().find(entry => entry.chatId === chatId);

        return record?.tasks ?? (record ? [record.task] : []);
    };

    const request = async (pick?: AiPick) => {

        const found = await current(controller);

        if (!found)
            throw new Error(`'${controller.specName}' is no longer under the spec root.`);

        // A wave chat's phase is the implementation phase, whose
        // prompt lists the tasks the chat was handed.
        const tasks = wave ? controller.waves.handedTasks(found.spec, handed()) : undefined;

        const asked = await phaseRequest(controller, found, stage, undefined, tasks);

        // The chat is held to a runtime: the spec's AI as it is when
        // it is on that runtime, else the spec's AI built for it.
        if (!pick || (providerOf(asked.ai.args) === pick.provider && !pick.model))
            return asked;

        const moved = await (await freshCore(controller, pick)).phase(found.spec, stage, undefined, tasks);

        if (providerOf(moved.ai.args) !== pick.provider)
            throw new Error(`${pick.provider} is not listed in ai.providers, so this chat cannot run on it. Use Handover to move it to another runtime.`);

        return moved;
    };

    return {
        plugins: () => controller.host.plugins(),

        ai: async pick => (await request(pick)).ai,

        extras: async () => {

            const asked = await request();
            const refuse = asked.refuseWrites?.length
                ? { refuseWrites: asked.refuseWrites.map(file => path.resolve(controller.workspace, file)) }
                : {};

            if (!wave)
                return refuse;

            // A wave chat ticks its boxes through `task_done`, and gets
            // the steering files its tasks' `Files:` lines match.
            const found = await current(controller);

            return { ...refuse, ...(found ? controller.waves.turnFiles(found.spec, handed()) : {}) };
        },

        refuse: () => controller.busy
            ? `Still working on ${controller.busyStage ?? "another phase"} of ${controller.specName} - wait for it, or stop it on the spec.`
            : undefined,

        resumable: () => wave && controller.waves.isStoppedAt(chatId),

        started: (stop, automatic) => {

            // The plan stopped at this wave chat: it is put back, so
            // the plan carries on once this turn ticks the boxes. Not
            // for a message Eesha Code sent itself (a wakeup, a
            // background job's end): the person stopped the plan, and
            // only they carry it on.
            const stopped = wave && !automatic ? controller.waves.stoppedPlanAt(chatId) : undefined;

            if (stopped && !controller.waves.hasLanes()) {

                controller.waves.putBackStoppedPlan(chatId, stopped);
                controller.waves.postLanes();
            }

            if (wave)
                void reopenChatTask(controller.host.store, controller.specName, chatId);

            controller.busy = true;
            controller.busyStage = stage;
            controller.cancelRequested = false;
            controller.phaseStops.add(stop);
            post(controller, { type: "busy", stageId: stage });
        },

        // A wave chat works through the plan's tasks; its "document"
        // is the code, which the changed-files list already covers.
        keepBaseline: async () => {

            const found = wave ? undefined : await current(controller);

            if (found)
                await keepBaseline(controller, found, stage);
        },

        ended: async () => {

            // The conversation the chat holds now - a Handover in the
            // chat may have moved it - so a later Revise carries on
            // the right one. Only for the phase's current chat: an
            // earlier chat of the phase typed into again is not the
            // run the record follows.
            const held = controller.host.phaseChat(chatId)?.held();
            const events = controller.events.read();
            const last = lastSession(events, phase);

            if (held && held.sessionId !== last?.sessionId && currentChat(events, phase) === chatId)
                controller.events.session(phase, held.sessionId, held.provider, held.model);

            if (wave) {

                await endChatTask(controller.host.store, controller.specName, chatId, held);

                // A plan put back at the start of this turn: the
                // boxes say what comes next, and the lanes hold the
                // spec busy until they end.
                const lane = controller.waves.laneOfChat(chatId);

                if (lane && controller.waves.stillRuns(lane)) {

                    controller.phaseStops.clear();
                    await send(controller);

                    return controller.waves.laneEnded(lane);
                }
            }

            controller.busy = false;
            controller.busyStage = undefined;
            controller.phaseStops.clear();
            post(controller, { type: "busy" });

            if (controller.attached) {

                await send(controller);
                await refreshDocument(controller, phase);

            } else
                controller.teardown();
        }
    };
}

/**
 * The request a phase runs with. With a conversation already open on
 * another runtime than the files say, it is built again on the
 * conversation's own runtime - never a silent move. A runtime no
 * longer in `ai.providers` cannot be held to, and says so rather than
 * running somewhere else.
 */
export async function phaseRequest(controller: SddController, 
        found: { core: SddCore; spec: DiscoveredSpec },
        stageId: string,
        revise?: { note?: string; first?: boolean },
        tasks?: HandedTask[]): Promise<Awaited<ReturnType<SddCore["phase"]>>> {

    const request = await found.core.phase(found.spec, stageId, revise, tasks);
    const held = heldPick(controller, stageId, providerOf(request.ai.args));

    if (!held)
        return request;

    const again = await (await freshCore(controller, held)).phase(found.spec, stageId, revise, tasks);

    if (providerOf(again.ai.args) !== held.provider)
        throw new Error(`${stageId} runs on ${held.provider}, which ai.providers no longer lists. Use Handover to move it to another runtime, or New Session to start again.`);

    return again;
}

/**
 * The conversation so far, put back on screen.
 *
 * Everything this spec's phases have said, in the order they said
 * it, drawn by the same view that drew it live - because they are
 * the same lines.
 *
 * `currentEvents` drops what a re-run superseded, so a phase drafted
 * twice shows its second draft rather than both stacked up. The
 * earlier one is still in the file for anyone who goes looking.
 *
 * A question that was open when the page closed comes back as
 * history rather than as live buttons, and needs no special record
 * to do it: an `ask` with no `answer` beside it *is* an unanswered
 * question, the same way a `tool.start` with no `tool.end` is a call
 * that never returned.
 */
export function replay(controller: SddController): void {

    const all = controller.events.read();

    const events = currentEvents(all);

    if (!events.length)
        return;

    postSpent(controller, all);

    controller.replaying = true;

    try {

        for (const event of events) {

            const line = lineFrom(event);

            if (line)
                post(controller, {
                    type: "log",
                    stageId: line.ownerId,
                    text: line.text,
                    stream: line.stream,
                    meta: line
                });
        }

    } finally {

        controller.replaying = false;
    }
}
