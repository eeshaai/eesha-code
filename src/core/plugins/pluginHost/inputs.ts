import * as path from "path";
import { Providers } from "../../agent/providerArgs";
import { applyProviderBlock, PROVIDERS_KEY, refuseUnknownProviders } from "../../agent/providerBlocks";
import { CALLER_ORIGIN } from "../../execution/callbacks";
import { WORKFLOWS_DIR } from "../../loader/constants";
import { Task } from "../../models/task";
import { readableEnv, TemplateScope } from "../../templating/TemplateResolver";
import { isFileArg, parseFileArg, readFileArg } from "../fileArg";
import { isLiteralArg } from "../literalArg";
import { Plugin, PluginArgSchema } from "../Plugin";
import type { PluginHost, ResolvedInputs, TaskExecutionContext } from "../PluginHost";

/*
 * Resolving a task's args: each value at any depth, the plugin's schema, and type checks.
 */

/**
 * Resolves a task's `args:` without executing it. Public so a manual
 * gate can show the human the exact values the plugin will receive.
 */
export function resolveInputs(pluginHost: PluginHost, 
        task: Task,
        context: TaskExecutionContext,
        plugin?: Plugin): ResolvedInputs {

    const target = plugin ?? pluginHost.pluginFor(task);

    const scope: TemplateScope = {
        workspaceFolder: context.workspace,
        workspaceConfig: path.join(context.workspace, WORKFLOWS_DIR),
        home: context.home,
        cwd: context.cwd,
        params: context.params,
        vars: context.vars ?? {},
        // Same view a `run:` cmd gets - a template reading
        // `${{ env.PATH }}` must not have to redeclare it just
        // because it sits in an arg.
        env: readableEnv(context.processEnv, context.env),
        run: context.runVariables ?? {},
        stamps: context.stamps,
        items: context.items,
        variables: context.variables
    };

    const resolved: Record<string, unknown> = {};

    const origins: Record<string, string> = {};

    const scopes: Record<string, "workspace" | "profile"> = {};

    for (const [name, value] of Object.entries(task.args ?? {})) {

        try {

            resolved[name] = resolveInputValue(pluginHost, value, scope, context);

            origins[name] = CALLER_ORIGIN;

        } catch (error) {

            return {
                success: false,
                message: `Failed to resolve arg '${name}': ${error instanceof Error ? error.message : String(error)}`
            };
        }
    }

    // settings.json defaults fill what the caller left unset. They
    // rank above the manifest's own defaults and never override a
    // task arg.
    if (task.plugin) {

        let declared = pluginHost.pluginDefaults?.defaults[task.plugin] ?? {};

        // `providers:` blocks, on a plugin that runs on a runtime:
        // the caller's own block goes over the caller's flat keys,
        // settings.json's over settings.json's, and only then do the
        // defaults fill what is still unset - so a step's own flat
        // `model` still beats a settings.json block. Every other
        // runtime's block is dropped, and the plugin never sees
        // `providers` itself.
        const runtimeArg = target?.args?.provider;

        // What a block may be keyed by and a step may run on: the
        // org's own list, else every runtime this build knows.
        const acp = pluginHost.pluginDefaults?.acpAgents;

        const allowed = pluginHost.pluginDefaults?.providers
            ?? (acp ? [...new Set([...Providers, ...Object.keys(acp)])] : undefined);

        const runtime = runtimeArg
            ? [resolved.provider, declared.provider, runtimeArg.default]
                .find((value): value is string => typeof value === "string" && value.trim() !== "")?.trim()
            : undefined;

        // A step naming a runtime the org does not use. Only against
        // the org's own list: without one, an unknown runtime is the
        // plugin's to refuse, naming the ones it has.
        if (runtime && pluginHost.pluginDefaults?.providers && !pluginHost.pluginDefaults.providers.includes(runtime))
            return {
                success: false,
                message: `This step runs on '${runtime}', which is not in ai.providers. `
                    + `Use one of: ${pluginHost.pluginDefaults.providers.join(", ")}.`
            };

        if (runtimeArg && (PROVIDERS_KEY in resolved || PROVIDERS_KEY in declared)) {

            try {

                if (allowed) {

                    refuseUnknownProviders(resolved, allowed, "This step's args");
                    refuseUnknownProviders(declared, allowed, `settings.json's ai."${task.plugin}"`);
                }

            } catch (error) {

                return { success: false, message: error instanceof Error ? error.message : String(error) };
            }

            if (runtime) {

                const own = applyProviderBlock(resolved, runtime);

                delete resolved[PROVIDERS_KEY];

                for (const [name, value] of Object.entries(own)) {

                    origins[name] ??= CALLER_ORIGIN;
                    resolved[name] = value;
                }

                declared = applyProviderBlock(declared, runtime);
            }
        }

        const sources = pluginHost.pluginDefaults?.defaultSources[task.plugin];
        const declaredScopes = pluginHost.pluginDefaults?.defaultScopes?.[task.plugin];

        for (const [name, value] of Object.entries(declared)) {

            if (resolved[name] !== undefined)
                continue;

            resolved[name] = value;

            // A key that came out of a `providers:` block is sourced
            // to the file that declared the block.
            origins[name] = `settings.json default `
                + `(${sources?.[name] ?? sources?.[PROVIDERS_KEY] ?? "settings.json"})`;

            scopes[name] = declaredScopes?.[name] ?? declaredScopes?.[PROVIDERS_KEY] ?? "workspace";
        }
    }

    if (!target)
        return { success: true, args: resolved, origins, scopes };

    return applySchema(pluginHost,
        resolved, origins, scopes, target.args, task.plugin!, target.passthrough === true);
}

