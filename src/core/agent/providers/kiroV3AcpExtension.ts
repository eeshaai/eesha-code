import type { AcpPermissionToolCall } from "./acpApproval";
import type { AcpExtension, AcpExtensionSession, AcpExtensionTurn, AcpSessionSetup } from "./acpExtensions";
import { AGENT_CAPABILITIES } from "./acpNotes";
import { answerCompactSelect, compactKiroV3 } from "./kiroV3AcpExtension/compact";
import { answerKiroV3McpQuestion, answerKiroV3Question, isKiroV3Question } from "./kiroV3AcpExtension/question";
import { askKiroV3Usage, readKiroV3Info, readKiroV3ShellOutput, steerKiroV3, stopKiroV3Command } from "./kiroV3AcpExtension/turn";
import { heldMcpGovernance, heldMcpStatus, openKiroV3SignInPage, readKiroV3McpGovernance, readKiroV3McpStatus, signInKiroV3Mcp } from "./kiroV3AcpExtension/mcp";
import { heldWarnings, kiroMetaOf, kiroV3AgentFileErrorText, kiroV3ModeNotFoundText, kiroV3RateLimitText, kiroV3SystemText, textOf, warning } from "./kiroV3AcpExtension/notices";

export { answerCompactSelect, compactKiroV3, planCompactCut, readCompactAsk } from "./kiroV3AcpExtension/compact";
export { answerKiroV3McpQuestion, answerKiroV3Question, isKiroV3Question } from "./kiroV3AcpExtension/question";
export { readKiroV3McpStatus, withoutSignInLinks, signInKiroV3Mcp, openKiroV3SignInPage, readKiroV3McpGovernance, kiroV3GovernanceText, kiroV3McpText, kiroV3McpList } from "./kiroV3AcpExtension/mcp";
export { kiroV3SystemText, kiroV3RateLimitText, kiroV3ModeNotFoundText, kiroV3AgentFileErrorText } from "./kiroV3AcpExtension/notices";
export { steerKiroV3, stopKiroV3Command, readKiroV3Steering, kiroV3FallbackText, kiroV3QueuedText, readKiroV3Info, askKiroV3Usage, readKiroV3ShellOutput } from "./kiroV3AcpExtension/turn";



/**
 * Kiro CLI's v3 engine (`kiro-cli acp --agent-engine v3 --auth-method
 * cli`, "KAS") - the `kiro-v3` extension.
 *
 * This is the only Kiro engine Eesha Code runs: the `kiro-cli` runtime.
 *
 * Observed on KAS 0.66.8, and checked against kiro-cli 3.6.2 and Kiro's
 * guide for ACP clients (https://kiro.dev/docs/cli/v3/acp-migration/).
 * Every field is still read as optional.
 *
 * What the usage card needs rides on standard `session/update`s - a
 * `session_info_update` whose `_meta.kiro.kind` says what it is:
 *
 *   - `context_usage`: `usagePercentage` (0-100), several times a turn.
 *     Most also carry `breakdown` - the parts of the window, tokens
 *     only, with tools as `builtin` and `mcp` totals and no per-tool
 *     list.
 *   - `turn_completion`: `promptTurnSummaries` - a list of
 *     `{ usage, unit, unitPlural }` (unit `credit`) - and `elapsedTime`
 *     in milliseconds. What that turn charged, before the
 *     `session/prompt` response.
 *
 * No window size is worked out. v3's token counts do not
 * match its own percentage - "Your prompts" read 0 tokens as 1.9%, and
 * the size they implied ran from 149k to 1M within one session - so the
 * share is Kiro's own and the parts are token counts beside it.
 *
 * On `session/load`, v3 replays each old turn's updates, `replay: true`
 * on each. They arrive before the load answers, when nothing is
 * listening yet; they are skipped here as well, so a replay can never
 * charge a turn twice.
 *
 * The account's usage is `_kiro/account/getUsage`, asked after each turn.
 *
 * Kiro's warnings, one log line each (read from KAS 0.66.70's own code,
 * kiro-cli 3.0.0) - see {@link kiroV3SystemText} and the readers below:
 * its own notices (a model swapped for one the account has, MCP servers
 * still starting), running out of model capacity, a model switched
 * mid-turn, a turn waiting for another session, and a mode Kiro does not
 * have. One that comes before the first message is held until then,
 * like the MCP line.
 */
