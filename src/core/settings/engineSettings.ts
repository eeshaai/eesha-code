import * as fs from "fs/promises";
import { readFileSync } from "fs";
import * as path from "path";
import { SETTINGS_FILE, WORKFLOWS_DIR } from "../loader/constants";
import { type HookSetting } from "../hooks/hooks";
import { type MachineSetting } from "../machines/machines";
import { profileDirectory } from "../loader/profilePaths";
import { ConfigTemplating, resolveAnchorsOnly, resolveConfigValue, resolveVariables } from "../templating/configScope";
import { parseDeclared, readJson } from "./engineSettings/parse";
import { mapping, mergeEngineSettings, mergeVariables, names, variablesOf } from "./engineSettings/merge";

export { TOP_KEYS, SCHEMA_KEY, type SettingsScope, parseEngineSettings, readJson, parseDeclared, RETIRED_FLAGS } from "./engineSettings/parse";
export { mergeEngineSettings, mergeVariables } from "./engineSettings/merge";



/*
 * `settings.json` - the engine's one configuration file.
 *
 * Read from at most two places, most specific last:
 *
 *   1. `~/.eesha/settings.json`        - the person's
 *   2. `<workspaceFolder>/.eesha/settings.json` - the team's,
 *      committed and reviewed in PRs
 *
 * Merged per key, profile wins: when both files set the same key, the
 * person's own value is used. Whole-file-wins would make a person's
 * servers vanish the moment a repo commits any settings file.
 *
 * Every field has a default and both files are optional.
 *
 * A malformed file fails loudly, naming itself. The one silent path is
 * absence: a scope that declares nothing is the normal case.
 */

/**
 * The `sdd:` section, structurally loose on purpose. SDD validates its
 * own keys in `sddConfig.ts`; this layer only guarantees the section is
 * a mapping.
 */
export type SddSection = Record<string, unknown>;

/**
 * The `env:` section. Every variable reaches the agents, their MCP
 * servers, the shells Eesha Code starts and `${{ env.NAME }}`, except
 * the names `denied` lists - see `EnvService`.
 */
export interface EnvSettings {

    denied: string[];
}

/** The `ai:` section, split into its two roles. */
export interface AiSettings {

    /**
     * Per-plugin defaults, keyed by plugin reference - `"ai@1"`,
     * verbatim. What a plugin's args start from before a stage or task
     * says anything of its own.
     */
    defaults: Record<string, Record<string, unknown>>;

    /**
     * Which settings file supplied each default, mirroring `defaults`
     * key for key, so a log can name the file that set a value.
     */
    defaultSources: Record<string, Record<string, string>>;

    /**
     * Which of the two scopes supplied each default, mirroring
     * `defaults` key for key, so a log tag can say `ws` or `up`.
     */
    defaultScopes: Record<string, Record<string, "workspace" | "profile">>;

    /**
     * {@link defaults}, one file at a time - what each scope declared,
     * before the merge. SDD reads these apart because a style sits
     * between them: the team's workspace file, then the style, then the
     * person's profile file.
     */
    scopedDefaults?: {
        workspace: Record<string, Record<string, unknown>>;
        profile: Record<string, Record<string, unknown>>;
    };

    /**
     * `ai.providers` - the runtimes this org uses, in the order the
     * runtime picker shows them. Every id is a known runtime (ghcp,
     * claude, an `ai.acpAgents` id), checked when the settings load.
     * Absent when neither file declares it: every known runtime is on
     * offer. The profile's list replaces the workspace's whole.
     */
    providers?: string[];

    /**
     * MCP server declarations, standard `mcpServers` entry shape plus
     * the one engine key, `disabled`. Which tools a session gets is
     * chosen per task - `ai@1`'s `mcp:` arg. Each entry keeps the path
     * of the file that declared it, for error messages.
     */
    mcpServers: Record<string, SourcedServer>;

    /**
     * ACP agent declarations, keyed by the id a task's `provider:` names.
     * Each names the command that speaks the Agent Client Protocol on
     * stdio - `{ command, args?, env? }`. Validated by `AcpProvider`;
     * this layer only carries them with their source file.
     */
    acpAgents: Record<string, SourcedAcpAgent>;
}

/** A server declaration plus which settings file said it. */
export interface SourcedServer {

    server: unknown;

    /** The declaring file's path, for error messages. */
    source: string;
}

