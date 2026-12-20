import type { PathMatch } from "../../../shared/composeFiles";
import { findRepos, repoRemoteUrls } from "../../git";
import { eeshaPath } from "../../paths";
import { type ConnectorCard, linkWord, type OfferedGroup, type WorkspaceLink } from "../../protocol";
import { type CacheMode, ConnectorCache } from "./cache";
import {
    type Caller, type Connector, type Context, type ItemReference, madeBy, type PullRequestAsk, type Session, type ToolAnswer, type ToolDef, type ToolListing, toolsFor
} from "./connector";
import { joined, pathKey, sameText } from "./names";
import { checkChoices, isOn, needsConnect, readChoices, removeChoices, saveChoices, type SavedChoices, saveOn, switchedOn } from "./settings";
import { findCli, type SignIn, signInCommand, signedInAs, type SignInEnd, type SignInProgress, startSignIn, Tokens, type TokenSource } from "./signIn";
import { ToolError } from "./toolInput";
import { type Api, apiFor, ApiError } from "./webApi";

/*
 * The connectors as one service for the server: the Connectors page's
 * cards, sign-in, the compose box's `>` levels, the reference lines a
 * message gets, what a session is told, and the tools the AI calls
 * through `eesha mcp`.
 *
 * It works from each connector's description (connector.ts) and knows
 * none of them by name. Which ones there are is in ../list.ts.
 *
 * The choices are read from settings.json on every use, so a change on
 * the Connectors page or in the file counts at once.
 */

export interface ConnectorsDeps {

    /** The connectors there are, in the order they are shown. */
    list: readonly Connector[];

    /** The saved and recent folders, whose git remotes are offered first. */
    folders(): string[];

    /** A sign-in printed something, or ended. */
    onSignIn(id: string, progress: SignInProgress & { done?: SignInEnd }): void;

    readConfig?(): SavedChoices;

    /** For tests: the web calls and the tokens, in place of fetch and the programs. */
    fetcher?: typeof fetch;

    tokens?: TokenSource;

    /** Where the kept lists are written. `false`: memory only - the tests. Not given: ~/.eesha/cache/connectors.json. */
    cacheFile?: string | false;
}

/** A kept list younger than this gets no refresh row - it was just fetched. */
const REFRESH_ROW_AFTER_MS = 60_000;

/** How long who is signed in, and what the git remotes point to, is good for where it need not be exact. */
const FACT_MS = 10 * 60_000;

/** "4 min", "2 h", "3 days" - how old a kept list is, for the refresh row. */
function ageOf(at: number): string {

    const minutes = Math.floor((Date.now() - at) / 60_000);

    if (minutes < 60)
        return `${minutes} min`;

    const hours = Math.floor(minutes / 60);

    return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
}

/** The levels of a `>` path, as the compose box sends them: `>a>b>12` is a, b, 12. */
const PATH_TOKEN = /(^|\s)>([^\s>][^\s]*)/g;

const PATH_SHAPE = /^[^>\s]+(>[^>\s]+)*>?$/;

const TRAILING_PUNCTUATION = /[.,!?;:)\]}'"]+$/;

/** Every `>` path written in a message, each once, as its levels. */
export function pathsIn(message: string): string[][] {

    const found: string[][] = [];
    const seen = new Set<string>();

    PATH_TOKEN.lastIndex = 0;

    let match: RegExpExecArray | null;

    while ((match = PATH_TOKEN.exec(message))) {

        const word = match[2].replace(TRAILING_PUNCTUATION, "").replace(/>+$/, "");

        if (!word || !PATH_SHAPE.test(word) || seen.has(word.toLowerCase()))
            continue;

        seen.add(word.toLowerCase());
        found.push(word.split(">"));
    }

    return found;
}

const fails = (text: string): ToolAnswer => ({ text, isError: true });

/** The web addresses of every git remote of the repositories in these folders. */
export async function remoteUrls(folders: readonly string[]): Promise<string[]> {

    return (await Promise.all((await findRepos(folders)).map(repo => repoRemoteUrls(repo)))).flat();
}

/** What those addresses point to for one connector, each once, as it is saved. */
export function reachOf(connector: Connector, urls: readonly string[]): unknown[] {

    const { reach } = connector;
    const found: unknown[] = [];

    for (const item of reach ? urls.map(url => reach.fromRemote(url)) : [])
        if (item !== undefined && !found.some(one => sameText(reach!.label(one), reach!.label(item))))
            found.push(item);

    return found;
}

