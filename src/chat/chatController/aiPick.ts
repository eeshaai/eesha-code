import { readCommandList } from "../../core/agent/commandListFile";
import { answerShown } from "../../core/agent/permissions/gate";
import { lastSession } from "../../core/events/runEvents";
import { logger } from "../../core/logging/logger";
import { type SavedAnswer } from "../../core/models/permissionCard";
import { loadEngineSettings } from "../../core/settings/engineSettings";
import { AiPick, DEFAULT_PROVIDER } from "../../sdd/config/sddConfig";
import type { ChatToolset, SavedAnswerRow, SentToolSelection } from "../../shared/chatMessages";
import { aiChoiceMessage, isAiPick, modelsOf, toolsOf } from "../aiChoice";
import { levelsOf } from "../permissionLevels";
import { toolsetChoice, toolsetFrom, toolsetKey, withToolset } from "../chatToolset";
import { OWNER, PICK_PREFIX, TOOLSET_PREFIX, type ChatController } from "../ChatController";

/*
 * Which runtime, model and tools a chat uses, and posting those choices, the saved answers and the commands to the page.
 */

/**
 * This chat's own pick, when it made one. Kept per chat in the
 * chat store: switching this chat to Copilot moves no other chat.
 */
export function pickOf(controller: ChatController, chatId: string): AiPick | undefined {

    const stored = controller.host.store.get<AiPick>(PICK_PREFIX + chatId);

    // Shape-checked on the way out: saved values outlive builds.
    return isAiPick(stored) ? stored : undefined;
}

/**
 * The runtime and model this chat's next turn would run on, for a
 * short job beside the chat that is not part of it - the
 * commit message button. A started chat answers with the runtime it
 * started on. Nothing of the chat changes.
 */
export async function sideJobAi(controller: ChatController): Promise<{ uses: string; args: Record<string, unknown> }> {

    const { ai } = await controller.resolveAi();

    const last = lastSession(controller.events.read(), OWNER);

    if (!last?.provider || providerOf(ai.args) === last.provider)
        return ai;

    return { ...ai, args: { ...ai.args, provider: last.provider, ...(last.model ? { model: last.model } : {}) } };
}

/**
 * Whether this chat's runtime, model, mode and effort cannot be
 * picked: it is an evaluation's variant. Its setup is picked when the
 * variant is made, and stays, so its numbers are about one setup.
 */
export function setupLocked(controller: ChatController): boolean {

    return controller.host.unattended?.() === true;
}

/**
 * The compose row's picker. Sent now with the model lists already in,
 * then once more when this runtime's list lands.
 */
export async function postAiChoice(controller: ChatController): Promise<void> {

    let resolved: Awaited<ReturnType<ChatController["resolveAi"]>>;

    try {

        resolved = await controller.resolveAi();

    } catch (error) {

        // No picker is the lesser harm; the next Send says why.
        logger.warning(`Chat: could not resolve the runtime. ${(error as Error).message}`);

        return;
    }

    // A phase chat runs on the phase's AI from style.yml and
    // settings.json, held to the runtime its conversation is on:
    // the picker shows that, and stays locked. Handover moves it.
    const owner = controller.host.owner?.();

    if (owner) {

        const last = lastSession(controller.events.read(), OWNER);
        const spec = last?.provider ? undefined : await owner.ai().catch(() => undefined);
        const provider = last?.provider ?? (spec ? providerOf(spec.args) : undefined);

        if (provider)
            resolved = {
                ...resolved,
                own: undefined,
                current: { provider, model: (last?.provider ? last.model : spec ? modelOf(spec.args) : undefined) ?? "auto", providerFrom: "stage", modelFrom: "stage" }
            };
    }

    // An evaluation's variant: nobody is asked, so it has no level to
    // pick, and its runtime and model are not picked here - see `setupLocked`.
    const unattended = controller.host.unattended?.() === true;

    const locked = owner !== undefined || setupLocked(controller);

    const post = async () => {

        const choice = { ...await aiChoiceMessage(controller.host.ai) };

        // What this picker shows as picked is the chat's own, or nothing.
        if (resolved.own)
            choice.pick = resolved.own;

        // The permission check: a level per runtime.
        if (!unattended && controller.host.readOnly?.() !== true)
            choice.levels = levelsOf(controller.host.store, choice.providers);

        choice.savedAnswers = savedAnswers(controller).length;

        controller.post({ type: "aiChoice", choice, current: resolved.current, ...(locked ? { locked: true } : {}) });
    };

    // The fetch starts before the first post, so that post already
    // names the runtime as loading. Sent again once it ends, with a
    // list or without, so the loading state never stays on.
    const fetching = modelsOf(resolved.current.provider, controller.host.ai);

    await post();

    void fetching.then(() => controller.surface ? post() : undefined);

    void postToolset(controller, resolved.current.provider);
    void postCommands(controller, resolved.current.provider);
}

