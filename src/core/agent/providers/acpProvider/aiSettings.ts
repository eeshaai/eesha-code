import { AcpExtension } from "../acpExtensions";
import { SET_CONFIG_OPTION, SET_MODEL, type AcpActiveSession, type AcpAgentContext, type AcpConfigChoice, type AcpConfigOption, type AcpModelState, type AcpSessionMessage, type AcpSessionResponse } from "./acpSdk";
import { withTimeout } from "./agentSession";

/*
 * Model, mode and effort: reading the agent's choices and setting them.
 */

/**
 * The select that lists the agent's models, if it returned one - the
 * option whose `category` is `model`. Boolean options never qualify.
 */
export function modelOption(options: AcpConfigOption[] | null | undefined): AcpConfigOption | undefined {

    return (options ?? []).find(option => option.category === "model" && option.type === "select");
}

/** Every choice of a select option, flattened across groups. */
export function choicesOf(option: AcpConfigOption): AcpConfigChoice[] {

    const listed = option.options ?? [];

    return listed.flatMap(entry => "group" in entry ? entry.options : [entry]);
}

/**
 * Where an agent listed its models, and so how one is set.
 *
 * `config_option` is the protocol's session config options (set with
 * `session/set_config_option`); `set_model` is the `models` field (set
 * with `session/set_model`). An agent sending both is read through its
 * config option.
 */
export type AcpModelList =
    | { via: "config_option"; option: AcpConfigOption }
    | { via: "set_model"; state: AcpModelState };

/** The agent's model list off a `session/new` or `session/load` response, or nothing when it lists none. */
export function modelList(response: Partial<AcpSessionResponse> | undefined): AcpModelList | undefined {

    const option = modelOption(response?.configOptions);

    if (option)
        return { via: "config_option", option };

    const state = response?.models;

    if (state && Array.isArray(state.availableModels) && state.availableModels.length)
        return { via: "set_model", state };

    return undefined;
}

/** Every model on the list, in the config option's shape. A model with no name goes by its id. */
export function modelChoices(list: AcpModelList): AcpConfigChoice[] {

    return list.via === "config_option"
        ? choicesOf(list.option)
        : list.state.availableModels.map(model => ({ value: model.modelId, name: model.name || model.modelId }));
}

/**
 * Puts the session on the model the task asked for, when it asked for
 * one and the agent offers it.
 *
 * `auto` (or nothing) leaves the agent's own choice alone and only
 * logs it. A model the agent does not list is refused here, naming
 * what it does list - the alternative is a session that quietly runs
 * on something else. An agent that listed no models at all picks its
 * own; that is logged, not failed, since the person may not have asked
 * for anything the agent could honour.
 *
 * Returns the model the session runs on - the one set, or the agent's
 * own current one - or nothing when the agent lists no models.
 */
export async function applyModel(
    ctx: AcpAgentContext,
    session: AcpActiveSession,
    model: string | undefined,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void
): Promise<string | undefined> {

    const list = modelList(session.newSessionResponse);
    const wanted = model?.trim();
    const asked = wanted !== undefined && wanted !== "" && wanted !== "auto";

    if (!list) {

        log?.(
            asked
                ? `Model: this agent offers no model option, so 'model: ${wanted}' is ignored - it picks its own.`
                : "Model: the agent's own choice (it offers no model option).",
            "system");

        return undefined;
    }

    const choices = modelChoices(list);
    const nameOf = (value: unknown): string =>
        choices.find(choice => choice.value === value)?.name ?? String(value);

    if (!asked) {

        const current = list.via === "config_option" ? list.option.currentValue : list.state.currentModelId;

        log?.(`Model: ${nameOf(current)} (the agent's own choice).`, "system");

        return typeof current === "string" && current ? current : undefined;
    }

    if (!choices.some(choice => choice.value === wanted))
        throw new Error(
            `This agent does not offer model '${wanted}'. It offers: `
            + `${choices.map(choice => choice.value).join(", ") || "(nothing)"}.`);

    if (list.via === "config_option")
        await ctx.request(SET_CONFIG_OPTION, { sessionId: session.sessionId, configId: list.option.id, value: wanted });

    else
        await ctx.request(SET_MODEL, { sessionId: session.sessionId, modelId: wanted });

    log?.(`Model: ${nameOf(wanted)} (set on the session).`, "system");

    return wanted;
}