export class Connectors {

    private readonly list: readonly Connector[];

    private readonly tokens: TokenSource;

    private readonly signIns = new Map<string, SignIn>();

    /** Lists and tagged answers - see cache.ts. */
    private readonly cache: ConnectorCache;

    /** Who is signed in, and the remotes' addresses: asked of other programs, so kept for a while. */
    private readonly facts = new Map<string, { at: number; value: Promise<unknown> }>();

    constructor(private readonly deps: ConnectorsDeps) {

        this.list = deps.list;
        this.tokens = deps.tokens ?? new Tokens(deps.list);
        this.cache = new ConnectorCache(
            deps.cacheFile === false ? undefined : deps.cacheFile ?? eeshaPath("cache", "connectors.json"),
            Object.fromEntries(deps.list.map(one => [one.id, one.keeps])));
    }

    private choices(): SavedChoices {

        return this.deps.readConfig ? this.deps.readConfig() : readChoices(this.list);
    }

    private named(id: string): Connector | undefined {

        return this.list.find(one => one.id === id.toLowerCase());
    }

    /** `mode`: how a list kept past its time is taken - see `CacheMode`. */
    private api(connector: Connector, mode: CacheMode = "wait", onSaved?: (at: number) => void): Api {

        return apiFor(connector, this.tokens, { cache: this.cache, mode, ...(this.deps.fetcher ? { fetcher: this.deps.fetcher } : {}), ...(onSaved ? { onSaved } : {}) });
    }

    private context(connector: Connector, choices: SavedChoices, from: { session?: Session; mode?: CacheMode; onSaved?(at: number): void } = {}): Context {

        return { config: choices[connector.id] ?? {}, api: this.api(connector, from.mode, from.onSaved), ...(from.session ? { session: from.session } : {}) };
    }

    /** One answer of another program, asked again after ten minutes or with `fresh`. */
    private fact<T>(name: string, fresh: boolean, ask: () => Promise<T>): Promise<T> {

        const kept = this.facts.get(name);

        if (!fresh && kept && Date.now() - kept.at < FACT_MS)
            return kept.value as Promise<T>;

        const value = ask();

        this.facts.set(name, { at: Date.now(), value });

        // No answer is not kept: a slow program, or a sign-in made elsewhere, would show wrongly for ten minutes.
        const drop = () => { if (this.facts.get(name)?.value === value) this.facts.delete(name); };

        value.then(found => { if (found === undefined) drop(); }, drop);

        return value;
    }

    // ---------------------------------------------------------------
    // Which are on
    // ---------------------------------------------------------------

    /** The connectors that are on. With a session: only the ones that session gets. */
    private on(choices: SavedChoices, session?: Session): Connector[] {

        return this.list.filter(one => isOn(one, choices)
            && (!session || (!session.without?.includes(one.id) && one.fits?.(session) !== false)));
    }

    /** Whether there is a connector with this id. */
    has(id: unknown): id is string {

        return typeof id === "string" && this.list.some(one => one.id === id);
    }

    /** Every connector's id. */
    ids(): string[] {

        return this.list.map(one => one.id);
    }

    /** What the settings search finds each card by, beside its title. */
    searchWords(): { id: string; title: string; words: string }[] {

        return this.list.map(one => ({
            id: one.id,
            title: one.title,
            words: [one.id, one.short, one.signIn && `${one.signIn.cli} sign in`, one.about, ...(one.sources ?? []).map(source => source.label), "on off"].filter(Boolean).join(" ").toLowerCase()
        }));
    }

    isOn(id: string): boolean {

        return this.on(this.choices()).some(one => one.id === id);
    }

    /** Where the workspace window can pick an item from: the connectors that are on and have one. */
    linkPicks(): { id: string; title: string; pick: { path: string[]; label: string }[] }[] {

        return this.on(this.choices()).flatMap(one => one.link ? [{ id: one.id, title: one.title, pick: one.link.pick }] : []);
    }

    // ---------------------------------------------------------------
    // What a session gets
    // ---------------------------------------------------------------

    /** Whether a session gets any tool, and so needs `eesha mcp`. */
    serves(session: Session): boolean {

        return this.tools(session).length > 0;
    }