/** The saved answers that hold for this chat. Empty with no folder. */
export function savedAnswers(controller: ChatController): SavedAnswer[] {

    const folder = controller.workspace;

    return folder ? controller.host.permissions.saved(controller.chatId, folder) : [];
}

/** The saved answers list, opened from the foot of the Permissions picker. */
export function postSavedAnswers(controller: ChatController): void {

    const folder = controller.workspace ?? "";

    const answers: SavedAnswerRow[] = savedAnswers(controller)
        .map(answer => ({ ...answer, shown: answerShown(answer, folder || undefined) }));

    controller.post({ type: "savedAnswers", answers, chat: controller.title(), folder });
}

/**
 * The compose box's slash commands: the runtime's kept list, read from
 * its file - never fetched, so nothing waits. See `commandListFile.ts`.
 */
export async function postCommands(controller: ChatController, runtime: string): Promise<void> {

    const asked = ++controller.commandsAsked;

    const commands = await readCommandList(runtime);

    if (asked === controller.commandsAsked)
        controller.post({ type: "commands", commands });
}

/** This chat's pick, shape-checked: saved values outlive builds. */
export function toolsetOf(controller: ChatController, chatId: string): ChatToolset {

    const stored = controller.host.store.get<unknown>(TOOLSET_PREFIX + chatId);

    return stored && typeof stored === "object" ? stored as ChatToolset : {};
}

/**
 * Puts the chat's tools pick and standing instructions on a typed
 * turn's args. `tools`: the pickers' state as sent, which becomes the
 * chat's pick first - see `chatToolset.ts`. Returns the pick's key,
 * which tells a turn whether the tools changed since the conversation
 * opened.
 */
export async function applyToolset(controller: ChatController, ai: { args: Record<string, unknown> }, provider: string, tools: SentToolSelection | undefined): Promise<string> {

    if (tools)
        await controller.host.store.update(
            TOOLSET_PREFIX + controller.chatId, toolsetFrom(toolsetOf(controller, controller.chatId), provider, tools));

    const toolset = toolsetOf(controller, controller.chatId);

    // Sent back, so a compose box drawn again (after a question card,
    // say) shows the pick just made rather than the one before it.
    if (tools)
        void postToolset(controller, provider);

    ai.args = withToolset(ai.args, provider, toolset);

    // The standing instructions, after any the settings
    // give. Only read when a session starts.
    const standing = controller.host.systemInstructions(provider);

    if (standing) {

        const given = typeof ai.args.systemInstructions === "string" ? ai.args.systemInstructions : undefined;

        ai.args = { ...ai.args, systemInstructions: given && !given.startsWith("file://") ? `${given}\n\n${standing}` : standing };
    }

    return toolsetKey(provider, toolset);
}

/**
 * The Tools and MCP servers pickers: what is on offer for the runtime
 * this chat is on, and what it picked. The servers are settings.json's
 * own, less the ones switched off there.
 */
export async function postToolset(controller: ChatController, runtime: string): Promise<void> {

    let servers: { id: string }[] = [];

    try {

        servers = Object.entries((await loadEngineSettings(controller.settingsFolder)).ai.mcpServers)
            .filter(([, declared]) => !(declared.server as { disabled?: unknown } | undefined)?.disabled)
            .map(([id]) => ({ id }));

    } catch (error) {

        logger.warning(`Chat: no MCP servers for the picker. ${(error as Error).message}`);
    }

    const tools = (await toolsOf(runtime, controller.host.ai)) ?? [];

    controller.post({ type: "toolset", choice: toolsetChoice(toolsetOf(controller, controller.chatId), runtime, tools, servers) });
}

/** Which runtime the resolved args name - `ai@1`'s own default when none. */
export function providerOf(args: Record<string, unknown>): string {

    return typeof args.provider === "string" && args.provider.trim() ? args.provider.trim() : DEFAULT_PROVIDER;
}

/** The model the resolved args name, or nothing when it is left to the runtime. */
export function modelOf(args: Record<string, unknown>): string | undefined {

    return typeof args.model === "string" && args.model.trim() ? args.model.trim() : undefined;
}