/**
 * The session, once its config options hold what this caller needs.
 *
 * Kiro v3 can open a session before it has its model list: on a cold
 * start the `session/new` answer carries no model option, and the list
 * comes a moment later as a `config_option_update`. Read only off the
 * answer, a picked model would be "not offered" and silently dropped -
 * and the turn would run on Auto, at twice the credits.
 *
 * So when `ready` says something is missing, the session's updates are
 * read here until a `config_option_update` makes it ready, or `waitMs`
 * passes. Every update read while waiting is kept and handed back first
 * by the returned session's `nextUpdate`, so the session's own reading
 * misses nothing. Ready at once, the session comes back as it was.
 *
 * Exported for tests.
 */
export async function awaitConfigOptions(
    active: AcpActiveSession,
    ready: (response: Partial<AcpSessionResponse>) => boolean,
    waitMs: number
): Promise<AcpActiveSession> {

    let response = active.newSessionResponse;

    if (ready(response))
        return active;

    const held: AcpSessionMessage[] = [];
    let pending: Promise<AcpSessionMessage> | undefined;
    let failure: { error: unknown } | undefined;

    const deadline = Date.now() + waitMs;

    while (!ready(response) && !failure) {

        const left = deadline - Date.now();

        if (left <= 0)
            break;

        pending ??= active.nextUpdate();

        let timer: ReturnType<typeof setTimeout> | undefined;

        // eslint-disable-next-line no-await-in-loop
        const next = await Promise.race([
            pending.then(message => ({ message }), (error: unknown) => ({ error })),
            new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), left); })
        ]);

        clearTimeout(timer);

        // Out of time with a read still waiting: it is handed on below,
        // never dropped, so the session's reading picks it up.
        if (!next)
            break;

        pending = undefined;

        if ("error" in next) {

            failure = next;
            break;
        }

        held.push(next.message);

        const update = next.message.kind === "session_update" ? next.message.update : undefined;

        if (update?.sessionUpdate === "config_option_update" && Array.isArray(update.configOptions))
            response = { ...response, configOptions: update.configOptions };
    }

    return {
        sessionId: active.sessionId,
        newSessionResponse: response,
        prompt: (prompt, options) => active.prompt(prompt, options),
        nextUpdate: () => {

            if (held.length)
                return Promise.resolve(held.shift()!);

            if (failure) {

                const { error } = failure;

                failure = undefined;

                return Promise.reject(error);
            }

            if (pending) {

                const waiting = pending;

                pending = undefined;

                return waiting;
            }

            return active.nextUpdate();
        },
        dispose: () => active.dispose()
    };
}

/** How long a session waits for config options its `session/new` answer left out - see {@link awaitConfigOptions}. */
export const CONFIG_OPTIONS_WAIT_MS = 10_000;

/** What a new session waits for before its first message - see {@link settingsStillMissing}. */
export interface WantedSettings {

    /** A model was picked, so the model list must be in. */
    model: boolean;

    /** A mode was picked, or the runtime guards its modes, so the mode list must be in. */
    mode: boolean;

    /** The runtime's permission switch (Kiro v3's `autopilot`), which must be in to be turned off. */
    switchId?: string;
}

/**
 * The settings a new session still has not sent, in words for the log.
 * Empty means the session is ready to be set up.
 *
 * Exported for tests.
 */
export function settingsStillMissing(response: Partial<AcpSessionResponse>, wants: WantedSettings): string[] {

    return [
        ...(wants.model && modelList(response) === undefined ? ["the model list"] : []),
        ...(wants.mode && modeOption(response.configOptions) === undefined ? ["the mode list"] : []),
        ...(wants.switchId && !(response.configOptions ?? []).some(option => option.id === wants.switchId)
            ? [`the '${wants.switchId}' switch`]
            : [])
    ];
}