/**
 * One arg value, at any depth.
 *
 * A file-shaped value becomes the file's content before the plugin
 * runs; a required file that is missing fails here with the path
 * named. Walked recursively so a file can sit inside a map arg. File
 * content is never re-resolved, so `${{ }}` text inside a document
 * stays exactly what was on disk. A literal-shaped value is the
 * same rule for text a caller built in code - see literalArg.ts.
 */
export function resolveInputValue(pluginHost: PluginHost, 
        value: unknown,
        scope: TemplateScope,
        context: TaskExecutionContext): unknown {

    if (isLiteralArg(value))
        return value.literal;

    if (isFileArg(value)) {

        const input = parseFileArg(value);

        const resolvedPath = String(pluginHost.templateResolver.resolveValue(input.file, scope));

        const anchored = path.isAbsolute(resolvedPath)
            ? resolvedPath
            : path.join(context.workspace, resolvedPath);

        return readFileArg(input, anchored);
    }

    if (Array.isArray(value))
        return value.map(item => resolveInputValue(pluginHost, item, scope, context));

    if (value && typeof value === "object") {

        const walked: Record<string, unknown> = {};

        for (const [key, item] of Object.entries(value))
            walked[key] = resolveInputValue(pluginHost, item, scope, context);

        return walked;
    }

    // Typed: `retries: ${{ vars.retries }}` hands over the number 3,
    // not the string "3", so an arg schema can check it as one.
    return pluginHost.templateResolver.resolveValue(value, scope);
}

export function applySchema(pluginHost: PluginHost, 
        resolved: Record<string, unknown>,
        origins: Record<string, string>,
        scopes: Record<string, "workspace" | "profile">,
        schema: PluginArgSchema | undefined,
        plugin: string,
        passthrough = false): ResolvedInputs {

    if (!schema)
        return { success: true, args: resolved, origins, scopes };

    const withDefaults = { ...resolved };

    for (const [name, declared] of Object.entries(schema)) {

        if (withDefaults[name] === undefined && declared.default !== undefined) {

            withDefaults[name] = declared.default;
            origins[name] = "plugin manifest default";
        }

        const value = withDefaults[name];

        if (value === undefined) {

            if (declared.required)
                return { success: false, message: `Plugin '${plugin}' requires the arg '${name}'.` };

            continue;
        }

        if (!matchesType(pluginHost, value, declared.type))
            return {
                success: false,
                message: `Arg '${name}' of '${plugin}' must be a ${declared.type}, but got ${typeof value}.`
            };

        // Checked here as well as in the validator because this is
        // where a `${{ }}` expression has become a value.
        if (declared.options && !declared.options.includes(value as string))
            return {
                success: false,
                message: `Arg '${name}' of '${plugin}' is '${String(value)}', which is not one of: ` +
                    `${declared.options.join(", ")}.`
            };
    }

    const unknown = Object.keys(withDefaults).filter(name => !(name in schema));

    // A passthrough plugin hands on what it does not recognise - see
    // `Plugin.passthrough`. Declared args are still checked above.
    if (unknown.length && !passthrough)
        return {
            success: false,
            message: `Plugin '${plugin}' has no input named '${unknown[0]}'. ` +
                `It accepts: ${Object.keys(schema).join(", ") || "(none)"}.`
        };

    return { success: true, args: withDefaults, origins, scopes };
}

export function matchesType(pluginHost: PluginHost, value: unknown, type: PluginArgSchema[string]["type"]): boolean {

    switch (type) {

        case "string": return typeof value === "string";
        case "number": return typeof value === "number" && !Number.isNaN(value);
        case "boolean": return typeof value === "boolean";
        case "string[]": return Array.isArray(value) && value.every(item => typeof item === "string");
        // A map, not an array or null - both are `typeof "object"`.
        case "object": return typeof value === "object" && value !== null && !Array.isArray(value);

        // A list of anything. The plugin validates the elements.
        case "array": return Array.isArray(value);
    }
}
