// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Connectors } from "../connectors/base/Connectors";
import { Tokens } from "../connectors/base/signIn";
import { SIGN_IN_CONNECTORS } from "../connectors/list";
import type { ConnectorCard, WorkspaceLink } from "../protocol";
import { accessAllowed, ADO_SOURCES, type ConnectorsConfig, GITHUB_SOURCES } from "./connectorKit";
import { type FakeClis, fakeClis } from "./fakeClis";

/*
 * What Azure DevOps and GitHub did before the connectors were put into
 * their own folders, so a move that changes any of it fails here:
 * every tool's name, text and input, every question before a write,
 * the cards, the sign-in, linked branches and pull requests.
 *
 * The web calls are faked, and `az` and `gh` are stand-ins (fakeClis.ts).
 */

const all = (connector: "ado" | "github", most: "read" | "write") => Object.fromEntries(
    (connector === "ado" ? ADO_SOURCES : GITHUB_SOURCES).map(source => [source, accessAllowed(connector, source, most) ? most : "read"]));

const config = (most: "read" | "write"): ConnectorsConfig => ({
    ado: { reach: [{ org: "contoso", project: "Web App" }], sources: all("ado", most) },
    github: { reach: ["octocat/hello"], sources: all("github", most) }
}) as ConnectorsConfig;

interface Call { url: string; method: string; body?: unknown; auth?: string }

function fakeFetch(routes: [RegExp, unknown, number?][]) {

    const calls: Call[] = [];

    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {

        const text = String(url);
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;

        calls.push({ url: text, method: init?.method ?? "GET", ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}), ...(auth ? { auth } : {}) });

        const found = routes.find(([pattern]) => pattern.test(text));

        return found
            ? new Response(JSON.stringify(found[1]), { status: found[2] ?? 200 })
            : new Response(JSON.stringify({ message: "no route" }), { status: 404 });
    }) as typeof fetch;

    return { fetcher, calls };
}

function service(chosen: ConnectorsConfig, routes: [RegExp, unknown, number?][] = [], folders: string[] = []) {

    const fake = fakeFetch(routes);
    const onSignIn = vi.fn();

    return {
        calls: fake.calls,
        onSignIn,
        connectors: new Connectors({
            list: SIGN_IN_CONNECTORS,
            folders: () => folders,
            onSignIn,
            readConfig: () => chosen,
            fetcher: fake.fetcher,
            tokens: { get: async () => "token", forget: () => undefined },
            cacheFile: false
        })
    };
}

/** An input for each write tool, with every part its question can name. */
const WRITES: Record<string, Record<string, unknown>> = {
    ado_add_work_item_comment: { id: 5, text: "Done." },
    ado_update_work_item: { id: 5, fields: { "System.State": "Resolved" } },
    ado_create_work_item: { type: "Bug", title: "Crash", fields: { "System.Description": "It stops." } },
    ado_start_build_run: { pipelineId: 3, branch: "main", parameters: { env: "test" } },
    ado_cancel_build_run: { id: 9 },
    ado_start_release: { pipelineId: 4, description: "Nightly" },
    ado_retry_release_stage: { releaseId: 6, stageId: 2 },
    ado_comment_pull_request: { id: 41, text: "Looks good.", file: "src/a.ts", line: 12 },
    ado_create_pull_request: { repo: "web", title: "Fix login", from: "fix", into: "main", draft: true },
    ado_vote_pull_request: { id: 41, vote: "approve" },
    ado_complete_pull_request: { id: 41, mergeStrategy: "squash", deleteSourceBranch: true },
    gh_comment_pull_request: { number: 12, body: "Looks good." },
    gh_create_pull_request: { title: "Fix login", head: "fix", base: "main", draft: true },
    gh_approve_pull_request: { number: 12, body: "Nice." },
    gh_run_workflow: { workflow: "ci.yml", ref: "main", inputs: { env: "test" } },
    gh_rerun_workflow_run: { run: 900, all: true },
    gh_cancel_workflow_run: { run: 900 },
    gh_create_release: { tag: "v1.0.0", name: "One", target: "main", notes: "First.", draft: false },
    gh_comment_issue: { number: 4, body: "Seen." },
    gh_create_issue: { title: "Crash", labels: ["bug"], body: "It stops." },
    gh_update_issue: { number: 4, state: "closed", title: "Crash on save", labels: ["bug"], assignees: ["octocat"] }
};