/**
 * The select that lists the agent's modes, if it returned one - the
 * option whose `category` is `mode` (Kiro v3: Default, Spec, Plan...).
 * The `modes` field is not read: the mode picker is for agents that
 * list modes this way.
 */
export function modeOption(options: AcpConfigOption[] | null | undefined): AcpConfigOption | undefined {

    return (options ?? []).find(option => option.category === "mode" && option.type === "select");
}

/** What one throwaway listing session learned - see `AcpProvider.listing`. */
export interface AcpListing {

    response: Partial<AcpSessionResponse>;

    extensions: AcpExtension[];

    /** Each model's effort levels, by model id - see {@link effortsByModel}. */
    efforts?: Record<string, string[]>;
}

/**
 * The select that sets how hard the model thinks - the option whose
 * `category` is `thought_level` (claude-agent-acp's `effort`).
 */
export function effortOption(options: AcpConfigOption[] | null | undefined): AcpConfigOption | undefined {

    return (options ?? []).find(option => option.category === "thought_level" && option.type === "select");
}

/** The effort option's own "no level" value - left out of the picker, which offers it as Default. */
export const EFFORT_DEFAULT = "default";

/**
 * Each model's effort levels. claude-agent-acp lists the effort option
 * for the model in use only, with that model's levels, so the listing
 * session is put on each model in turn and the option read off the
 * answer (`session/set_config_option` answers with every option). No
 * prompt is sent, so nothing is charged. Undefined when the agent has no
 * effort option or no model option. A model that fails to set is left
 * without levels.
 *
 * Exported for tests.
 */
export async function effortsByModel(
    ctx: Pick<AcpAgentContext, "request">,
    sessionId: string,
    response: Partial<AcpSessionResponse>
): Promise<Record<string, string[]> | undefined> {

    const models = modelOption(response.configOptions);

    if (!models || !effortOption(response.configOptions))
        return undefined;

    const levels = (options: AcpConfigOption[] | undefined) => {

        const option = effortOption(options);

        return option ? choicesOf(option).map(choice => choice.value).filter(value => value !== EFFORT_DEFAULT) : [];
    };

    const found: Record<string, string[]> = {};

    for (const choice of choicesOf(models)) {

        try {

            // eslint-disable-next-line no-await-in-loop
            const answer = await withTimeout(
                ctx.request(SET_CONFIG_OPTION, { sessionId, configId: models.id, value: choice.value }) as Promise<{ configOptions?: AcpConfigOption[] }>,
                EFFORT_PROBE_TIMEOUT_MS);

            const own = levels(answer?.configOptions);

            if (own.length)
                found[choice.value] = own;

        } catch {

            // Left without levels: no picker for this model.
        }
    }

    return found;
}

/** How long one model switch may take while the listing reads effort levels. */
export const EFFORT_PROBE_TIMEOUT_MS = 5_000;

/**
 * Sets how hard the model thinks, with `session/set_config_option` on the
 * agent's effort option. Nothing picked leaves the agent's default. Not a
 * failure when the agent refuses - the model in use may take no level, or
 * not this one: the reason is logged and the session runs at its default.
 *
 * @returns the level set, or undefined when none was.
 */
export async function applyEffort(
    ctx: AcpAgentContext,
    session: { sessionId: string; newSessionResponse: Partial<AcpSessionResponse> },
    effort: string | undefined,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void
): Promise<string | undefined> {

    const wanted = effort?.trim();

    if (!wanted)
        return undefined;

    const option = effortOption(session.newSessionResponse.configOptions);

    try {

        await ctx.request(SET_CONFIG_OPTION, { sessionId: session.sessionId, configId: option?.id ?? "effort", value: wanted });

    } catch (error) {

        log?.(
            `Effort: '${wanted}' was not set - ${error instanceof Error ? error.message : String(error)}. `
            + "The model runs at its default.",
            "system");

        return undefined;
    }

    log?.(`Effort: ${wanted === EFFORT_DEFAULT ? "the model's default" : wanted} (set on the session).`, "system");

    return wanted;
}

