import { checkProviderBlocks, PROVIDERS_KEY } from "../../agent/providerBlocks";
import { hooksOf } from "../../hooks/hooks";
import { machinesOf } from "../../machines/machines";
import { FEATURE_FLAGS, type DeclaredSettings, type FeatureFlags } from "../engineSettings";
import { mapping, names, variablesOf } from "./merge";

/*
 * Reading one settings file: its JSON, its declarations, and its feature flags, checked.
 */

/**
 * The valid top-level keys, for the error that names them.
 *
 * `eesha` (port and theme) is read by the server at start-up, from
 * ~/.eesha/settings.json. This parser reads the same file for
 * everything else, so it must let the key through. It reads nothing in
 * it.
 */
export const TOP_KEYS = ["sdd", "ai", "env", "variables", "defaultFoldersToIgnoreScanning", "debug", "features", "hooks", "machines", "eesha"] as const;

/**
 * The line that tells an editor (VS Code, Kiro) which schema checks the
 * file. Read as nothing - only a key of text is let through.
 */
export const SCHEMA_KEY = "$schema";

/** Which of the two files is being read - only `debug` cares. */
export type SettingsScope = "profile" | "workspace";

/**
 * One file's text into its declarations. Loud on everything except a
 * key simply not being there. Unknown top-level keys are errors: a
 * misspelled `env` that silently gates nothing looks applied and is not.
 */
export function parseEngineSettings(
    text: string,
    source: string,
    scope: SettingsScope = "profile"
): DeclaredSettings {

    const json = readJson(text, source);

    return json === undefined ? { source } : parseDeclared(json, source, scope);
}

/**
 * The file's JSON, and nothing more - no key is judged here.
 *
 * Split from {@link parseDeclared} because `${{ }}` resolution sits
 * between the two: expressions are substituted before any key is
 * validated. Undefined for an empty file, which is the one silent path.
 */