describe("the tools the AI gets", () => {

    it("are the same names, texts, inputs and order, with every source at the most it may have", async () => {

        await expect(JSON.stringify(service(config("write")).connectors.tools(), undefined, 2)).toMatchFileSnapshot("connectorTools.json");
    });

    it("on Read are the same list without the ones that change something", () => {

        const names = (most: "read" | "write") => service(config(most)).connectors.tools().map(tool => tool.name);

        expect(names("read")).toEqual(names("write").filter(name => !(name in WRITES)));
    });

    it("that change something ask with the same words", async () => {

        const asked: Record<string, string> = {};

        for (const [name, args] of Object.entries(WRITES))
            await service(config("write")).connectors.call(name, args, async question => { asked[name] = question.text; return false; });

        await expect(JSON.stringify(asked, undefined, 2)).toMatchFileSnapshot("connectorQuestions.json");
    });

    it("are refused when not allowed, in the same words", async () => {

        const { connectors } = service(config("read"));

        for (const name of ["gh_create_issue", "ado_create_work_item", "no_such_tool"])
            expect(await connectors.call(name, {}, async () => true)).toEqual({
                text: `${name} is not allowed. The person chooses what the connectors may do on the Connectors page.`,
                isError: true
            });
    });
});

describe("opening a pull request from Finish work item", () => {

    const ask = { branch: "fix", base: "main", title: "Fix login", body: " What changed. " };

    const workItem: WorkspaceLink = { connector: "ado", kind: "workitem", id: "12", title: "Login", path: ["ado", "workitems", "12"] };

    const issue: WorkspaceLink = { connector: "github", kind: "issue", id: "octocat/hello#4", title: "Login", path: ["github", "issues", "4"] };

    const GITHUB_PULL: [RegExp, unknown][] = [[/repos\/octocat\/hello\/pulls$/, { number: 7, html_url: "https://github.com/octocat/hello/pull/7" }]];

    const sent = (calls: Call[]) => calls.filter(call => call.method === "POST").map(call => call.body);

    it("on GitHub says which issue it closes", async () => {

        const { connectors, calls } = service(config("write"), GITHUB_PULL);

        expect(await connectors.openPullRequest({ ...ask, remoteUrl: "https://github.com/octocat/hello.git", link: issue })).toEqual({ url: "https://github.com/octocat/hello/pull/7" });
        expect(sent(calls)).toEqual([{ title: "Fix login", head: "fix", base: "main", body: "What changed.\n\nCloses octocat/hello#4", draft: false }]);
    });

    it("on GitHub names an ADO work item as AB#", async () => {

        const { connectors, calls } = service(config("write"), GITHUB_PULL);

        await connectors.openPullRequest({ ...ask, body: "", remoteUrl: "git@github.com:octocat/hello.git", link: workItem });

        expect(sent(calls)).toEqual([expect.objectContaining({ body: "AB#12" })]);
    });

    it("on ADO links the work item, and names an issue in the text", async () => {

        const routes: [RegExp, unknown][] = [
            [/git\/repositories\?/, { value: [{ id: "r1", name: "web", defaultBranch: "refs/heads/main" }] }],
            [/pullrequests/i, { pullRequestId: 41, title: "Fix login", repository: { id: "r1", name: "web" } }]
        ];
        const remoteUrl = "https://dev.azure.com/contoso/Web%20App/_git/web";
        const first = service(config("write"), routes);
        const second = service(config("write"), routes);

        expect(await first.connectors.openPullRequest({ ...ask, remoteUrl, link: workItem })).toEqual({ url: expect.stringContaining("41") });
        expect(sent(first.calls)).toEqual([expect.objectContaining({ title: "Fix login", description: "What changed.", workItemRefs: [{ id: "12" }] })]);

        await second.connectors.openPullRequest({ ...ask, remoteUrl, link: issue });

        const body = sent(second.calls)[0] as Record<string, unknown>;

        expect(body.description).toBe("What changed.\n\nCloses octocat/hello#4");
        expect(body).not.toHaveProperty("workItemRefs");
    });

    it("is refused on another host, and without Read and write", async () => {

        const { connectors, calls } = service(config("read"));

        expect(await connectors.openPullRequest({ ...ask, remoteUrl: "https://gitlab.com/a/b.git" })).toEqual({ problem: "The remote https://gitlab.com/a/b.git is not on Azure DevOps or GitHub." });
        expect(await connectors.openPullRequest({ ...ask, remoteUrl: "https://github.com/octocat/hello" })).toEqual({
            problem: "gh_create_pull_request is not allowed. The person chooses what the connectors may do on the Connectors page. Pull requests need Read and write."
        });
        expect(calls).toEqual([]);
    });
});