export const KIRO_V3_INFO = "session_info_update";

export const KIRO_V3_USAGE = "_kiro/account/getUsage";

export const KIRO_V3_MCP_STATUS = "_kiro/mcp/status";

export const KIRO_V3_MCP_GOVERNANCE = "_kiro/mcp/governance_disabled";

export const KIRO_V3_SYSTEM_NOTIFY = "_kiro/system/notify";

export const KIRO_V3_RATE_LIMIT = "_kiro/error/rate_limit";

export const KIRO_V3_MODE_NOT_FOUND = "_kiro/customAgent/not_found";

export const KIRO_V3_AGENT_FILE_ERROR = "_kiro/customAgent/config_error";

export const KIRO_V3_STEER = "_session/steer";

export const KIRO_V3_MCP_RESET = "_kiro/mcp/resetServer";

export const KIRO_V3_OPEN_URL = "_kiro/openExternalUrl";

export const KIRO_V3_SHELL_OUTPUT = "_kiro/tools/content_chunk";

export const KIRO_V3_JOB_MOVE = "_kiro/job/moveToBackground";

export const KIRO_V3_JOB_CANCEL = "_kiro/job/cancel";

/**
 * Kiro's question before it compacts, by hand or by itself: the
 * conversation as a list, and the client picks what to cut. Kiro sends it
 * only to a client that says `compactionSelect` on `initialize`
 * (kiro-cli 3.11.1, seen live). An older Kiro never asks and writes its
 * summary. See {@link answerCompactSelect}.
 */
export const KIRO_V3_COMPACT_SELECT = "_kiro/compaction/select";

/** How long Kiro waits for the answer. When it compacts by itself it waits less: 15 seconds at most, 3 when the window is almost full. */
export const KIRO_V3_SELECT_WAIT_MS = 15_000;

/** A question from Kiro to the person - see {@link answerKiroV3Question}. */
export const KIRO_V3_QUESTION = "_kiro/userInput";

/** A question from an MCP server to the person - see {@link answerKiroV3McpQuestion}. */
export const KIRO_V3_MCP_QUESTION = "_kiro/mcp/elicitation";

/** Session notes this file keeps - see `AcpExtensionTurn.note`. */
export const HELD = "kiro.v3.held";
export const PARTS = "kiro.v3.parts";
export const NO_USAGE = "kiro.v3.noUsage";
export const MCP_LAST = "kiro.v3.mcp.last";
export const MCP_SHOWN = "kiro.v3.mcp.shown";
export const MCP_LIST = "kiro.v3.mcp.list";
export const GOVERNANCE_LAST = "kiro.v3.mcp.governance.last";
export const GOVERNANCE_SHOWN = "kiro.v3.mcp.governance.shown";
export const STARTED = "kiro.v3.started";
export const STEERING = "kiro.v3.steering";
export const SIGN_IN_ASKED = "kiro.v3.signIn.asked";
export const SIGN_IN_OPENED = "kiro.v3.signIn.opened";