export function readJson(text: string, source: string): Record<string, unknown> | undefined {

    if (!text.trim())
        return undefined;

    let parsed: unknown;

    try {

        parsed = JSON.parse(text);

    } catch (error) {

        throw new Error(
            `'${source}' is not valid JSON: ${error instanceof Error ? error.message : String(error)}. ` +
            "Plain JSON only - no comments.");
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error(`'${source}' must be a JSON object of settings sections.`);

    return parsed as Record<string, unknown>;
}

/** One file's parsed JSON into its declarations. @see parseEngineSettings */
export function parseDeclared(
    config: Record<string, unknown>,
    source: string,
    scope: SettingsScope = "profile"
): DeclaredSettings {

    for (const key of Object.keys(config)) {

        if (key === SCHEMA_KEY) {

            if (typeof config[key] !== "string")
                throw new Error(`'${source}': '${SCHEMA_KEY}' must be the schema's path or address, as text.`);

            continue;
        }

        if (!(TOP_KEYS as readonly string[]).includes(key))
            throw new Error(
                `'${source}' has an unknown setting '${key}'. ` +
                `Valid sections: ${TOP_KEYS.join(", ")}.`);
    }

    const declared: DeclaredSettings = { source };

    if (config.sdd !== undefined)
        declared.sdd = mapping(config.sdd, "sdd", source);

    if (config.ai !== undefined) {

        const ai = mapping(config.ai, "ai", source);

        const defaults: Record<string, Record<string, unknown>> = {};

        for (const [key, value] of Object.entries(ai)) {

            if (key === "mcpServers") {

                declared.mcpServers = mapping(value, "ai.mcpServers", source);

                continue;
            }

            if (key === "acpAgents") {

                declared.acpAgents = mapping(value, "ai.acpAgents", source);

                continue;
            }

            // The runtimes this org uses. Shape and duplicates here; the
            // ids are checked after the merge, when every `acpAgents`
            // entry of both files is known.
            if (key === PROVIDERS_KEY) {

                const ids = names(value, "ai.providers", source);

                const twice = ids.find((id, index) => ids.indexOf(id) !== index);

                if (twice)
                    throw new Error(`'${source}' lists '${twice}' twice in ai.providers.`);

                declared.providers = ids;

                continue;
            }

            // Every other key is a plugin reference with that plugin's
            // default args - `"ai@1": { "model": "auto" }`.
            defaults[key] = mapping(value, `ai.${key}`, source);

            // Shape only here. Whether each id is a registered runtime
            // needs both files' `acpAgents`, so it is checked after the
            // merge.
            if (defaults[key][PROVIDERS_KEY] !== undefined)
                checkProviderBlocks(defaults[key][PROVIDERS_KEY], `'${source}' ai.${key}`);
        }

        if (Object.keys(defaults).length)
            declared.aiDefaults = defaults;
    }

    if (config.env !== undefined) {

        const env = mapping(config.env, "env", source);

        for (const key of Object.keys(env))
            if (key !== "denied")
                throw new Error(
                    `'${source}' has an unknown key 'env.${key}'. Valid: denied.`);

        if (env.denied !== undefined)
            declared.envDenied = names(env.denied, "env.denied", source);
    }

    if (config.variables !== undefined)
        declared.variables = variablesOf(config.variables, source);

    if (config.defaultFoldersToIgnoreScanning !== undefined)
        declared.ignore = names(
            config.defaultFoldersToIgnoreScanning, "defaultFoldersToIgnoreScanning", source);

    if (config.debug !== undefined) {

        /*
         * The one key the workspace file may not set. Refused rather
         * than ignored, so it never reads as applied when it is not.
         */
        if (scope === "workspace")
            throw new Error(
                `'${source}' sets 'debug', which is a personal setting. ` +
                "Put it in your profile file, '~/.eesha/settings.json'.");

        if (typeof config.debug !== "boolean")
            throw new Error(`'${source}': 'debug' must be true or false.`);

        declared.debug = config.debug;
    }

    if (config.features !== undefined)
        declared.features = featuresOf(config.features, source);

    if (config.hooks !== undefined) {

        /*
         * A hook runs a command on this machine. In the workspace file it
         * would run as soon as a clone is opened, so only the person's
         * own file may set them. Refused, like `debug`, so a hook never
         * reads as in force when it is not.
         */
        if (scope === "workspace")
            throw new Error(
                `'${source}' sets 'hooks', which is a personal setting. ` +
                "Put it in your profile file, '~/.eesha/settings.json'.");

        declared.hooks = hooksOf(config.hooks, source);
    }

    if (config.machines !== undefined) {

        // A machine runs a program on this computer - personal, like hooks.
        if (scope === "workspace")
            throw new Error(
                `'${source}' sets 'machines', which is a personal setting. ` +
                "Put it in your profile file, '~/.eesha/settings.json'.");

        declared.machines = machinesOf(config.machines, source);
    }

    return declared;
}

/**
 * Flags that were removed because their feature is now always there.
 * A file that still names one loads as before: the name is skipped,
 * not an error, so an upgrade never stops on a line that did its job.
 */
export const RETIRED_FLAGS: readonly string[] =["Feature-SDD", "widgets", "handover", "toolResults", "liveToolOutput", "phase2", "docDiff", "evals", "backgroundTasks"];

/**
 * The `features:` section of one file, checked: a mapping, only flags
 * this build knows, and every value a boolean.
 *
 * Loud on an unknown name on purpose. A flag that is spelt wrong
 * would otherwise read as set and do nothing.
 */
export function featuresOf(value: unknown, source: string): Partial<FeatureFlags> {

    const features = mapping(value, "features", source);

    const known = Object.keys(FEATURE_FLAGS);

    const declared: Partial<FeatureFlags> = {};

    for (const [name, flag] of Object.entries(features)) {

        // A flag whose feature is now always on: still in older files, and read as nothing.
        if (RETIRED_FLAGS.includes(name))
            continue;

        if (!known.includes(name))
            throw new Error(
                `'${source}' has an unknown feature flag 'features.${name}'. ` +
                `Valid flags: ${known.join(", ")}.`);

        if (typeof flag !== "boolean")
            throw new Error(`'${source}': 'features.${name}' must be true or false.`);

        declared[name as keyof FeatureFlags] = flag;
    }

    return declared;
}
