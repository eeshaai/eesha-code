import * as fs from "fs";
import * as path from "path";
import { AgentProviders } from "../AgentProvider";
import { AgentSessions } from "../AgentSessions";
import { loadEngineSettings } from "../../settings/engineSettings";

export { createExecute } from "./execute";
export { errorDetail } from "./turn";



/**
 * `ai@1` - runs an agent session in the workspace, on whichever provider
 * the task names.
 *
 * Part of the engine, not the plugin library: every spec phase runs on
 * it, its conversations outlive the tasks that start them, and surfaces
 * react to its events.
 *
 * The vendor is an argument (`provider:`), not a separate task id, so
 * one manifest serves every vendor.
 *
 * It enforces no gate and has no read-only preset. To review output
 * before the next task runs, put `trigger: manual` on that task. A
 * session that must not touch the repository says so in `deny`.
 */
export type AgentInputs = {

    prompt: string;

    /**
     * Which registered provider runs the session. The manifest defaults
     * it; `deps.provider` covers a caller that bypassed the host.
     */
    provider?: string;

    model?: string;

    /** Named documents laid into the session before the prompt - see the manifest. */
    context?: Record<string, unknown>;

    /**
     * Files the session may open, rather than content pasted into the
     * prompt. Absolute paths, not necessarily inside the working
     * directory - an instruction file shipped with Eesha Code is a
     * valid attachment.
     */
    attachments?: { path: string; name?: string }[];

    /**
     * Start the session and return its id without waiting for the turn.
     *
     * The agent still does the work. The session goes to the engine's
     * registry, which holds it until it goes idle, and a surface can
     * offer to open it. Nothing is verified afterwards, because nothing
     * has happened yet when this returns.
     */
    detach?: boolean;

    /**
     * Delete the provider's stored conversation once the task succeeds.
     *
     * Defaulted false by the manifest. Only a successful, waited session
     * is ever deleted: a failed one is the conversation most worth
     * reopening, and a detached one was started for a person to join.
     */
    cleanup?: boolean;

    /** The file the session must produce - told to the agent, verified on disk after. */
    target?: string;

    /**
     * Standing instruction for every turn, appended to the provider's own
     * guardrails rather than replacing them - see {@link
     * AgentSessionConfig.systemInstructions}.
     *
     * Either the text itself, or `file://` followed by a full path -
     * built from this build's own path variables (`${{ workspaceFolder
     * }}`, `${{ workspaceConfig }}`, `${{ home }}`, `${{ cwd }}`; see
     * `TemplateResolver`), already resolved by the time this plugin sees
     * it, since a workflow file and a style's `ai:` are both read through
     * the same templating - so this plugin only ever opens a path, never
     * writes one out itself. Read once, when the session starts.
     */
    systemInstructions?: string;

    /**
     * The plan whose checkboxes the session may tick with the
     * `task_done` tool - see `AgentSessionConfig.plan`. Relative to the
     * working directory unless absolute.
     */
    plan?: string;

    /**
     * The plan the session is writing, whose draft the `check_plan` tool
     * reads - see `AgentSessionConfig.checkPlan`. Relative to the
     * working directory unless absolute.
     */
    checkPlan?: string;

    /**
     * The files this session is known to work on, relative to the
     * working directory - an SDD implement wave's `Files:` lines. A
     * `fileMatch` steering file whose pattern matches one of them is
     * attached to the first message.
     */
    files?: string[];

    /**
     * Files this session may not write, relative to the working
     * directory unless absolute - see `AgentSessionConfig.refuseWrites`.
     */
    refuseWrites?: string[];

    /**
     * Hold the session after this turn instead of disposing it, so a
     * later call naming this run's session id as `continueSession` can
     * pick the same conversation back up. Off by default.
     */
    keep?: boolean;

    /**
     * An id from an earlier `keep: true` run.
     *
     * Looked up in the held-session registry before a new session is
     * built. Found: this turn runs on it, so the agent has its own memory
     * of the earlier conversation on top of what the prompt supplies.
     * Not found: a new session starts.
     */
    continueSession?: string;

    /** A short human title, sent as the prompt's first line - what a chat history names the session. */
    title?: string;

    /**
     * The prompt is already the whole message - send it exactly as given.
     *
     * Off, this plugin builds the message itself: title, `context`
     * documents, prompt, then the `target` instruction. That composed
     * text is what gets logged. A rerun handing back the edited log text
     * is handing back an already-composed message; composing it again
     * would repeat the title, documents and target instruction.
     *
     * `attachments` are unaffected: they are files, not prompt text.
     */
    verbatim?: boolean;

    /**
     * What the log shows as the message, when it is not what is sent - a
     * chat gone back to an earlier message puts a note in front of what
     * the person typed, and shows only what they typed. Read only with
     * `verbatim`. Not in the manifest: only the chat puts it here.
     */
    shown?: unknown;

    /**
     * Nobody typed this message: Eesha Code sent it itself - a wakeup, a
     * background job's end (see `server/background`). So no `@name` in
     * it pulls in a steering file: a command's output is full of `@`
     * words, and none of them is the person asking for one. Not in the
     * manifest: only the chat puts it here.
     */
    automatic?: unknown;

    /**
     * A person is watching this session in a panel and can answer a
     * question the agent asks.
     *
     * Off by default: a question with nobody to answer it must not wait.
     * See `AgentSessionConfig.interactive` for what the provider does
     * with each setting. A workflow file that sets it owes the run a
     * person at the panel.
     */
    interactive?: boolean;

    /**
     * The agent's own mode (Kiro v3's `spec`, `plan`...), picked in the
     * compose box - see `AgentSessionConfig.agentMode`. Not in the
     * manifest: only the pick puts it here.
     */
    agentMode?: unknown;

    /**
     * How hard the model thinks, picked in the compose box - see
     * `AgentSessionConfig.effort`. Not in the manifest, like `agentMode`.
     */
    effort?: unknown;

    /**
     * Which of settings.json's MCP servers, and which of their tools,
     * this session gets. Both allowlists, both optional, absence means
     * all. Shape-checked here; whether the names exist is checked where
     * the declarations are. See `McpSelection`.
     */
    mcp?: unknown;

    /**
     * Anything the manifest does not declare, handed to the provider as
     * written. The manifest is `passthrough: true`, so an undeclared arg
     * arrives here instead of failing the task.
     */
    [key: string]: unknown;
};