export const kiroV3Extension: AcpExtension = {

    vendor: "Kiro (v3 engine)",

    updates: {
        [KIRO_V3_INFO]: (update, turn) => readKiroV3Info(update, turn)
    },

    notifications: {
        [KIRO_V3_MCP_STATUS]: (params, turn) => readKiroV3McpStatus(params, turn),
        [KIRO_V3_MCP_GOVERNANCE]: (params, turn) => readKiroV3McpGovernance(params, turn),
        [KIRO_V3_SYSTEM_NOTIFY]: (params, turn) => warning(KIRO_V3_SYSTEM_NOTIFY, params, kiroV3SystemText(params), turn),
        [KIRO_V3_RATE_LIMIT]: (params, turn) => warning(KIRO_V3_RATE_LIMIT, params, kiroV3RateLimitText(params), turn),
        [KIRO_V3_MODE_NOT_FOUND]: (params, turn) => warning(KIRO_V3_MODE_NOT_FOUND, params, kiroV3ModeNotFoundText(params), turn),
        [KIRO_V3_AGENT_FILE_ERROR]: (params, turn) => warning(KIRO_V3_AGENT_FILE_ERROR, params, kiroV3AgentFileErrorText(params), turn),
        [KIRO_V3_SHELL_OUTPUT]: (params, turn) => readKiroV3ShellOutput(params, turn)
    },

    // Kiro sends `_kiro/openExternalUrl` only to a client that says it
    // takes it - see {@link openKiroV3SignInPage}. And a command's output
    // while it runs only to a client that says `streamingShellContent` -
    // see {@link readKiroV3ShellOutput}. And before it compacts, Kiro asks
    // what to cut only a client that says `compactionSelect` - see
    // {@link answerCompactSelect}. And its questions come as questions
    // only to a client that says `userInput` - see
    // {@link answerKiroV3Question}.
    clientMeta: { kiro: { openExternalUrl: true, streamingShellContent: true, userInput: true, compactionSelect: { timeoutMs: KIRO_V3_SELECT_WAIT_MS } } },

    liveOutput: true,

    requests: {
        [KIRO_V3_OPEN_URL]: (params, session) => openKiroV3SignInPage(params, session),
        [KIRO_V3_COMPACT_SELECT]: (params, session) => answerCompactSelect(params, session),
        [KIRO_V3_QUESTION]: (params, session) => answerKiroV3Question(params, session),
        [KIRO_V3_MCP_QUESTION]: (params, session) => answerKiroV3McpQuestion(params, session)
    },

    isQuestion: update => isKiroV3Question(update),

    // Only Spec, Quick Spec and Bug Fix have `user_input`.
    hostAskTool: true,

    signInMcp: (session, server) => signInKiroV3Mcp(session, server),

    steer: (session, text) => steerKiroV3(session, text),

    stopCommand: (session, callId, text) => stopKiroV3Command(session, callId, text),

    afterTurn: async session => {

        const event = await askKiroV3Usage(session);

        return event ? [event] : [];
    },

    // The same ask at the start, so the account shows before the first
    // turn ends. And the MCP servers' state as it stood when the session
    // opened - reported before anything was listening. The org turning
    // MCP off comes first: it is why the status line may say nothing.
    // Then Kiro's warnings from before the first message, in the order
    // they came.
    atStart: async session => {

        const governance = heldMcpGovernance(session);
        const mcp = heldMcpStatus(session);
        const warnings = heldWarnings(session);
        const event = await askKiroV3Usage(session);

        return [...(governance ? [governance] : []), ...(mcp ? [mcp] : []), ...warnings, ...(event ? [event] : [])];
    },

    modelMultiplier: choice => kiroV3RateMultiplier(choice),

    permissionAnswer: params => kiroV3TurnApproval(params),

    compact: (session, summarise) => compactKiroV3(session, summarise),

    compactCutsFirst: true,

    canCompact: session => kiroV3Lists(session, KIRO_V3_COMPACT),

    // kiro-cli 2.24.1: `autopilot` "on" runs tools without asking, "off"
    // asks before file changes. Off: a tool call Kiro never
    // asks about never reaches our folder boundary. The provider answers
    // every request itself, after the boundary check.
    permissionOption: { id: "autopilot", value: "off" },

    sessionMeta: setup => kiroV3SessionMeta(setup),

    toolName: (toolCall, request) => kiroV3ToolName(toolCall, request),

    mcpServer: request => kiroV3McpServer(request),

    subagents: {
        from: update => kiroV3SubagentOf(update),
        started: update => kiroV3SubagentStarted(update)
    }
};

/** Kiro's own data on a standard update: `_meta.kiro`. */
function kiroV3Meta(update: unknown): Record<string, unknown> | undefined {

    const kiro = (update as { _meta?: { kiro?: unknown } } | undefined)?._meta?.kiro;

    return kiro && typeof kiro === "object" ? kiro as Record<string, unknown> : undefined;
}