describe("the branches a linked item has", () => {

    it("on ADO are its Branch links, each once", async () => {

        const url = (branch: string) => `vstfs:///Git/Ref/p1%2Fr1%2FGB${encodeURIComponent(branch)}`;
        const { connectors } = service(config("read"), [
            [/workitems\/12\?/i, {
                id: 12, fields: { "System.Title": "Login", "System.WorkItemType": "Bug", "System.TeamProject": "Web App" },
                relations: [
                    { rel: "ArtifactLink", url: url("feature/login"), attributes: { name: "Branch" } },
                    { rel: "ArtifactLink", url: url("feature/login"), attributes: { name: "Branch" } },
                    { rel: "ArtifactLink", url: "vstfs:///Git/PullRequestId/x", attributes: { name: "Pull Request" } }
                ]
            }],
            [/comments/, { comments: [] }]
        ]);

        expect(await connectors.linkedBranches({ connector: "ado", kind: "workitem", id: "12", title: "Login", path: ["ado", "workitems", "12"] })).toEqual(["feature/login"]);
    });

    it("on GitHub are the issue's linked branches", async () => {

        const link: WorkspaceLink = { connector: "github", kind: "issue", id: "octocat/hello#4", title: "Login", path: ["github", "issues", "4"] };
        const { connectors, calls } = service(config("read"), [
            [/graphql/, { data: { repository: { issue: { linkedBranches: { nodes: [{ ref: { name: "4-login" } }, {}] } } } } }]
        ]);

        expect(await connectors.linkedBranches(link)).toEqual(["4-login"]);
        expect(calls[0]!.body).toMatchObject({ variables: { owner: "octocat", name: "hello", number: 4 } });
        expect(await service({}).connectors.linkedBranches(link)).toEqual({ problem: "GitHub is not connected." });
    });
});

/** The parts of a card that say who is signed in and what there is to pick. */
const shown = ({ id, title, on, signIn, reach, config }: ConnectorCard) => ({ id, title, on, signIn, found: reach?.found, offered: reach?.offered, ...(config ? { config } : {}) });