export interface AgentPluginDeps {

    providers: AgentProviders;

    /** Where a detached conversation goes when the task is done with it. */
    sessions: AgentSessions;

    /**
     * The provider a task that names none runs on. A fallback for direct
     * callers (a test, or SDD assembling a task by hand); the manifest
     * already defaults `provider:` for anything coming through the host.
     */
    provider: string;

    /**
     * How long a detached session is held if it never reports idle.
     * Injected so a test does not have to outlive it.
     */
    maxHoldMs?: number;

    /**
     * Whether the `steering` feature flag is on. Read from `settings.json`
     * when not given; injected so a test does not read this machine's
     * profile.
     */
    steeringOn?: () => Promise<boolean>;
}

/**
 * The `steering` flag from `settings.json`. Off when the settings cannot
 * be read: the provider reads the same file and says what is wrong with it.
 */
export async function steeringFlag(deps: AgentPluginDeps): Promise<boolean> {

    if (deps.steeringOn)
        return deps.steeringOn();

    try {

        return (await loadEngineSettings(deps.providers.workspaceFolder())).features.steering;

    } catch {

        return false;
    }
}

/**
 * The args this plugin reads itself. Everything else is the provider's.
 *
 * A list rather than the manifest's own keys, so a documentation edit
 * to the manifest cannot change what runs.
 */
const OWN_ARGS = new Set([
    "prompt", "provider", "model",
    "context", "attachments", "detach", "cleanup", "target", "title",
    "mcp", "keep", "continueSession", "interactive", "verbatim", "shown", "automatic",
    "systemInstructions", "plan", "checkPlan", "files", "refuseWrites", "agentMode", "effort"
]);

/** The value `systemInstructions` names a file rather than holding text itself. */
const FILE_PREFIX = "file://";

/**
 * `systemInstructions`, resolved to plain text - the file read now, once,
 * so `extraFrom` never sees it (it is an own arg, not passthrough) and
 * every provider downstream gets text rather than a path it would each
 * have to open itself.
 *
 * A relative path is read against `cwd`, the session's own working
 * directory - the same root `target` resolves against a few lines above
 * this function's callers. A style or workflow wanting a file elsewhere
 * writes a full path with this build's own path variables, already
 * resolved by the time this plugin sees the arg.
 */