/**
 * The ACP agents every build ships, so `provider: kiro-cli` works with
 * nothing under `ai.acpAgents` - the same way `ghcp` and `claude` work
 * with nothing at all. Each id ends in `-cli` because that is what a
 * person recognises; "acp" is not a term everyone knows.
 *
 * A settings file that declares the same id replaces the entry
 * wholesale, exactly as a workspace entry replaces a profile one -
 * except `extensions`: an entry that leaves it out keeps the built-in
 * one's (see `resolveAcpAgent`), so replacing Kiro's command does not
 * silently switch off its credits and context meter.
 *
 * `kiro-cli` runs Kiro's v3 engine. Kiro's older v2 engine is not
 * offered.
 */
export const BUILT_IN_ACP_AGENTS: Readonly<Record<string, { command: string; args?: string[]; extensions?: string[] }>> = {
    "kiro-cli": { command: "kiro-cli", args: ["acp", "--agent-engine", "v3", "--auth-method", "cli"], extensions: ["kiro-v3"] },
    // `--disallow-temp-dir`: Copilot otherwise lets a tool into the system
    // temp folder without asking, so the folder boundary never sees it.
    "copilot-cli": { command: "copilot", args: ["--acp", "--stdio", "--disallow-temp-dir"], extensions: ["copilot-cli"] },
    "claude-cli": { command: "claude-agent-acp", extensions: ["claude-cli"] },
    "gemini-cli": { command: "gemini", args: ["--acp"] },
    "codex-cli": { command: "codex-acp" },
    "cursor-cli": { command: "grok", args: ["agent", "stdio"] },
    "opencode-cli": { command: "opencode", args: ["acp"] }
};

/** The `source` tag a {@link BUILT_IN_ACP_AGENTS} entry carries. */
export const BUILT_IN_SOURCE = "built-in";

/** An ACP agent declaration plus which settings file said it. */
export interface SourcedAcpAgent {

    agent: unknown;

    /** The declaring file's path, or `built-in`, for error messages. */
    source: string;
}

/**
 * Every feature flag the engine knows, with what it does.
 *
 * A flag lets a feature ship on its own switch: the code is in the
 * build and a person decides for themselves. Most start off - that is
 * how something half-finished or risky ships dark - and one that has
 * earned its place starts on instead, which is what
 * {@link FEATURES_ON_BY_DEFAULT} names. Listing them here is what makes
 * a typo in the file an error instead of a switch that silently never
 * fires.
 *
 * Adding one: a line here, a line in the JSON schema, and the reader
 * asks `settings.features.<name>`. Removing one: delete the line and
 * every read - a file that still names it then fails loudly, which is
 * the point.
 */
export const FEATURE_FLAGS = {

    /**
     * Put money - dollars, or another currency an ACP agent names - in
     * the usage card. Copilot's credits and premium requests are an
     * allowance rather than a sum anybody is charged, so they show
     * either way; see `QUOTA_UNITS`.
     *
     * Off for everyone by default. The figures are recorded either
     * way - this only decides whether they are drawn - so turning it
     * on shows the whole history back, including the runs made while
     * it was off.
     */
    sessionCost: "Show what a session cost in money, not just in credits, in the usage card.",

    /**
     * The "What changed" button on a spec document, and the red-and-green
     * view behind it.
     *
     * On by default. Off, the button is not offered and the document is
     * read as it stands.
     */
    docDiff: "Offer \"What changed\" on a spec document - the last run's changes in red and green.",

    /**
     * Steering files: `.md` files whose header says `inclusion:`, handed
     * to AI chats - `always` on every new chat, `fileMatch` on an SDD
     * implement wave whose `Files:` lines match, tagged ones through the
     * `steering` tool, `manual` ones on `@name` in a compose box. See
     * `core/agent/steering`.
     *
     * Off by default. Off, no file is looked for and no chat gets the
     * `steering` tool.
     */
    steering: "Hand the project's steering files (.md files with an 'inclusion:' header) to AI chats.",

    /**
     * Leave Copilot's premium requests out of what a call charged, and
     * keep its credits only. Copilot's usage event carries both whatever
     * plan the account is on - premium requests are the unit of a
     * fixed-quota plan, credits of a usage-billed one - so one of the two
     * is always a figure the account is not billed in.
     *
     * On by default. Off, both are recorded. Only calls made
     * while it is on lose the figure: history keeps what it recorded.
     */
    hideCopilotPremiumRequests: "Record only Copilot's credits, not its premium requests, for what a call charged.",

    /**
     * The Evaluator page. It sends one message to up to six variants
     * - a runtime, a model and a little setup each - and shows their
     * chats side by side, with a report of each one's numbers. Each
     * variant works in its own copy of the folder, with nobody asked.
     *
     * Off by default. Off, the page's link is hidden and its requests
     * are refused. Evaluations already made stay on disk.
     */
    evals: "Offer the Evaluator page, which sends one message to up to six runtimes or models at once, each in its own copy of the folder, and shows their chats side by side with a report of time, cost and tool calls.",

    /**
     * The fake runtime - see `FakeProvider`. It calls no model and costs
     * nothing: it writes sample drafts, asks one question, and ticks
     * the tasks handed to it. For tests and for trying SDD by hand.
     *
     * Off by default. On, "fake" is added to the runtimes the pickers
     * offer.
     */
    fakeRuntime: "Offer a fake runtime that calls no model and costs nothing. It writes sample drafts, asks one question and ticks tasks. For testing only.",

    /**
     * Background work - see `server/background`. The AI gets tools to
     * wake its own chat later (a wakeup) and to run a command in the
     * background that wakes the chat when it ends (a job). A workspace
     * gets repeating schedules: on the days and at the time set, a new
     * session starts in it with the message set.
     *
     * Off by default. Off, the AI gets none of these tools, no wakeup
     * or schedule fires, and the workspace page shows no Schedules card.
     * What is saved stays in ~/.eesha/background.json.
     */
    backgroundTasks: "Let the AI wake its chat later or when a background command ends, and let a workspace run a message on a schedule.",

    /**
     * ACP v2 with an ACP agent that speaks it - see
     * `acpProvider/acpV2.ts`. The ACP SDK calls v2 a preview that can
     * change in any release, and the first version here covers a chat's
     * turns only.
     *
     * Off by default. On, a new ACP session asks the agent for v2. An
     * agent that answers with v1 is started again on v1, and Eesha Code
     * remembers that until it restarts. A reopened chat always uses v1.
     */
    acpV2: "Talk ACP v2 to ACP agents that speak it (claude-agent-acp does). v2 is a preview that the ACP SDK says can change in any release. Other agents, and reopened chats, stay on ACP v1. For testing only."
} as const;

