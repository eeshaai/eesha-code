import * as path from "path";
import type { AskPermission } from "../../models/run";
import { PermissionCard, PermissionLevel, SavedAnswer } from "../../models/permissionCard";
import type { PathJail } from "../providers/pathJail";
import { AnswerBook } from "./answers";

export { createPermissionGate } from "./gate/createGate";



/*
 * Our own permission check: one decision for one tool call, the same on
 * every provider. Each provider
 * turns its own request into a {@link GateCall} and asks {@link
 * PermissionGate.decide}; a card's answer goes back through {@link
 * PermissionGate.answer}.
 */

/** One tool call, in the words every provider can be put into. */
export interface GateCall {

    /** The runtime's own name for it - for the log, never for matching. */
    tool: string;

    /**
     * What it does:
     * - `command`: runs a shell command ({@link command}).
     * - `edit`: writes, deletes or moves files ({@link paths}).
     * - `read`: reads, lists or searches files.
     * - `mcp`: an MCP server's tool ({@link server}, {@link mcpTool}).
     * - `web`: fetches an address ({@link url}) or searches the web ({@link search}).
     * - `housekeeping`: the agent's own to-do list, questions, helper agents and our own tools - always runs.
     * - `tool`: any other tool, remembered by {@link name}.
     * - `unknown`: nothing to tell it by.
     */
    what: "command" | "edit" | "read" | "mcp" | "web" | "housekeeping" | "tool" | "unknown";

    /** The command as the agent sent it. */
    command?: string;

    /** Files and folders it names, as sent - checked against the chat's folders. */
    paths?: readonly string[];

    /** Whether it could change those paths. Unset counts as yes. */
    writes?: boolean;

    server?: string;

    mcpTool?: string;

    url?: string;

    /** The search words, for a web search. */
    search?: string;

    /** What a `tool` is remembered by. */
    name?: string;

    /** An ACP agent's own kind for the request (`execute`, `edit`, ...). Unset or empty for none. */
    acpKind?: string;

    /** It saves, changes or deletes something in the runtime's own memory - Kiro's and Copilot's memory tools. Claude's is plain files. */
    savesMemory?: true;

    /** Can only be allowed once - Copilot asking to run outside its sandbox. */
    onceOnly?: boolean;
}

/** What to do with one call. */
export type GateDecision =

    /** Run it. `note` is what its row says; none for a call that runs silently. */
    | { verdict: "allow"; note?: string }

    /** Never run, no card. `reason` is told to the agent; `note` goes on the row. */
    | { verdict: "deny"; reason: string; note: string }

    /** Ask the person with this card. */
    | { verdict: "ask"; card: PermissionCard };

/** What the person's answer means. */
export type GateAnswer =
    | { allow: true; note: string }
    | { allow: false; note: string; reason?: string };

export interface PermissionGate {

    /** Nothing may be changed in this session - see `GateOptions.readOnly`. */
    readonly readOnly?: boolean;

    /** The level in force now - read on every call, so the picker holds at once. */
    level(): PermissionLevel;

    /** The decision for one call. `jail` is the session's own folder boundary. */
    decide(call: GateCall, jail: PathJail): GateDecision;

    /**
     * The first path the call names outside the chat's folders, resolved.
     * Undefined when every path is inside. The chat's folders are the
     * jail's and every folder added from a card in this session. Any
     * check that refuses a path for being outside must ask here, not the
     * jail: the jail does not know a folder added during the turn until
     * the session starts again after it.
     */
    outside(call: GateCall, jail: PathJail): string | undefined;

    /** The person's answer to a card for this call: what it means, saved first when it says to. */
    answer(call: GateCall, card: PermissionCard, text: string): GateAnswer;

    /**
     * The person's `beforeTool` hooks for one call (docs/phase-2/1-hooks.md).
     * A refusal when a hook blocked it or failed - it wins over {@link
     * decide}, which is not asked then. Undefined: go on to `decide`.
     * Asked once per call, at the first check a runtime makes. Unset when
     * no hook is in force.
     */
    beforeTool?(call: GateCall): Promise<Extract<GateDecision, { verdict: "deny" }> | undefined>;

    /**
     * The person's `afterTool` hooks, for a call whose result came in
     * (docs/phase-2/1-hooks.md). `failed` when the runtime said the call
     * failed. Nothing waits for them and they change nothing. Never
     * throws. Unset when no hook is in force.
     */
    afterTool?(call: GateCall, outcome: "done" | "failed"): void;
}

/** What a gate needs from the program it runs in. */
export interface GateOptions {

    /** The provider id: `claude`, `ghcp`, or an ACP agent's id. */
    provider: string;

    /** Whether the provider is an ACP agent. */
    acp: boolean;

    /** The chat this session is for - fixed when the session starts. */
    chatId: string;

    /** The chat's working folder: where "This folder" answers are filed. */
    workingFolder: string;

    level(): PermissionLevel;

    book: AnswerBook;

    /** A card's "Add folder to this chat": the folder joins the chat's list. */
    addFolder(folder: string): void;

