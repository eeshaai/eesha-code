import { Providers } from "../../agent/providerArgs";
import { mergeAiArgs } from "../../agent/providerBlocks";
import { RESERVED_NAMES } from "../../templating/TemplateResolver";
import { BUILT_IN_ACP_AGENTS, BUILT_IN_SOURCE, DEFAULT_IGNORED_FOLDERS, defaultFeatures, type DeclaredSettings, type EngineSettings, type SddSection, type SourcedAcpAgent, type SourcedServer } from "../engineSettings";

/*
 * Two settings files into one: per key the profile wins, variables leaf by leaf, and the provider list checked.
 */

/**
 * Two scopes into the settings consumers read. Per key, profile wins -
 * a key the person set in their own file beats the workspace file:
 *
 *   - `sdd`: per field.
 *   - `ai` plugin defaults: per plugin, args merged per key.
 *   - `ai.mcpServers`: per server name, entry wholesale - half a server
 *     declaration merged from two files is nobody's intent.
 *   - `ai.acpAgents`: per agent id, entry wholesale, starting from
 *     `BUILT_IN_ACP_AGENTS`.
 *   - `env.denied`: the union.
 *   - `variables`: per leaf, however deep, profile winning a clash
 *     and each clash noted - see {@link mergeVariables}.
 *   - ignore list: the union.
 *   - `debug`: the profile's, or false. The workspace never sets it.
 *   - `features`: per flag, over each flag's own default.
 *   - `hooks` and `machines`: the profile's. The workspace never sets them.
 */
export function mergeEngineSettings(
    profile?: DeclaredSettings,
    workspace?: DeclaredSettings
): EngineSettings {

    const sdd = mergeSdd(profile?.sdd, workspace?.sdd);

    const defaults: Record<string, Record<string, unknown>> = {};

    const defaultSources: Record<string, Record<string, string>> = {};

    const defaultScopes: Record<string, Record<string, "workspace" | "profile">> = {};

    for (const scope of [workspace, profile])
        for (const [plugin, args] of Object.entries(scope?.aiDefaults ?? {})) {

            // `providers` per runtime and per key, like every other key
            // is per key - a person's `providers.ghcp.model` must not
            // wipe the team's `providers.kiro-cli`.
            defaults[plugin] = mergeAiArgs(defaults[plugin], args);

            for (const name of Object.keys(args)) {

                (defaultSources[plugin] ??= {})[name] = scope!.source;
                (defaultScopes[plugin] ??= {})[name] = scope === profile ? "profile" : "workspace";
            }
        }

    const mcpServers: Record<string, SourcedServer> = {};

    for (const scope of [workspace, profile])
        for (const [name, server] of Object.entries(scope?.mcpServers ?? {}))
            mcpServers[name] = { server, source: scope!.source };

    const acpAgents: Record<string, SourcedAcpAgent> = {};

    for (const [name, agent] of Object.entries(BUILT_IN_ACP_AGENTS))
        acpAgents[name] = { agent, source: BUILT_IN_SOURCE };

    for (const scope of [workspace, profile])
        for (const [name, agent] of Object.entries(scope?.acpAgents ?? {}))
            acpAgents[name] = { agent, source: scope!.source };

    const { variables, overrides } = mergeVariables(
        profile?.variables, workspace?.variables, profile?.source, workspace?.source);

    // The profile's list replaces the workspace's whole - a person with
    // a runtime of their own writes the full list they want offered.
    const providers = profile?.providers ?? workspace?.providers;

    if (providers)
        checkProviderList(providers, [...new Set([...Providers, ...Object.keys(acpAgents)])], defaults,
            (profile?.providers ? profile : workspace)!.source);

    return {
        sdd,
        ai: {
            defaults,
            defaultSources,
            defaultScopes,
            scopedDefaults: {
                workspace: workspace?.aiDefaults ?? {},
                profile: profile?.aiDefaults ?? {}
            },
            ...(providers ? { providers } : {}),
            mcpServers,
            acpAgents
        },
        env: {
            denied: union(profile?.envDenied, workspace?.envDenied)
        },
        variables,
        variableOverrides: overrides,
        ignore: profile?.ignore || workspace?.ignore
            ? union(profile?.ignore, workspace?.ignore)
            : [...DEFAULT_IGNORED_FOLDERS],
        debug: profile?.debug ?? false,
        features: { ...defaultFeatures(), ...workspace?.features, ...profile?.features },
        hooks: profile?.hooks ?? [],
        machines: profile?.machines ?? []
    };
}