describe("sign-in through az and gh", () => {

    let clis: FakeClis;

    beforeEach(() => { clis = fakeClis(); });

    afterEach(() => clis.stop());

    it("shows a card with how to install a CLI that is missing", async () => {

        clis.stop();
        clis = fakeClis({}, ["gh"]);

        expect((await service({}).connectors.cards()).map(shown)).toEqual([
            {
                id: "ado", title: "Azure DevOps", on: false, found: [], offered: [],
                signIn: { cli: "az", command: "az login", installed: false, running: false, install: "Install the Azure CLI: https://learn.microsoft.com/cli/azure/install-azure-cli - then sign in here." }
            },
            { id: "github", title: "GitHub", on: false, found: [], offered: [], signIn: { cli: "gh", command: "gh auth login", installed: true, running: false } }
        ]);
    });

    it("shows the account, what is connected, what the remotes point to, and what there is to pick", async () => {

        clis.set({ az: "sj@contoso.com", gh: "octocat" });

        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-remotes-"));

        execFileSync("git", ["init", "-q"], { cwd: folder });
        execFileSync("git", ["remote", "add", "origin", "https://github.com/octocat/hello.git"], { cwd: folder });
        execFileSync("git", ["remote", "add", "work", "https://dev.azure.com/contoso/Web%20App/_git/web"], { cwd: folder });

        const chosen = config("read");
        const { connectors } = service(chosen, [
            [/profiles\/me/, { publicAlias: "me-1" }],
            [/_apis\/accounts/, { value: [{ accountName: "fabrikam" }, { accountName: "contoso" }, { accountName: "closed" }] }],
            [/contoso\/_apis\/projects/, { value: [{ name: "Web App" }, { name: "Shop" }] }],
            [/fabrikam\/_apis\/projects/, { value: [{ name: "Ops" }] }],
            [/api\.github\.com\/user$/, { login: "octocat" }],
            [/user\/orgs/, [{ login: "github" }]],
            [/user\/repos/, [{ full_name: "octocat/hello" }]],
            [/orgs\/github\/repos/, [{ full_name: "github/docs" }]]
        ], [folder]);

        expect((await connectors.cards()).map(shown)).toEqual([
            {
                id: "ado", title: "Azure DevOps", on: true, signIn: { cli: "az", command: "az login", installed: true, account: "sj@contoso.com", running: false },
                config: { reach: ["contoso/Web App"], sources: chosen.ado!.sources }, found: ["contoso/Web App"],
                offered: [{ name: "contoso", items: ["contoso/Shop", "contoso/Web App"] }, { name: "fabrikam", items: ["fabrikam/Ops"] }]
            },
            {
                id: "github", title: "GitHub", on: true, signIn: { cli: "gh", command: "gh auth login", installed: true, account: "octocat", running: false },
                config: chosen.github, found: ["octocat/hello"],
                offered: [{ name: "octocat", items: ["octocat/hello"] }, { name: "github", items: ["github/docs"] }]
            }
        ]);
    });

    it("a quick answer asks az and gh nothing, and says the sign-in is being checked", async () => {

        clis.stop();
        clis = fakeClis({ az: "sj@contoso.com" }, ["az"]);

        const { connectors, calls } = service(config("read"));
        const [ado, github] = await connectors.cards({ quick: true });

        expect(ado).toMatchObject({ on: true, signIn: { installed: true, checking: true }, config: { reach: ["contoso/Web App"] }, reach: { offered: [] } });
        expect(ado!.signIn).not.toHaveProperty("account");
        expect(github!.signIn).toMatchObject({ installed: false });
        expect(github!.signIn).not.toHaveProperty("checking");
        expect(calls).toEqual([]);
        expect(clis.calls()).toEqual([]);

        expect((await connectors.cards())[0]!.signIn).toMatchObject({ account: "sj@contoso.com" });
    });

    it("signs in to GitHub: passes on the code and the page, and presses Enter for gh", async () => {

        const { connectors, onSignIn } = service({});

        expect(connectors.signIn("github")).toEqual({ ok: true });
        expect(connectors.signIn("github")).toEqual({ problem: "A sign-in is already running - finish it in the browser, or stop it." });

        await vi.waitFor(() => expect(onSignIn).toHaveBeenCalledWith("github", { done: { ok: true, account: "octocat" } }), { timeout: 20_000 });

        expect(onSignIn).toHaveBeenCalledWith("github", expect.objectContaining({ code: "AB12-CD34" }));
        expect(onSignIn).toHaveBeenCalledWith("github", expect.objectContaining({ url: "https://github.com/login/device" }));
        expect(clis.calls()[0]).toBe("gh auth login --web --hostname github.com --git-protocol https");
    });

    it("signs in to ADO with az only, and says why a sign-in failed", async () => {

        const { connectors, onSignIn } = service({});

        connectors.signIn("ado");
        await vi.waitFor(() => expect(onSignIn).toHaveBeenCalledWith("ado", { done: { ok: true, account: "sj@contoso.com" } }), { timeout: 20_000 });
        expect(clis.calls()[0]).toBe("az login --allow-no-subscriptions --only-show-errors -o none");

        clis.set({ signInFails: "No network." });
        onSignIn.mockClear();
        connectors.signIn("ado");
        await vi.waitFor(() => expect(onSignIn).toHaveBeenCalledWith("ado", { done: { problem: "No network." } }), { timeout: 20_000 });
    });

    it("asks the CLI for a token once, again when it runs out, and never writes it", async () => {

        clis.set({ az: "sj@contoso.com", gh: "octocat" });

        const tokens = new Tokens(SIGN_IN_CONNECTORS);
        const asked = () => clis.calls().filter(call => /token/.test(call));

        expect(await Promise.all([tokens.get("ado"), tokens.get("ado")])).toEqual(["az-token", "az-token"]);
        expect(await tokens.get("ado")).toBe("az-token");
        expect(await tokens.get("github")).toBe("gh-token");
        expect(asked()).toEqual([
            "az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 -o json",
            "gh auth token --hostname github.com"
        ]);

        // Less than five minutes left counts as run out.
        clis.set({ az: "sj@contoso.com", azTokenSeconds: 60 });
        tokens.forget("ado");
        await tokens.get("ado");
        await tokens.get("ado");
        expect(asked()).toHaveLength(4);

        clis.set({});
        await expect(new Tokens(SIGN_IN_CONNECTORS).get("github")).rejects.toThrow("Please sign in.");
    });
});