/** The `features:` section - every known flag, on or off. @see FEATURE_FLAGS */
export type FeatureFlags = { -readonly [Flag in keyof typeof FEATURE_FLAGS]: boolean };

/**
 * The flags that start on rather than off.
 *
 * A flag stays here once its feature is the way the panel is meant to
 * work and the switch is kept only so somebody can go back. Everything
 * not named here is off until a profile says otherwise.
 */
const FEATURES_ON_BY_DEFAULT: readonly (keyof FeatureFlags)[] = ["docDiff", "hideCopilotPremiumRequests"];

/**
 * What a file that declares no `features` means: every flag at its own
 * default. @see FEATURES_ON_BY_DEFAULT
 */
export function defaultFeatures(): FeatureFlags {

    return Object.fromEntries(
        Object.keys(FEATURE_FLAGS).map(
            name => [name, FEATURES_ON_BY_DEFAULT.includes(name as keyof FeatureFlags)])) as FeatureFlags;
}

export interface EngineSettings {

    sdd: SddSection;

    ai: AiSettings;

    env: EnvSettings;

    /**
     * Folders the workspace scan skips when the repository has no
     * `.gitignore` to say so itself. Names, not globs.
     */
    ignore: string[];

    /**
     * The `variables` section, both scopes merged one leaf at a time
     * and every expression in it settled. Each top-level key is read
     * bare - `${{ Team.Name }}` - from any file the engine resolves.
     */
    variables: Record<string, unknown>;

    /**
     * One line per leaf the profile file overrode in the workspace
     * file, naming the leaf and both files. For a log: the person
     * wrote a value and sees another, and this says why.
     */
    variableOverrides: string[];

    /**
     * The person's own debug switch. `false` unless the profile file
     * says otherwise.
     *
     * It also takes the directory limit off an ai@1 session: normally
     * an agent is held to its `cwd` and the workspace's open folders (see
     * `pathJail.ts`); with this on it may read and write anywhere the
     * person can. The session logs it.
     *
     * Profile scope only, which is what makes that safe: the file
     * cannot arrive with a clone, so a repository cannot unlock its own
     * limits. A workspace file that declares it is an error - see
     * `parseDeclared`.
     */
    debug: boolean;

    /**
     * The feature flags this run has on - every known flag, with
     * its own default for any neither file named. @see FEATURE_FLAGS
     *
     * Either file may set them, so a team can turn a feature on for
     * everyone in a repository. Merged per flag, profile winning.
     */
    features: FeatureFlags;

    /**
     * The person's hooks (docs/phase-2/1-hooks.md). Profile scope only,
     * like `debug`: a hook runs a command on this machine, so a file
     * that comes with a clone may not set one.
     */
    hooks: HookSetting[];