    /**
     * Nobody is there to answer a card - a variant of an evaluation. A
     * call outside the chat's folders is refused, never asked. The caller
     * also gives `level` as Auto, so no other call asks either.
     */
    unattended?: boolean;

    /**
     * A side chat: it only reads. Every command, write and tool nobody
     * knows to be a read is refused with no card, at every level, and no
     * saved answer lets one through.
     */
    readOnly?: boolean;

    /**
     * Where the runtime keeps its own memory of the project, inside a
     * protected place: Claude's. The agent may read and change files there
     * without asking, at every level. A shell command may only read there.
     * See `claudeMemoryFolders`.
     */
    memory?: readonly string[];

    /**
     * Folders whose files the agent may read and change without asking, at
     * every level: the session's artifacts folder. Only a call that names
     * its files, all of them inside; a shell command still asks. They
     * must be among the session's folders too.
     */
    free?: readonly string[];

    /** Injected so a test does not depend on this machine's home folder. */
    home?: string;

    /** The person's `beforeTool` hooks. @see PermissionGate.beforeTool */
    beforeTool?(call: GateCall): Promise<Extract<GateDecision, { verdict: "deny" }> | undefined>;

    /** The person's `afterTool` hooks. @see PermissionGate.afterTool */
    afterTool?(call: GateCall, outcome: "done" | "failed"): void;
}

/** The provider as a card names it: "copilot wants to run a command". */
export function agentName(provider: string): string {

    return provider === "ghcp" ? "copilot" : provider;
}

/** The pattern for every file - `**`, inside the chat's folders. */
export const ANY_FILE = "**";

/** The pattern for every web search. */
export const WEB_SEARCH = "web search";

/** A path with forward slashes - how file patterns are kept. */
export function slashes(one: string): string {

    return one.replace(/\\/g, "/");
}

/**
 * A saved answer's pattern as the saved answers list shows it: a file
 * pattern relative to the working folder, an MCP one as `server · tool`.
 */
export function answerShown(answer: Pick<SavedAnswer, "kind" | "pattern">, workingFolder: string | undefined): string {

    if ((answer.kind === "edit" || answer.kind === "read") && workingFolder)
        return relativeShown(answer.pattern, workingFolder);

    if (answer.kind === "mcp") {

        const cut = answer.pattern.indexOf("/");

        if (cut > 0) {

            const tool = answer.pattern.slice(cut + 1);

            return `${answer.pattern.slice(0, cut)} · ${tool === "*" ? "every tool" : tool}`;
        }
    }

    return answer.pattern;
}

/** A file pattern relative to the working folder when it is inside it. */
export function relativeShown(pattern: string, folder: string): string {

    if (pattern === ANY_FILE)
        return pattern;

    const base = slashes(path.resolve(folder)).replace(/\/$/, "");

    const windows = process.platform === "win32";

    const one = windows ? pattern.toLowerCase() : pattern;
    const root = windows ? base.toLowerCase() : base;

    if (one.startsWith(`${root}/`))
        return pattern.slice(base.length + 1);

    return pattern;
}

/** Whether a saved file pattern covers one absolute path. */
export function fileMatches(pattern: string, absolute: string, isWindows: boolean = process.platform === "win32"): boolean {

    if (pattern === ANY_FILE)
        return true;

    const file = slashes(path.resolve(absolute));

    const one = isWindows ? file.toLowerCase() : file;
    const saved = isWindows ? pattern.toLowerCase() : pattern;

    if (saved.endsWith("/**")) {

        const folder = saved.slice(0, -3);

        return one === folder || one.startsWith(`${folder}/`);
    }

    return one === saved;
}

/** Whether a saved web pattern covers one address: the same address, or a site's `/*`. */
export function urlMatches(pattern: string, url: string): boolean {

    if (pattern === url)
        return true;

    if (!pattern.endsWith("/*"))
        return false;

    const site = siteOf(url);

    return site !== undefined && `${site.origin}/*` === pattern;
}

export function siteOf(url: string): { origin: string; host: string } | undefined {

    try {

        const parsed = new URL(url);

        return parsed.host ? { origin: parsed.origin, host: parsed.host } : undefined;

    } catch {

        return undefined;
    }
}

export function isUnder(candidate: string, root: string, isWindows: boolean = process.platform === "win32"): boolean {

    const one = path.resolve(candidate);
    const other = path.resolve(root);

    const a = isWindows ? one.toLowerCase() : one;
    const b = isWindows ? other.toLowerCase() : other;

    return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

/**
 * The permission an `ask` or a notice carries: the tool, what it would be
 * given, and our card or the row's note.
 */
export function gatePermission(
    tool: string,
    input: string | undefined,
    extra: { card?: PermissionCard; note?: string; refused?: boolean } = {}
): AskPermission {

    return {
        tool,
        ...(input !== undefined && input !== "" ? { input } : {}),
        ...(extra.card ? { card: extra.card } : {}),
        ...(extra.note ? { note: extra.note } : {}),
        ...(extra.refused ? { refused: true } : {})
    };
}
