import type { MadeKind } from "../../../shared/chatMessages";
import type { PathMatch } from "../../../shared/composeFiles";
import type { ConnectorAccess, OfferedGroup, ReachTexts, WorkspaceLink } from "../../protocol";
import type { Api } from "./webApi";

/*
 * What a connector is: one description that says what it has. The code
 * in this folder works from the description only. It knows no connector
 * by name.
 *
 * To add a connector: write its description in a folder of its own, and
 * add one line to ../list.ts. Only `id`, `title` and `about` are needed.
 * Every other part is there only when the connector has it.
 *
 * On or off comes first, for every connector. One that is off gives a
 * session no text and no tools. Connect and Disconnect are only for a
 * connector with `signIn`.
 */

// -------------------------------------------------------------------
// Sign-in, through a command line program the person already uses
// -------------------------------------------------------------------

/** Runs the program with these arguments and gives what it printed. */
export type RunCli = (args: string[]) => Promise<string>;

export interface SignInWay {

    /** The program's name, like "gh". */
    cli: string;

    /** Said when the program is not on this machine. */
    install: string;

    /** The arguments that sign in. */
    login: string[];

    /** Set for every run of the program but the sign-in. */
    env?: Record<string, string>;

    /** Set for the sign-in. */
    loginEnv?: Record<string, string>;

    /** Who is signed in. Nothing, or an error: nobody. */
    account(run: RunCli): Promise<string | undefined>;

    /** A token for the web calls, and the time in epoch ms after which it is asked for again. It stays in memory. */
    token(run: RunCli): Promise<{ value: string; until: number }>;

    /**
     * What names the person a token is for, when the token says it. Kept
     * lists are per person. Nothing: the token itself is taken.
     */
    owner?(token: string): string | undefined;
}

/** What the connector's web calls need beside the token. */
export interface WebWay {

    accept?: string;

    headers?: Record<string, string>;

    /** Said when the service does not take the sign-in. */
    refused: string;

    /** Whether an answer means the token is an old one, so a new one is asked for once. */
    oldToken?(url: string, body: string): boolean;
}

// -------------------------------------------------------------------
// What the person chooses
// -------------------------------------------------------------------

/** What a connector may look at: projects, repos. `Item` is how one is saved in settings.json. */
export interface Reach<Item = unknown> {

    /** One value the page or settings.json sent, checked. Nothing: it is not one. */
    check(value: unknown): Item | undefined;

    /** Said when one is wrong. */
    problem: string;

    /** One as the page shows it, like "contoso/Web". */
    label(item: Item): string;

    /** What a git remote's address points to. Nothing: it is on another host. */
    fromRemote(url: string): Item | undefined;

    /** Everything there is to pick, in groups. */
    offered(api: Api): Promise<OfferedGroup[]>;

    /** What one is called, in the plural: "projects". */
    items: string;

    /** What to type, as an example. */
    example: string;

    /** What the page's window says. */
    texts: ReachTexts;

    /** A group can be picked itself, and stands for everything in it, also what comes later. */
    groupIsOne?: true;
}

/** One thing a connector can reach, set to Off, Read, or Read and write. */
export interface Source {

    id: string;

    label: string;

    /** Said after the label, in brackets, on the Connectors page. */
    note?: string;

    /** It has no tool that changes anything, so Read is the most. */
    readOnly?: true;

    /** Off when first connected. The others start on Read. */
    startsOff?: true;
}

/** A connector's choices in settings.json. */
export interface Choices {

    /** Off without losing the choices. Not there: on, when `onFromStart` or connected. */
    enabled?: boolean;

    reach?: unknown[];

    sources?: Record<string, ConnectorAccess>;
}

// -------------------------------------------------------------------
// The session that asks
// -------------------------------------------------------------------

/** A session's workspace, when it is in one, and its folders. */
export interface SessionPlace {

    workspace?: { key: string; name: string };

    /** Full paths. Never the scratch folder. */
    folders: readonly string[];
}

/** What a connector knows about the session it works for. */
export interface Session {

    chatId: string;

    /** A phase of a spec, not a chat. */
    spec?: true;

    place: SessionPlace;

    /** The folder the AI keeps this session's designs in. Nothing: it makes none. */
    artifacts?: string;