/**
 * The `variables` section of one file, checked: a mapping, and no
 * top-level name that an expression already resolves. `${{ home }}`
 * declared here would either shadow the anchor or be shadowed by it,
 * and both are a value nobody meant.
 */
export function variablesOf(value: unknown, source: string): Record<string, unknown> {

    const variables = mapping(value, "variables", source);

    for (const name of Object.keys(variables))
        if (RESERVED_NAMES.includes(name))
            throw new Error(
                `'${source}' declares a variable named '${name}', which \${{ ${name} }} already `
                + "means. Pick another name.");

    return variables;
}

/**
 * Two `variables` sections into one, leaf by leaf.
 *
 * Where both files have a mapping under the same key the merge goes
 * one level deeper, so a profile can carry `Team.Repo` while the
 * workspace carries `Team.Name`. Where they hold anything else - two
 * values, a value against a mapping, two lists - the profile wins
 * the key wholesale, and that is a clash worth a line: the person
 * reads one file and sees the other's value.
 */
export function mergeVariables(
    profile: Record<string, unknown> | undefined,
    workspace: Record<string, unknown> | undefined,
    profileSource = "profile",
    workspaceSource = "workspace"
): { variables: Record<string, unknown>; overrides: string[] } {

    const overrides: string[] = [];

    const isMapping = (value: unknown): value is Record<string, unknown> =>
        !!value && typeof value === "object" && !Array.isArray(value);

    const merge = (
        under: Record<string, unknown>,
        over: Record<string, unknown>,
        at: string
    ): Record<string, unknown> => {

        const merged: Record<string, unknown> = { ...under };

        for (const [key, value] of Object.entries(over)) {

            const here = at ? `${at}.${key}` : key;

            if (isMapping(merged[key]) && isMapping(value)) {

                merged[key] = merge(merged[key], value, here);

                continue;
            }

            if (Object.prototype.hasOwnProperty.call(under, key))
                overrides.push(
                    `variables.${here}: '${profileSource}' overrides '${workspaceSource}'.`);

            merged[key] = value;
        }

        return merged;
    };

    return { variables: merge(workspace ?? {}, profile ?? {}, ""), overrides };
}

/**
 * `sdd` per field - profile wins each key. Flat: every field is a
 * scalar. A stage's `ai:` lives in `style.yml`, and a style is shadowed
 * as a whole file rather than merged.
 */
export function mergeSdd(profile?: SddSection, workspace?: SddSection): SddSection {

    return { ...workspace, ...profile };
}

export function union(first?: readonly string[], second?: readonly string[]): string[] {

    return [...new Set([...(first ?? []), ...(second ?? [])])];
}

export function mapping(value: unknown, what: string, source: string): Record<string, unknown> {

    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error(`'${source}': '${what}' must be a mapping.`);

    return value as Record<string, unknown>;
}

/**
 * `ai.providers` checked against what this build can run: every id a
 * known runtime, and each plugin's default runtime on the list - a
 * default nobody may pick would be the one runtime every phase starts
 * on. A plugin default naming no `provider` runs on ai@1's own, `ghcp`.
 */
export function checkProviderList(
    providers: string[],
    known: string[],
    defaults: Record<string, Record<string, unknown>>,
    source: string
): void {

    const unknown = providers.filter(id => !known.includes(id));

    if (unknown.length)
        throw new Error(
            `'${source}' lists ${unknown.map(id => `'${id}'`).join(", ")} in ai.providers, which this build `
            + `cannot run. Known runtimes: ${known.join(", ")}. An ACP agent of your own goes under ai.acpAgents first.`);

    const runtime = (defaults["ai@1"]?.provider as string | undefined)?.trim() || "ghcp";

    if (!providers.includes(runtime))
        throw new Error(
            `'${source}' lists ai.providers without '${runtime}', the runtime ai@1 starts on`
            + (defaults["ai@1"]?.provider ? "" : " when nothing names one")
            + `. Add it to the list, or set ai."ai@1".provider to one of: ${providers.join(", ")}.`);
}

export function names(value: unknown, what: string, source: string): string[] {

    if (!Array.isArray(value) || value.some(item => typeof item !== "string"))
        throw new Error(`'${source}': '${what}' must be a list of names.`);

    return value as string[];
}