    /**
     * The connectors' part of a session's instructions. `first` goes with
     * Eesha Code's own text. `last` goes after everything else.
     */
    instructions(session: Session): { first: string[]; last: string[] } {

        const on = this.on(this.choices(), session);
        const said = (lines: (string | undefined)[]) => lines.filter((line): line is string => !!line);

        return {
            first: said([insteadOfNote(on), ...on.map(one => one.note?.(session))]),
            last: said(on.map(one => one.list?.(session)))
        };
    }

    /** What a workspace's work item or issue is said to be, and how to read it when its connector is on. */
    linkNote(link: WorkspaceLink): string {

        const connector = this.named(link.connector);
        const what = connector?.link?.what.replace(/^an? /, "") ?? linkWord(link);

        return `This workspace is for ${what} ${link.id} - ${link.title}${link.url ? ` - ${link.url}` : ""}.`
            + (connector && isOn(connector, this.choices()) && connector.insteadOf
                ? ` Read it with the ${connector.insteadOf.tools.replace(/_$/, "")} tools when the task needs its details.`
                : "");
    }

    // ---------------------------------------------------------------
    // Linked items and pull requests
    // ---------------------------------------------------------------

    /**
     * A picked `>` path as a workspace's link. The link keeps the item's
     * own path - not a list like `mine` it may have been picked through,
     * which stops having it once the item is closed or given to someone else.
     */
    async linkItem(path: readonly string[]): Promise<{ link: WorkspaceLink } | { problem: string }> {

        const found = await this.item(path);
        const connector = this.named(path[0] ?? "");

        if (found?.subject === undefined || !connector?.link)
            return { problem: found?.problem ? `Could not read that item: ${found.problem}.` : `Pick ${joined(this.list.flatMap(one => one.link?.what ?? []))}.` };

        const made = connector.link.make(this.context(connector, this.choices()), found.subject);

        return { link: { connector: connector.id, kind: connector.link.kind, ...made, ...(found.link ? { url: found.link } : {}) } };
    }

    /**
     * The branches a linked item has - the ones its "Create a branch"
     * made. Empty when it has none.
     */
    async linkedBranches(link: WorkspaceLink): Promise<string[] | { problem: string }> {

        const connector = this.named(link.connector);
        const choices = this.choices();

        if (!connector?.link)
            return { problem: `There is no connector called ${link.connector}.` };

        if (!isOn(connector, choices))
            return { problem: `${this.offText(connector, choices)}.` };

        try {

            return await connector.link.branches(this.context(connector, choices), link, (tool, args) => this.call(tool, args, async () => false));

        } catch (error) {

            return { problem: (error as Error).message };
        }
    }

    /**
     * Opens a pull request for a pushed branch, on the connector its
     * remote belongs to, linked to the workspace's item. The person's
     * click in Finish work item is the approval, so nothing more is
     * asked. Refused when that connector may not write pull requests.
     */
    async openPullRequest(ask: PullRequestAsk): Promise<{ url: string } | { problem: string }> {

        const { link, ...rest } = ask;

        for (const connector of this.list) {

            const own = link?.connector === connector.id;
            const said = link && this.named(link.connector)?.link?.pullRequestText(link, own);
            const body = [ask.body.trim(), said].filter(Boolean).join("\n\n");
            const call = connector.pullRequest?.({ ...rest, body, ...(own && link ? { link } : {}) });

            if (!call)
                continue;

            const made = await this.call(call.tool, call.args, async () => true);

            if (made.isError)
                return { problem: /not allowed/.test(made.text) ? `${made.text} Pull requests need Read and write.` : made.text };

            try {

                const url = (JSON.parse(made.text) as { link?: string }).link;

                return url ? { url } : { problem: "The pull request was opened, but its link did not come back." };

            } catch {

                return { problem: made.text };
            }
        }

        return { problem: `The remote ${ask.remoteUrl} is not on ${joined(this.list.filter(one => one.pullRequest).map(one => one.title))}.` };
    }

    // ---------------------------------------------------------------
    // Connectors page
    // ---------------------------------------------------------------