/**
 * The sub agent that sent an update. Kiro puts the sub agent's id in
 * `_meta.kiro.agentSubtaskId` on its text and its tool calls, and sends
 * them in the main session (kiro-cli 3.8.2, seen live and in its code).
 *
 * Exported for tests.
 */
export function kiroV3SubagentOf(update: unknown): string | undefined {

    const id = kiroV3Meta(update)?.agentSubtaskId;

    return typeof id === "string" && id ? id : undefined;
}

/**
 * The sub agent a call starts. Kiro marks that call with
 * `_meta.kiro.kind` "agent-subtask" and the new sub agent's id; the
 * call's input names the sub agent (`general-task-execution`).
 *
 * Exported for tests.
 */
export function kiroV3SubagentStarted(update: unknown): { id: string; name?: string } | undefined {

    if (kiroV3Meta(update)?.kind !== "agent-subtask")
        return undefined;

    const id = kiroV3SubagentOf(update);

    if (!id)
        return undefined;

    const name = (update as { rawInput?: { name?: unknown } } | undefined)?.rawInput?.name;

    return typeof name === "string" && name.trim() ? { id, name: name.trim() } : { id };
}

/** The steering entry our standing instructions go in - see {@link kiroV3SessionMeta}. */
export const KIRO_V3_STEERING_NAME = "eesha";

/**
 * The standing instructions as one steering file Kiro is handed with the
 * session: `_meta.kiro.steering` on `session/new` and `session/load`,
 * `{ name, inclusion, content }` each (read from kiro-cli 3.2.1's own
 * code). Kiro puts steering into its system prompt beside its own
 * default one, so it holds after a compact. Nothing for empty
 * instructions.
 *
 * Kiro v3 has no way to take a tool away short of its own agent, which
 * replaces Kiro's default prompt - so the tools are refused at the
 * permission request instead (see {@link kiroV3ToolName}).
 *
 * Kiro drops the whole `_meta.kiro` when one field in it is wrong, so
 * only two are sent: `steering`, inside its limit of 1,000,000
 * characters, and the switch for Kiro's own memory, when the host says
 * what it may do. `reflection` stays off: it is Kiro saving memories by
 * itself after a turn (its own code), which nobody would be told of.
 *
 * Exported for tests.
 */
export function kiroV3SessionMeta(setup: AcpSessionSetup): Record<string, unknown> {

    const content = setup.instructions.trim().slice(0, KIRO_STEERING_LIMIT);

    const kiro = {
        ...(content ? { steering: [{ name: KIRO_V3_STEERING_NAME, inclusion: "always", content }] } : {}),
        ...(setup.runtimeMemory ? { settings: { memory: { mode: KIRO_MEMORY_MODES[setup.runtimeMemory], reflection: false } } } : {})
    };

    return Object.keys(kiro).length ? { kiro } : {};
}

/** Kiro's own words for what it may do with its memory. */
const KIRO_MEMORY_MODES = { off: "disabled", read: "read_only", write: "read_write" } as const;

const KIRO_STEERING_LIMIT = 1_000_000;

/** Kiro v3's own tool titles, by tool name (kiro-cli 3.2.1's own code). */
const KIRO_V3_TITLES: Readonly<Record<string, string>> = {
    "replace in file": "str_replace",
    "write file": "fs_write",
    "append to file": "fs_append"
};

/**
 * Kiro v3's own name for the tool behind a permission request.
 *
 * Kiro sends it: every permission request has the tool's own id as
 * `_meta.kiro.toolId` - `str_replace`, `fs_write`, the names
 * `toolsOff` takes (read from kiro-cli 3.6.2's own code). Some
 * `tool_call` updates carry the same field. Kiro's guide for ACP
 * clients says never to work a tool out from its title, so the id is
 * read first.
 *
 * Without it (an older Kiro) the name is worked out as before: the
 * call's input - `str_replace` takes `oldStr` and `newStr` - and then
 * a title that is one of Kiro's own ("Replace in File"). Only ever used
 * to refuse a tool or to name it in the log, never to allow one.
 *
 * Exported for tests.
 */