    /** No folder was picked, so the artifacts folder is the only place it may save files. */
    noFolder?: boolean;

    /** Nobody is there to answer: a variant of an evaluation. */
    unattended?: boolean;

    /** It may only read: a side chat. */
    readOnly?: boolean;

    /** The runtime's name ("Claude") when it also uses a memory of its own - see memory/runtimeMemory.ts. */
    runtimeMemory?: string;

    /** The connectors, by id, this session goes without. */
    without?: readonly string[];
}

/** A change the person is asked about before it is made. */
export interface WriteQuestion {

    /** The connector's id. */
    connector: string;

    /** Its name, as the question says it. */
    title: string;

    tool: string;

    /** What it will do, in a line or a few. */
    text: string;
}

/** What our permission check says about a command: run it, ask first, or refuse it with a reason. */
export type CommandVerdict = { verdict: "allow" } | { verdict: "deny"; reason: string } | { verdict: "ask" };

/** One tool call: the session it came from, and how to reach the person there. */
export interface Caller {

    /** Nothing: the session is not open any more. */
    session?: Session;

    /** False: no, or nobody to ask. */
    ask(question: Omit<WriteQuestion, "title"> & { title?: string }): Promise<boolean>;

    /** A short notice in the session's tab. */
    note(text: string): void;

    /** Whether the session may run this command - the check its own shell tool gets. */
    checkCommand?(command: string, folder: string): CommandVerdict | Promise<CommandVerdict>;

    /** Where the session may run a command, its working folder first. */
    folders?(): string[];
}

// -------------------------------------------------------------------
// Tools, paths, and the rest
// -------------------------------------------------------------------

/** What a tool or a `>` path works with. */
export interface Context {

    /** The connector's choices. */
    config: Choices;

    /** Web calls with the connector's sign-in. */
    api: Api;

    session?: Session;
}

/** A tool as the AI sees it. */
export interface ToolListing {

    name: string;

    description: string;

    /** JSON Schema of the input, as MCP lists it. */
    inputSchema: Record<string, unknown>;
}

type Fields = Record<string, unknown>;

export interface ToolDef<C = Context> extends ToolListing {

    /** The source it belongs to. Nothing: it is there whenever the connector is on. */
    source?: string;

    /** It changes something. Needs the source on Read and write, and asks the person first - see `Connector.asks`. */
    write: boolean;

    /**
     * For a write: what it will do, said to the person before it runs.
     * It gets the context so it can name the repo a write goes to when
     * the AI left it out. A ToolError here refuses the call before the
     * person is asked.
     */
    describe?(args: Fields, context: C): string;

    run(args: Fields, context: C): Promise<unknown>;

    /** The answer is text, given to the AI as it is and not as JSON. */
    plainText?: true;

    /**
     * What it makes, for the session's list of things it made: the kind,
     * and a title from the input and the answer. "changes": it changes
     * one that the session may have made. The answer needs a `link`.
     */
    makes?: { kind: MadeKind; title(input: Fields, result: Fields): string | undefined } | "changes";
}

export type MadeOutcome =
    | { made: { kind: MadeKind; title: string; link: string } }
    | { changed: string };

export interface ToolAnswer {

    text: string;

    isError?: boolean;

    made?: MadeOutcome;
}

/**
 * What a `>` path points at: one line for the AI, and the
 * item's web address on its own when it has one, so nothing has to dig
 * it back out of the line. A path that does not resolve gives `problem`.
 */
export interface ItemReference<Subject = unknown> {

    line?: string;

    link?: string;

    problem?: string;

    /** Set only for an item a workspace can be linked to - see `Connector.link`. */
    subject?: Subject;
}

/** The tools of a connector that runs its own calls and does its own asking. */
export interface OwnTools {

    /** The tools the choices allow now, as the session that asks is told of them. */
    tools(session?: Session): ToolListing[];

    /** Whether a tool is this connector's, also when it is not allowed now. */
    owns(name: string): boolean;

    call(name: string, args: unknown, caller: Caller): Promise<ToolAnswer> | ToolAnswer;
}

/** A pull request to open for a pushed branch. */
export interface PullRequestAsk {

    remoteUrl: string;

    branch: string;

    base: string;

    title: string;

    body: string;

    link?: WorkspaceLink;
}