export function resolveSystemInstructions(value: unknown, cwd: string): string | undefined {

    if (value === undefined || value === null)
        return undefined;

    if (typeof value !== "string" || !value.trim())
        throw new Error("'systemInstructions' must be text, or 'file://' followed by a path.");

    if (!value.startsWith(FILE_PREFIX))
        return value;

    const named = value.slice(FILE_PREFIX.length).trim();

    if (!named)
        throw new Error("'systemInstructions: file://' names no path.");

    const resolved = path.isAbsolute(named) ? named : path.join(cwd, named);

    try {

        return fs.readFileSync(resolved, "utf8");

    } catch {

        throw new Error(`'systemInstructions: ${value}' names a file that could not be read: ${resolved}.`);
    }
}

/**
 * What this registry is holding instead, named. Nothing held means
 * something let the session go; something else held means the id moved.
 */
export function held(sessions: AgentSessions): string {

    const ids = sessions.all().map(entry => entry.id);

    return ids.length
        ? `Held now: ${ids.slice(0, HELD_NAMED).join(", ")}${ids.length > HELD_NAMED ? " and others" : ""}.`
        : "Nothing is held now.";
}

/** How many held ids a diagnostic names before it stops listing. */
const HELD_NAMED = 5;

/**
 * What became of a session that could not be continued, as one clause.
 * A session this server ended and one it never held have different
 * causes and different fixes.
 */
export function departure(sessions: AgentSessions, id: string): string {

    const gone = sessions.departureOf(id);

    if (!gone)
        return "this server has never held it, so it belongs to a server that has since stopped.";

    const what = gone.reason === "ended" ? "it was ended"
        : gone.reason === "forgotten" ? "it was deleted"
            : "it was replaced";

    return `${what} ${ago(gone.at)}.`;
}

/** How long ago something happened, in the coarsest unit that still says. */
function ago(at: number): string {

    const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));

    return seconds < 90 ? `${seconds}s ago` : `${Math.round(seconds / 60)}m ago`;
}

/**
 * Args this plugin does not recognise, for the provider. Undefined when
 * there are none, so a provider can tell "nothing passed" from "an empty
 * map passed".
 */
export function extraFrom(args: AgentInputs): Record<string, unknown> | undefined {

    const extra = Object.fromEntries(
        Object.entries(args).filter(([name]) => !OWN_ARGS.has(name)));

    return Object.keys(extra).length ? extra : undefined;
}

/**
 * The prompt the session actually receives: the context documents, each
 * under a named delimiter, then the instructions.
 *
 * Instructions go last: the nearest text is the one an agent weights
 * most. Documents that resolved empty (an `optional:` file that was not
 * there) are left out, because an empty section invites the agent to
 * remark on it.
 */
export function withContext(prompt: string, context: Record<string, unknown> | undefined): string {

    const documents = Object.entries(context ?? {})
        .map(([name, value]) => [name, typeof value === "string" ? value : JSON.stringify(value, null, 2)] as const)
        .filter(([, text]) => text.trim().length > 0);

    if (!documents.length)
        return prompt;

    const sections = documents.map(([name, text]) =>
        `=== DOCUMENT: ${name} ===\n\n${text.trim()}`);

    return `${sections.join("\n\n")}\n\n=== INSTRUCTIONS ===\n\n${prompt}`;
}

/**
 * Appends the target to the instructions, last, where a model weights
 * hardest.
 *
 * The path stays relative, but the working directory it is relative to
 * is named. A bare relative path can be resolved against the wrong
 * repository; an absolute one would put a machine's directory layout
 * into a chat transcript.
 *
 * `config.target` (see {@link AgentSessionConfig.target}) says the same
 * thing again on a provider's own system-prompt channel, where it
 * survives a session that goes on to read a great deal before writing
 * anything. This paragraph is what a provider with no such channel
 * still has - never removed on the strength of the other one existing.
 */
export function withTarget(prompt: string, target: string | undefined, cwd: string): string {

    if (!target)
        return prompt;

    return `${prompt}\n\n## Target\n\n` +
        `Write the finished document to \`${target}\`, relative to the working directory ` +
        `this session was started in (\`${cwd}\`) - not to wherever a shell happens to be. ` +
        `Create the file if it does not exist; overwrite it if it does.`;
}