/** The first mode guard a runtime's extensions name - see `AcpExtension.modeGuard`. */
export function modeGuardOf(extensions: readonly AcpExtension[]): { hidden: readonly string[]; fallback: string } | undefined {

    return extensions.map(extension => extension.modeGuard).find(Boolean);
}

/**
 * The slash command a message starts with, when the runtime's extensions
 * refuse it - see `AcpExtension.blockedCommands`. `/allow-all on` gives
 * `allow-all`.
 *
 * Exported for tests.
 */
export function blockedCommandIn(prompt: string, extensions: readonly AcpExtension[]): string | undefined {

    const name = /^\s*\/([^\s/]+)/.exec(prompt)?.[1]?.toLowerCase();

    return name && extensions.some(extension => extension.blockedCommands?.includes(name)) ? name : undefined;
}

/**
 * Puts the session in the mode picked in the compose box, with
 * `session/set_config_option`. Nothing picked leaves the agent's own
 * default, and only logs it.
 *
 * A mode the agent does not list is refused, naming what it does list -
 * the same rule as a model, so a turn never runs in a mode nobody picked.
 *
 * A mode the runtime's extension holds back (see `AcpExtension.modeGuard`)
 * is refused when asked for, and when the agent opened in one by itself,
 * the session is put in the guard's fallback instead.
 *
 * @param current the mode the session is in now, when the caller knows
 *                it better than `session/new` did (a held session that
 *                was switched since).
 * @returns the mode the session is in afterwards, when the agent has modes.
 */
export async function applyAgentMode(
    ctx: AcpAgentContext,
    session: { sessionId: string; newSessionResponse: Partial<AcpSessionResponse> },
    mode: string | undefined,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void,
    current?: string,
    guard?: { hidden: readonly string[]; fallback: string }
): Promise<string | undefined> {

    const option = modeOption(session.newSessionResponse.configOptions);
    let wanted = mode?.trim() || undefined;

    if (!option) {

        if (wanted)
            log?.(`Mode: this agent offers no modes, so '${wanted}' is ignored.`, "system");

        return undefined;
    }

    const choices = choicesOf(option);
    const nameOf = (value: unknown): string => choices.find(choice => choice.value === value)?.name ?? String(value);
    const now = current ?? (typeof option.currentValue === "string" ? option.currentValue : undefined);
    const hidden = new Set(guard?.hidden ?? []);

    // Not a failure: a saved pick of a held-back mode would otherwise
    // stop every session it opens.
    if (wanted && hidden.has(wanted)) {

        log?.(
            `Mode: ${nameOf(wanted)} is not offered - in it the agent runs tools without asking, `
            + `so the folder boundary would not see them. Using ${nameOf(guard!.fallback)}.`,
            "system");

        wanted = guard!.fallback;
    }

    else if (!wanted && now !== undefined && hidden.has(now)) {

        log?.(
            `Mode: the agent opened in ${nameOf(now)}, which runs tools without asking `
            + `- switching to ${nameOf(guard!.fallback)}.`,
            "system");

        wanted = guard!.fallback;
    }

    if (!wanted) {

        log?.(`Mode: ${nameOf(now)} (the agent's own default).`, "system");

        return now;
    }

    if (!choices.some(choice => choice.value === wanted))
        throw new Error(
            `This agent does not offer mode '${wanted}'. It offers: `
            + `${choices.map(choice => choice.value).join(", ") || "(nothing)"}.`);

    if (wanted !== now)
        await ctx.request(SET_CONFIG_OPTION, { sessionId: session.sessionId, configId: option.id, value: wanted });

    log?.(`Mode: ${nameOf(wanted)} (set on the session).`, "system");

    return wanted;
}