    /**
     * `kept`: who is signed in and what the remotes point to may be up to ten minutes old.
     * `quick`: nothing slow is asked. Each sign-in says `checking`, and nothing is offered to pick.
     */
    async cards(options: { kept?: boolean; quick?: boolean } = {}): Promise<ConnectorCard[]> {

        const { quick } = options;
        const fresh = !options.kept;
        const urls = !quick && this.list.some(one => one.reach) ? await this.fact("remotes", fresh, () => remoteUrls(this.deps.folders())) : [];

        const asked = await Promise.all(this.list.map(async one => {

            const { signIn, reach } = one;
            const installed = !!signIn && !!findCli(signIn);
            const account = signIn && installed && !quick ? await this.fact(`account:${one.id}`, fresh, () => signedInAs(signIn)) : undefined;

            return { one, installed, account, offered: quick || !reach || (signIn && !account) ? [] : await this.offered(one) };
        }));

        // Read last: asking the programs can take seconds, and the person may have turned one on or off in that time.
        const choices = this.choices();

        return asked.map(({ one, installed, account, offered }): ConnectorCard => {

            const { signIn, reach, sources } = one;
            const own = needsConnect(one) ? choices[one.id] : undefined;

            return {
                id: one.id,
                title: one.title,
                about: one.about,
                on: isOn(one, choices) || (needsConnect(one) && !this.deps.readConfig && switchedOn(one)),
                ...(signIn ? {
                    signIn: {
                        cli: signIn.cli,
                        command: signInCommand(signIn),
                        installed,
                        ...(installed ? {} : { install: signIn.install }),
                        ...(account ? { account } : {}),
                        ...(quick && installed ? { checking: true } : {}),
                        running: this.signIns.has(one.id)
                    }
                } : {}),
                ...(reach ? {
                    reach: {
                        items: reach.items,
                        example: reach.example,
                        texts: reach.texts,
                        groupIsOne: !!reach.groupIsOne,
                        found: reachOf(one, urls).map(item => reach.label(item)),
                        offered
                    }
                } : {}),
                ...(sources ? { sources: [...sources] } : {}),
                ...(own ? { config: { reach: (own.reach ?? []).map(item => reach!.label(item)), sources: own.sources ?? {} } } : {})
            };
        });
    }

    /**
     * Everything there is to pick for a connector, offered in the Connect
     * window under what the remotes point to. Kept an hour. Nothing when
     * the service does not answer.
     */
    private async offered(connector: Connector): Promise<OfferedGroup[]> {

        const api = this.api(connector, "stale");

        try {

            return await api.kept("offered", "all", () => connector.reach!.offered(api));

        } catch {

            return [];
        }
    }

    /** Starts a connector's sign-in. Progress and the end come through `onSignIn`. */
    signIn(id: string): { problem: string } | { ok: true } {

        const way = this.named(id)?.signIn;

        if (!way)
            return { problem: "This connector has no sign-in." };

        if (this.signIns.has(id))
            return { problem: "A sign-in is already running - finish it in the browser, or stop it." };

        const signIn = startSignIn(way, progress => this.deps.onSignIn(id, progress));

        this.signIns.set(id, signIn);

        void signIn.done.then(done => {

            this.signIns.delete(id);
            // Maybe someone else now: nothing kept for the last account is shown again.
            this.forget(id);
            this.deps.onSignIn(id, { done });
        });

        return { ok: true };
    }

    stopSignIn(id: string): void {

        this.signIns.get(id)?.stop();
    }

    private forget(id: string): void {

        this.tokens.forget(id);
        this.facts.delete(`account:${id}`);
        this.cache.clear(id, true);
    }

    /** Saves a connector's choices as the page sent them. One that was off stays off. */
    async save(id: string, value: unknown): Promise<{ problem: string } | { ok: true }> {

        const connector = this.named(id);

        if (!connector || !needsConnect(connector))
            return { problem: "This connector has nothing to connect." };

        const checked = checkChoices(connector, value);

        if ("problem" in checked)
            return checked;

        return saveChoices(connector, checked.config, true);
    }

    /** Turns a connector on or off, connected or not. Its choices stay. A running session's tools of one that is off are refused at once. */
    async turn(id: string, on: boolean): Promise<{ problem: string } | { ok: true }> {

        const connector = this.named(id);

        if (!connector)
            return { problem: `There is no connector called ${id}.` };

        return saveOn(connector, on);
    }