    /**
     * The person's machines (docs/phase-2/6-machines.md). Profile scope
     * only, like `hooks`: a machine runs a program on this computer.
     */
    machines: MachineSetting[];
}

/**
 * One file's declarations - only what it actually says, so the merge
 * can tell "declared empty" from "not declared".
 */
export interface DeclaredSettings {

    source: string;

    sdd?: SddSection;

    aiDefaults?: Record<string, Record<string, unknown>>;

    mcpServers?: Record<string, unknown>;

    acpAgents?: Record<string, unknown>;

    /** `ai.providers` as this file wrote it. @see AiSettings.providers */
    providers?: string[];

    envDenied?: string[];

    ignore?: string[];

    /** The file's `variables` section as written - nested, top-level names checked. */
    variables?: Record<string, unknown>;

    /** Profile scope only. @see EngineSettings.debug */
    debug?: boolean;

    /** Only the flags the file named. @see EngineSettings.features */
    features?: Partial<FeatureFlags>;

    /** Profile scope only. @see EngineSettings.hooks */
    hooks?: HookSetting[];

    /** Profile scope only. @see EngineSettings.machines */
    machines?: MachineSetting[];
}

/**
 * The scan fallback when no `.gitignore` exists - the usual build
 * output and tool folders. Replaceable per scope via
 * `defaultFoldersToIgnoreScanning`.
 */
export const DEFAULT_IGNORED_FOLDERS: readonly string[] = [
    "node_modules", ".git", ".vscode", ".idea", "TestResults",
    "bin", "obj", "dist", "out", "coverage", "build", "target",
    "logs", "tmp", "temp"
];

/** `<workspaceFolder>/.eesha` - where the team's settings.json lives. */
export function workspaceConfigOf(workspaceFolder: string): string {

    return path.join(workspaceFolder, WORKFLOWS_DIR);
}

export interface LoadSettingsOptions {

    /** Injected so tests never read the real home directory. */
    profileDir?: string;

    /** Reads a file, or undefined when there is no such file. Injected so a test never touches a disk. */
    readFile?: (filePath: string) => Promise<string | undefined>;

    /** What `${{ home }}` resolves to. Defaults to the real home directory. */
    home?: string;

    /** The machine environment `${{ env.NAME }}` reads. Injected only by tests. */
    processEnv?: Record<string, string | undefined>;
}

/**
 * The settings a run under `workspaceFolder` gets: both scopes read,
 * parsed, merged, defaults applied.
 *
 * `workspaceFolder` may be undefined - the profile scope is still read.
 */
/**
 * The profile's `debug` flag alone, read synchronously.
 *
 * For the one reader that cannot wait: the plugin registry is built
 * synchronously at startup, and whether user plugins are sandboxed is
 * decided there. Only the profile can declare `debug` (see
 * `parseDeclared`), so only that file is read. Anything unreadable or
 * malformed reads as false - the safe answer.
 */
export function profileDebugFlag(profileDir = profileDirectory()): boolean {

    try {

        const json = JSON.parse(readFileSync(path.join(profileDir, SETTINGS_FILE), "utf8")) as { debug?: unknown };

        return json?.debug === true;

    } catch {

        return false;
    }
}

/**
 * The profile's `env.denied` alone, read synchronously - for the shells
 * Eesha Code starts, which start at once and read it fresh each time.
 *
 * No file is an empty list. A file that is not JSON, or an `env` section
 * written wrong, throws: a deny list nobody can read must not let every
 * name through. A name written as an expression is skipped, as
 * {@link deniedIn} does.
 */
export function profileDenied(profileDir = profileDirectory()): string[] {

    const file = path.join(profileDir, SETTINGS_FILE);

    let text: string;

    try {

        text = readFileSync(file, "utf8");

    } catch (error) {

        if ((error as NodeJS.ErrnoException).code === "ENOENT")
            return [];

        throw error;
    }

    const json = readJson(text, file);

    if (json?.env === undefined)
        return [];

    const env = mapping(json.env, "env", file);

    if (env.denied === undefined)
        return [];

    return names(env.denied, "env.denied", file).filter(name => !name.includes("${{"));
}