export function kiroV3ToolName(toolCall: AcpPermissionToolCall | undefined, request?: unknown): string | undefined {

    const id = textOf(kiroMetaOf(request)?.toolId) ?? textOf(kiroMetaOf(toolCall)?.toolId);

    if (id)
        return id;

    const input = toolCall?.rawInput;

    if (input && typeof input === "object" && "oldStr" in input && "newStr" in input)
        return "str_replace";

    const title = toolCall?.title?.trim().toLowerCase();

    return title ? KIRO_V3_TITLES[title] : undefined;
}

/**
 * The MCP server a permission request is about: Kiro names it in
 * `_meta.kiro.mcpTool.identity.serverName` (seen on kiro-cli 3.10.1). The
 * title ("@server/tool") is not read: it is only words for a person.
 *
 * Exported for tests.
 */
export function kiroV3McpServer(request: unknown): string | undefined {

    const tool = kiroMetaOf(request)?.mcpTool as { identity?: { serverName?: unknown } } | null | undefined;

    return textOf(tool?.identity?.serverName);
}

export const KIRO_V3_COMPACT = "_kiro/session/compact";

/**
 * Whether Kiro says it has one of its own requests: the list it sends on
 * `initialize` as `agentCapabilities._meta.kiro.extensionMethods`. Kiro's
 * guide for ACP clients says to call only what is on it.
 *
 * Not every request is: kiro-cli 3.6.2 answers `_kiro/account/getUsage`
 * and `_kiro/mcp/resetServer` but does not list them (its own code), so
 * only a request that is on the list is held to it - today, compact.
 * Without a list (an older Kiro) every request counts as there.
 *
 * Exported for tests.
 */
export function kiroV3Lists(session: AcpExtensionTurn, method: string): boolean {

    const listed = kiroMetaOf(session.noted(AGENT_CAPABILITIES))?.extensionMethods;

    return !Array.isArray(listed) || listed.includes(method);
}

/**
 * Kiro v3's end-of-turn "Review changes" request, accepted.
 *
 * With Autopilot off, Kiro asks for each write ("Write File"), and then,
 * as the turn ends, once more for every file the turn changed - a
 * `session/request_permission` whose `_meta.kiro.type` is `turn_approval`
 * and whose `_meta.kiro.files` lists them (kiro-cli 2.24.1, observed).
 * Each write was already allowed on its own card, so the second yes is
 * given here and the files are named in the log instead.
 *
 * Undefined for any other request, or one without an accepting option.
 *
 * Exported for tests.
 */
export function kiroV3TurnApproval(params: unknown): { optionId: string; paths: string[]; line: string } | undefined {

    const request = params as {
        options?: { optionId?: unknown; kind?: unknown }[];
        _meta?: { kiro?: { type?: unknown; files?: unknown } };
    } | undefined;

    const kiro = request?._meta?.kiro;

    if (kiro?.type !== "turn_approval")
        return undefined;

    const accept = (request?.options ?? []).find(option => option?.kind === "allow_once" && typeof option.optionId === "string");

    if (!accept)
        return undefined;

    const paths = Array.isArray(kiro.files)
        ? kiro.files.flatMap(file => typeof (file as { path?: unknown })?.path === "string" ? [(file as { path: string }).path] : [])
        : [];

    const names = paths.map(one => one.split(/[\\/]/).pop() || one);

    return {
        optionId: accept.optionId as string,
        paths,
        line: `Kiro asked to review this turn's changes${names.length ? ` (${names.join(", ")})` : ""}`
            + " - accepted, since each change was already allowed when it was made."
    };
}

/**
 * A model choice's credit rate, from `_meta.kiro.rateMultiplier` on the
 * model config option (kiro-cli 2.24.1: Auto 1, Claude Sonnet 4.5 1.3,
 * Claude Haiku 4.5 0.4). Undefined when it is not a number.
 *
 * Exported for tests.
 */
export function kiroV3RateMultiplier(choice: unknown): number | undefined {

    const rate = (choice as { _meta?: { kiro?: { rateMultiplier?: unknown } } } | undefined)?._meta?.kiro?.rateMultiplier;

    return typeof rate === "number" && Number.isFinite(rate) ? rate : undefined;
}