    /** Disconnect: forgets Eesha Code's choices and what it kept. The sign-in itself and the switch stay. */
    async remove(id: string): Promise<{ problem: string } | { ok: true }> {

        const connector = this.named(id);

        if (!connector || !needsConnect(connector))
            return { problem: "This connector has nothing to disconnect." };

        this.forget(connector.id);
        this.cache.save();

        return removeChoices(connector);
    }

    // ---------------------------------------------------------------
    // The compose box
    // ---------------------------------------------------------------

    /**
     * The rows for a `>` path being typed. A kept list is
     * shown even past its time while a fresh one is fetched; then a last
     * row says how old it is, and picking it asks again with `refresh`.
     */
    async search(path: readonly string[], query: string, options: { refresh?: boolean; link?: WorkspaceLink; session?: Session } = {}): Promise<PathMatch[]> {

        const choices = this.choices();
        const { session } = options;

        if (!path.length)
            return this.rootRows(choices, query, options.link, session);

        const [id, ...rest] = path;
        const connector = this.named(id);

        if (!connector?.paths || (connector.paths.ofSession && !session))
            return [];

        if (!isOn(connector, choices))
            return needsConnect(connector) ? [] : [{ name: "off", detail: `${connector.title} is off - turn it on in Settings, under Connectors.`, disabled: true }];

        if (!this.on(choices, session).includes(connector))
            return [];

        let oldest: number | undefined;

        const context = this.context(connector, choices, {
            ...(session ? { session } : {}),
            mode: options.refresh ? "reload" : "stale",
            onSaved: at => { oldest = Math.min(oldest ?? at, at); }
        });

        try {

            const rows = await connector.paths.rows(context, rest, query);

            if (oldest === undefined || Date.now() - oldest < REFRESH_ROW_AFTER_MS)
                return rows;

            return [...rows, { name: "refresh", detail: `Saved ${ageOf(oldest)} ago - pick to ask ${connector.title} again`, refresh: true }];

        } catch (error) {

            return [{ name: "problem", detail: (error as Error).message, disabled: true }];
        }
    }

    /** The first level: the workspace's own item, then each connector that is on. */
    private rootRows(choices: SavedChoices, query: string, linked: WorkspaceLink | undefined, session: Session | undefined): PathMatch[] {

        const words = query.toLowerCase();
        const on = this.on(choices, session).filter(one => one.paths && (!one.paths.ofSession || session));

        // Picking the item's row writes its whole path and ends there.
        const link = linked && on.some(one => one.id === linked.connector) ? linked : undefined;
        const name = link?.path.join(">");
        const first = link && name && (pathKey(name).includes(pathKey(query)) || link.title.toLowerCase().includes(words))
            ? [{ name, detail: `This workspace's ${linkWord(link)} - ${link.title}`, leaf: true }]
            : [];

        const rows = [...first, ...on.filter(one => one.id.includes(words)).map(one => ({ name: one.id, detail: one.paths!.detail ?? one.title }))];

        if (rows.length || on.some(one => one.signIn))
            return rows;

        return [{
            name: "connect",
            detail: `No connector yet - connect ${joined(this.list.filter(one => one.signIn).map(one => one.short ?? one.title))} on the Connectors page.`,
            disabled: true
        }];
    }

    private offText(connector: Connector, choices: SavedChoices): string {

        return needsConnect(connector) && !choices[connector.id] ? `${connector.title} is not connected` : `${connector.title} is off`;
    }

    /**
     * What one `>` path points at: its line for the AI, and its
     * web address when it has one. Nothing at all for a first word that is
     * not a connector's id - that is just text.
     */
    async item(path: readonly string[], session?: Session): Promise<ItemReference | undefined> {

        const [id = "", ...rest] = path;
        const choices = this.choices();
        const connector = this.named(id);

        if (!connector?.paths || (connector.paths.ofSession && !session))
            return undefined;

        if (!isOn(connector, choices))
            return { problem: this.offText(connector, choices) };

        if (!this.on(choices, session).includes(connector))
            return { problem: `${connector.title} cannot be used in this session` };

        try {

            // A kept list past its time is good enough to name what a path points at.
            return await connector.paths.item(this.context(connector, choices, { mode: "stale", ...(session ? { session } : {}) }), rest);

        } catch (error) {

            return { problem: (error as Error).message };
        }
    }