export async function loadEngineSettings(
    workspaceFolder: string | undefined,
    options: LoadSettingsOptions = {}
): Promise<EngineSettings> {

    const read = options.readFile ?? readFileOrUndefined;

    const profilePath = path.join(options.profileDir ?? profileDirectory(), SETTINGS_FILE);

    const workspacePath = workspaceFolder
        ? path.join(workspaceConfigOf(workspaceFolder), SETTINGS_FILE)
        : undefined;

    const [profileText, workspaceText] = await Promise.all([
        read(profilePath),
        workspacePath ? read(workspacePath) : Promise.resolve(undefined)
    ]);

    const profileJson = profileText !== undefined ? readJson(profileText, profilePath) : undefined;

    const workspaceJson = workspaceText !== undefined && workspacePath
        ? readJson(workspaceText, workspacePath)
        : undefined;

    /*
     * The deny list is read from the raw JSON of both scopes before
     * either file resolves: the veto must be known before any
     * `${{ env.X }}` resolves, and a personal deny has to hold while
     * the workspace file resolves.
     */
    const templating: ConfigTemplating = {
        workspaceFolder,
        home: options.home,
        processEnv: options.processEnv,
        denied: [...deniedIn(profileJson), ...deniedIn(workspaceJson)]
    };

    /*
     * The variables are settled first, from the raw JSON of both
     * scopes, because every other value in either file may read them.
     * Merged before settling, so a profile variable can be built from a
     * workspace one and the other way round. Checked here with the same
     * rules `parseDeclared` applies, so a bad name fails naming its
     * file before anything reads it.
     */
    const declaredVariables = [
        profileJson?.variables !== undefined ? variablesOf(profileJson.variables, profilePath) : undefined,
        workspaceJson?.variables !== undefined && workspacePath
            ? variablesOf(workspaceJson.variables, workspacePath)
            : undefined
    ];

    if (declaredVariables.some(Boolean))
        templating.variables = resolveVariables(
            mergeVariables(declaredVariables[0], declaredVariables[1]).variables,
            `'variables' in ${[profilePath, workspacePath].filter(Boolean).map(one => `'${one}'`).join(" / ")}`,
            templating);

    return mergeEngineSettings(
        profileJson !== undefined
            ? parseDeclared(
                resolved(profileJson, profilePath, templating), profilePath, "profile")
            : undefined,
        workspaceJson !== undefined && workspacePath
            ? parseDeclared(
                resolved(workspaceJson, workspacePath, templating), workspacePath, "workspace")
            : undefined);
}

/**
 * One file with its expressions resolved - all of them, except the env
 * reads inside `ai.mcpServers` and `ai.acpAgents`.
 *
 * A task's own `env:` values win there, and they do not exist when a
 * settings file is read. So those subtrees get their anchors and keep
 * their env reads; `resolveMcpServers` / `AcpProvider` answer them
 * later.
 */
function resolved(
    json: Record<string, unknown>,
    source: string,
    templating: ConfigTemplating
): Record<string, unknown> {

    const ai = json.ai;

    const isSection = !!ai && typeof ai === "object" && !Array.isArray(ai);

    const servers = isSection ? (ai as Record<string, unknown>).mcpServers : undefined;
    const acpAgents = isSection ? (ai as Record<string, unknown>).acpAgents : undefined;

    if (servers === undefined && acpAgents === undefined)
        return resolveConfigValue(json, source, templating);

    // Deleted rather than set to `undefined`: `parseDeclared` reads
    // "declared" from the key being present.
    const withoutDeferred = { ...(ai as Record<string, unknown>) };

    delete withoutDeferred.mcpServers;
    delete withoutDeferred.acpAgents;

    const rest = resolveConfigValue({ ...json, ai: withoutDeferred }, source, templating);

    return {
        ...rest,
        ai: {
            ...(rest.ai as Record<string, unknown>),
            ...(servers !== undefined
                ? { mcpServers: resolveAnchorsOnly(servers, source, templating) }
                : {}),
            ...(acpAgents !== undefined
                ? { acpAgents: resolveAnchorsOnly(acpAgents, source, templating) }
                : {})
        }
    };
}

/**
 * `env.denied` as a file declares it, before resolution.
 *
 * Forgiving where {@link parseDeclared} is strict: this runs before
 * validation, so a malformed list must fall through to the real error.
 * A name written as an expression is skipped - a deny list cannot gate
 * its own resolution.
 */
function deniedIn(json: Record<string, unknown> | undefined): string[] {

    const env = json?.env;

    if (!env || typeof env !== "object" || Array.isArray(env))
        return [];

    const denied = (env as Record<string, unknown>).denied;

    if (!Array.isArray(denied))
        return [];

    return denied.filter(
        (name): name is string => typeof name === "string" && !name.includes("${{"));
}

async function readFileOrUndefined(filePath: string): Promise<string | undefined> {

    try {

        return await fs.readFile(filePath, "utf8");

    } catch (error) {

        if ((error as NodeJS.ErrnoException).code === "ENOENT")
            return undefined;

        throw new Error(
            `Could not read '${filePath}': ${error instanceof Error ? error.message : String(error)}`);
    }
}