describe("eesha connect", () => {

    let clis: FakeClis;
    let before: string[];
    let folder: string;
    let where: string;

    const settings = () => path.join(os.homedir(), ".eesha", "settings.json");

    beforeEach(() => {

        clis = fakeClis();
        before = process.argv;
        where = process.cwd();
        folder = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-connect-"));
        execFileSync("git", ["init", "-q"], { cwd: folder });
        execFileSync("git", ["remote", "add", "origin", "https://github.com/octocat/hello.git"], { cwd: folder });
        fs.rmSync(settings(), { force: true });
    });

    afterEach(() => {

        clis.stop();
        process.argv = before;
        vi.restoreAllMocks();
        vi.resetModules();
        fs.rmSync(settings(), { force: true });
    });

    /** Runs the command in this process: what it printed, and its exit code. */
    async function run(...args: string[]): Promise<{ code: number; said: string }> {

        const said: string[] = [];

        process.argv = ["node", "eesha", "connect", ...args];
        vi.spyOn(process, "cwd").mockReturnValue(folder);
        vi.spyOn(console, "log").mockImplementation(text => void said.push(String(text)));
        vi.spyOn(console, "error").mockImplementation(text => void said.push(String(text)));

        const code = new Promise<number>(resolve => {

            vi.spyOn(process, "exit").mockImplementation(((given: unknown) => { resolve(Number(given)); return undefined; }) as never);
        });

        vi.resetModules();
        await import("../cli" as string);

        return { code: await code, said: said.join("\n") };
    }

    it("signs in, then saves what the folder's remotes point to on Read", async () => {

        const { code, said } = await run("github");

        expect(code).toBe(0);
        expect(said).toContain("One-time code: AB12-CD34");
        expect(said).toContain("Signed in as octocat.");
        expect(said).toContain("In reach: octocat/hello.");

        const saved = JSON.parse(fs.readFileSync(settings(), "utf8")).eesha.connectors.github;

        expect(saved.reach).toEqual(["octocat/hello"]);
        expect(saved.sources).toMatchObject({ pulls: "read", repos: "read", issues: "read", projects: "off" });
        expect(where).not.toBe(folder);
    });

    it("leaves saved choices as they are, and says when the name is wrong or the CLI is missing", async () => {

        fs.mkdirSync(path.dirname(settings()), { recursive: true });
        fs.writeFileSync(settings(), JSON.stringify({ eesha: { connectors: { github: { reach: ["me"], sources: { issues: "write" } } } } }));
        clis.set({ gh: "octocat" });

        expect((await run("github")).said).toContain("Connected already.");
        expect(JSON.parse(fs.readFileSync(settings(), "utf8")).eesha.connectors.github).toMatchObject({ reach: ["me"], sources: { issues: "write" } });

        expect(await run("jira")).toMatchObject({ code: 2, said: "Say which: eesha connect ado, or eesha connect github." });

        clis.stop();
        clis = fakeClis({}, ["gh"]);
        expect(await run("ado")).toMatchObject({ code: 1, said: expect.stringContaining("Install the Azure CLI") });
    });
});