export interface Connector<C extends Context = Context, Item = unknown, Subject = unknown> {

    /** Its name in settings.json, and the first level of its `>` paths. */
    id: string;

    title: string;

    /** A shorter name, for a line with several of them. The title when not given. */
    short?: string;

    /** What it is for, in one line on its card. */
    about: string;

    /** On until the person turns it off. A connector with `signIn` is on once it is connected. */
    onFromStart?: true;

    signIn?: SignInWay;

    web?: WebWay;

    /** How long each kind of kept list is good for, in ms. A kind that is not here: half an hour. */
    keeps?: Readonly<Record<string, number>>;

    reach?: Reach<Item>;

    sources?: readonly Source[];

    /**
     * Where its choices are, when they are not under `eesha.connectors`:
     * the name under `eesha`. `isOn` and `turnOn`: for choices older than
     * the on/off switch, which had their own way to be off.
     */
    settings?: { name: string; isOn?(block: Fields): boolean; turnOn?(block: Fields): Fields };

    tools?: readonly ToolDef<C>[];

    ownTools?: OwnTools;

    /** Whether a change through `tools` asks the person first. Not given: always, at every permission level. */
    asks?(): boolean;

    /** Whether a session gets this connector's tools and text. Not given: every session. */
    fits?(session: Session): boolean;

    paths?: {

        /** They show what the session has, so they are only in its message box. */
        ofSession?: true;

        /** Said beside its name in the first level. The title when not given. */
        detail?: string;

        /** The rows below `path`, with `query` typed at the next level. */
        rows(context: C, path: readonly string[], query: string): Promise<PathMatch[]> | PathMatch[];

        item(context: C, path: readonly string[]): Promise<ItemReference<Subject>> | ItemReference<Subject>;
    };

    /** The item a workspace can be for: a work item, an issue. */
    link?: {

        /** With its "a" or "an": "a GitHub issue". */
        what: string;

        kind: string;

        /** Where the workspace window's list can start. The first one is the default. */
        pick: { path: string[]; label: string }[];

        /** The link, from what the picked path points at. */
        make(context: C, subject: Subject): Pick<WorkspaceLink, "id" | "title" | "path">;

        /** The branches the item links to. `read`: runs one of the connector's own reading tools. */
        branches(context: C, link: WorkspaceLink, read: (tool: string, args: Fields) => Promise<ToolAnswer>): Promise<string[]>;

        /** Said in a pull request's text. `same`: the pull request is on this connector's own host. Empty: nothing. */
        pullRequestText(link: WorkspaceLink, same: boolean): string;
    };

    /** The tool call that opens a pull request. Nothing: the remote is on another host. `ask.link` is there only when it is this connector's. */
    pullRequest?(ask: PullRequestAsk): { tool: string; args: Fields } | undefined;

    /** The AI must use its tools, named with this start, in place of this command. */
    insteadOf?: { tools: string; command: string };

    /** Its lines in a session's instructions. Nothing: it has none to say. */
    note?(session: Session): string | undefined;

    /** Like `note`, but after everything else, for a list that can be long. */
    list?(session: Session): string | undefined;
}

/** Whether a source may be set to this access. */
export function accessAllowed(source: Source, access: ConnectorAccess): boolean {

    return access !== "write" || !source.readOnly;
}

/** The tools these choices allow: none for a source that is off, the reading ones for Read. */
export function toolsFor<C>(tools: readonly ToolDef<C>[], sources: Record<string, ConnectorAccess> = {}): ToolDef<C>[] {

    return tools.filter(tool => {

        const access = tool.source === undefined ? "write" : sources[tool.source];

        return access === "write" || (access === "read" && !tool.write);
    });
}

/** What a change that went through made or changed. Nothing: it is not one the session's list keeps. */
export function madeBy(tool: Pick<ToolDef, "makes">, input: Fields, result: unknown): MadeOutcome | undefined {

    if (!tool.makes || !result || typeof result !== "object" || Array.isArray(result))
        return undefined;

    const fields = result as Fields;
    const link = typeof fields.link === "string" ? fields.link.trim() : "";

    if (!link)
        return undefined;

    if (tool.makes === "changes")
        return { changed: link };

    return { made: { kind: tool.makes.kind, title: tool.makes.title(input, fields) || link, link } };
}