    /**
     * One line per `>` path in the message. A path that does
     * not resolve is left as plain text and named in `note`.
     * `other`: reads a path that is no connector's, like a spec's.
     */
    async references(message: string, session?: Session, other?: (path: string[]) => Promise<ItemReference | undefined>): Promise<{ lines: string[]; note?: string }> {

        const lines: string[] = [];
        const problems: string[] = [];

        for (const path of pathsIn(message)) {

            const found = await this.item(path, session) ?? await other?.(path);

            if (found?.line)
                lines.push(found.line);
            else if (found?.problem)
                problems.push(`>${path.join(">")}: ${found.problem}`);
        }

        return {
            lines,
            ...(problems.length ? { note: `Sent as plain text - ${problems.join("; ")}.` } : {})
        };
    }

    // ---------------------------------------------------------------
    // The AI's tools
    // ---------------------------------------------------------------

    private allowed(connector: Connector, choices: SavedChoices): ToolDef[] {

        return toolsFor(connector.tools ?? [], choices[connector.id]?.sources);
    }

    /** The MCP tool list. With a session: only the tools of the connectors that session gets. */
    tools(session?: Session): ToolListing[] {

        const choices = this.choices();

        return this.on(choices, session).flatMap(one => [
            ...this.allowed(one, choices).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
            ...one.ownTools?.tools(session) ?? []
        ]);
    }

    /**
     * Runs one tool call. A tool that the choices do not allow is refused
     * even when a runtime calls it. A change asks the person first, every
     * time, unless its connector says otherwise; no answer is a no.
     */
    async call(name: string, args: unknown, from: Caller | Caller["ask"]): Promise<ToolAnswer> {

        const caller: Caller = typeof from === "function" ? { ask: from, note: () => undefined } : from;
        const choices = this.choices();

        for (const connector of this.on(choices)) {

            if (connector.ownTools?.owns(name))
                return connector.ownTools.call(name, args, caller);

            const tool = this.allowed(connector, choices).find(one => one.name === name);

            if (tool)
                return this.run(connector, tool, args, caller, choices);
        }

        return fails(`${name} is not allowed. The person chooses what the connectors may do on the Connectors page.`);
    }

    private async run(connector: Connector, tool: ToolDef, args: unknown, caller: Caller, choices: SavedChoices): Promise<ToolAnswer> {

        const input = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
        const { session } = caller;

        // Not listed for this session, so refused too.
        if (session && !this.on(choices, session).includes(connector))
            return fails(`${tool.name} is not for this session.`);

        try {

            const context = this.context(connector, choices, session ? { session } : {});

            if (tool.write) {

                const text = tool.describe?.(input, context) ?? tool.name;

                if (session?.readOnly)
                    return fails("Refused: a side chat only reads. It cannot change anything through a connector.");

                const asks = connector.asks?.() ?? true;

                // A variant has nobody to ask, so it changes nothing, also where no question would be asked.
                if (session?.unattended || (asks && !await caller.ask({ connector: connector.id, title: connector.title, tool: tool.name, text })))
                    return fails("The person said no. Nothing was changed.");
            }

            try {

                const result = await tool.run(input, context);

                // A change that went through: what it made or changed, for the session's list.
                const made = tool.write ? madeBy(tool, input, result) : undefined;

                return { text: tool.plainText ? String(result) : JSON.stringify(result, undefined, 1), ...(made ? { made } : {}) };

            } finally {

                // A change may have made a kept list wrong - a new wiki page, a
                // renamed repo. Even a failed one may have done part of it.
                if (tool.write)
                    this.cache.clear(connector.id);
            }

        } catch (error) {

            if (error instanceof ToolError || error instanceof ApiError)
                return fails(error.message);

            return fails(`${tool.name} failed: ${(error as Error).message}`);
        }
    }
}

/**
 * Said when a connector with tools of its own is on. The same change
 * made with the command line gets no card, so it is said in so many words.
 */
export function insteadOfNote(connectors: readonly Pick<Connector, "title" | "insteadOf">[]): string | undefined {

    const some = connectors.filter(one => one.insteadOf);

    if (!some.length)
        return undefined;

    return `For ${joined(some.map(one => one.title), "and")}, use Eesha Code's ${joined(some.map(one => one.insteadOf!.tools), "and")} tools, `
        + `not the ${joined(some.map(one => one.insteadOf!.command))} command line. `
        + "A change made through these tools shows the person a permission card first. The same change made with a command does not.";
}
