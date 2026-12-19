// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import * as fs from "fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { adoRepoOf } from "../connectors/ado";
import type { AdoConfig } from "../connectors/ado/choices";
import { Connectors, pathsIn } from "../connectors/base/Connectors";
import { readChoices, removeChoices, saveChoices } from "../connectors/base/settings";
import { githubRepoOf } from "../connectors/github";
import type { GithubConfig } from "../connectors/github/choices";
import { SIGN_IN_CONNECTORS } from "../connectors/list";
import type { ConnectorAccess } from "../protocol";
import { accessAllowed, ADO_SOURCES, checkConnector, connector, type ConnectorsConfig, GITHUB_SOURCES, toolsOf } from "./connectorKit";
import { eeshaPath } from "../paths";

/*
 * The connectors with the web calls faked: no CLI is
 * run and nothing leaves the machine.
 */

/** A fake fetch: the first route whose pattern the URL matches answers. Text is sent as it is, anything else as JSON. */
function fakeFetch(routes: [RegExp, unknown, number?][]) {

    const calls: { url: string; method: string; body?: unknown; contentType?: string }[] = [];

    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {

        const text = String(url);
        const contentType = (init?.headers as Record<string, string> | undefined)?.["Content-Type"];

        calls.push({ url: text, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, ...(contentType ? { contentType } : {}) });

        const found = routes.find(([pattern]) => pattern.test(text));

        if (!found)
            return new Response(JSON.stringify({ message: "no route" }), { status: 404 });

        return new Response(typeof found[1] === "string" ? found[1] : JSON.stringify(found[1]), { status: found[2] ?? 200 });
    });

    return { fetcher: fetcher as unknown as typeof fetch, calls };
}

const tokens = { get: async () => "token", forget: () => undefined };

/** Every ADO source off but the ones given. */
function adoSources(given: Partial<Record<string, ConnectorAccess>>): AdoConfig["sources"] {

    return { ...Object.fromEntries(ADO_SOURCES.map(source => [source, "off"])), ...given } as AdoConfig["sources"];
}

/** Every GitHub source off but the ones given. */
function githubSources(given: Partial<Record<string, ConnectorAccess>>): GithubConfig["sources"] {

    return { ...Object.fromEntries(GITHUB_SOURCES.map(source => [source, "off"])), ...given } as GithubConfig["sources"];
}

const ADO_ONE: ConnectorsConfig = {
    ado: { reach: [{ org: "contoso", project: "Web App" }], sources: adoSources({ workitems: "write", builds: "read" }) }
};

const WORK_ITEM = {
    id: 12345,
    fields: { "System.Id": 12345, "System.Title": "Login fails", "System.State": "Active", "System.WorkItemType": "Bug", "System.TeamProject": "Web App" }
};

function connectors(config: ConnectorsConfig, routes: [RegExp, unknown, number?][] = []) {

    const fake = fakeFetch(routes);

    return {
        ...fake,
        service: new Connectors({ list: SIGN_IN_CONNECTORS, folders: () => [], onSignIn: () => undefined, readConfig: () => config, fetcher: fake.fetcher, tokens, cacheFile: false })
    };
}

describe("git remotes", () => {

    it("reads the ADO and GitHub remote forms", () => {

        expect(adoRepoOf("https://contoso@dev.azure.com/contoso/Web%20App/_git/web")).toEqual({ org: "contoso", project: "Web App", repo: "web" });
        expect(adoRepoOf("https://contoso.visualstudio.com/DefaultCollection/Web/_git/web")).toEqual({ org: "contoso", project: "Web", repo: "web" });
        expect(adoRepoOf("git@ssh.dev.azure.com:v3/contoso/Web/web")).toEqual({ org: "contoso", project: "Web", repo: "web" });
        expect(githubRepoOf("https://github.com/octocat/hello.git")).toBe("octocat/hello");
        expect(githubRepoOf("git@github.com:octocat/hello.git")).toBe("octocat/hello");
        expect(adoRepoOf("https://gitlab.com/a/b.git")).toBeUndefined();
        expect(githubRepoOf("https://gitlab.com/a/b.git")).toBeUndefined();
    });
});

describe("pathsIn", () => {

    it("finds each > path once, and leaves quotes and arrows alone", () => {

        expect(pathsIn("fix >ado>workitems>12345, see >github>pulls>7. a -> b\n> quoted >ado>workitems>12345")).toEqual([
            ["ado", "workitems", "12345"],
            ["github", "pulls", "7"]
        ]);
    });
});

describe("connector choices", () => {

    afterEach(() => fs.rmSync(eeshaPath("settings.json"), { force: true }));

    it("refuses write access to GitHub repos and bad reach", () => {

        expect(checkConnector("github", { reach: ["octocat"], sources: { pulls: "write", repos: "write" } })).toEqual({ problem: "repos can only be off or read." });
        expect(checkConnector("ado", { reach: [{ org: "contoso" }], sources: {} })).toHaveProperty("problem");
    });

    it("saves into eesha.connectors and removes again, keeping the rest and the switch", async () => {

        fs.mkdirSync(eeshaPath(), { recursive: true });
        fs.writeFileSync(eeshaPath("settings.json"), JSON.stringify({ eesha: { theme: "light" } }));

        expect(await saveChoices(connector("github"), { reach: ["octocat"], sources: githubSources({ pulls: "read" }) })).toEqual({ ok: true });
        expect(readChoices(SIGN_IN_CONNECTORS).github).toEqual({ reach: ["octocat"], sources: githubSources({ pulls: "read" }) });

        expect(await removeChoices(connector("github"))).toEqual({ ok: true });
        expect(JSON.parse(fs.readFileSync(eeshaPath("settings.json"), "utf8"))).toEqual({ eesha: { theme: "light", connectors: { github: { enabled: true } } } });
    });
});

describe("Connectors", () => {

    it("lists the connected connectors, then the sources that are not off", async () => {

        const { service } = connectors(ADO_ONE);

        expect(await service.search([], "")).toEqual([{ name: "ado", detail: "Azure DevOps" }]);
        // One project in reach: no project level; "mine" comes first.
        expect((await service.search(["ado"], "")).map(row => row.name)).toEqual(["mine", "workitems", "builds"]);
    });

    it("says how to connect when nothing is connected", async () => {

        const { service } = connectors({});

        expect(await service.search([], "")).toEqual([expect.objectContaining({ disabled: true })]);
    });

    it("finds a work item by number and gives its reference line", async () => {

        const { service } = connectors(ADO_ONE, [[/wit\/workitems\/12345/, WORK_ITEM]]);

        expect(await service.search(["ado", "workitems"], "12345")).toEqual([
            { name: "12345", detail: "Bug - Login fails - Active", leaf: true }
        ]);

        const found = await service.references("look at >ado>workitems>12345 please");

        expect(found.lines).toEqual([
            "ADO Bug 12345 in contoso/Web App - Login fails - Active - https://dev.azure.com/contoso/Web%20App/_workitems/edit/12345 - read it with ado_read_work_item."
        ]);
        expect(found.note).toBeUndefined();

        // One item on its own gives its web address as a field, not only inside the line.
        expect(await service.item(["ado", "workitems", "12345"])).toEqual({
            line: found.lines[0],
            link: "https://dev.azure.com/contoso/Web%20App/_workitems/edit/12345",
            subject: { number: 12345, title: "Login fails", project: "contoso/Web-App" }
        });
    });

    it("names a path that does not resolve in the note", async () => {

        const { service } = connectors(ADO_ONE);

        const found = await service.references(">ado>releases>x and >github>pulls>1");

        expect(found.lines).toEqual([]);
        expect(found.note).toContain("releases is off");
        expect(found.note).toContain("GitHub is not connected");
    });

    it("lists only the tools the access allows", () => {

        const names = connectors(ADO_ONE).service.tools().map(tool => tool.name);

        expect(names).toContain("ado_add_work_item_comment");
        expect(names).toContain("ado_read_build_run");
        expect(names).not.toContain("ado_start_build_run");
        expect(names.some(name => name.includes("release"))).toBe(false);
    });

    it("refuses a tool that is not allowed, even when called", async () => {

        const ask = vi.fn(async () => true);
        const { service, calls } = connectors(ADO_ONE);

        expect(await service.call("ado_start_build_run", { pipelineId: 1 }, ask)).toEqual(expect.objectContaining({ isError: true }));
        expect(ask).not.toHaveBeenCalled();
        expect(calls).toEqual([]);
    });

    it("asks before a write, and changes nothing on a no", async () => {

        const { service, calls } = connectors(ADO_ONE, [[/wit\/workitems\/12345/, WORK_ITEM], [/comments/, { id: 9 }]]);

        const no = await service.call("ado_add_work_item_comment", { id: 12345, text: "Fixed <b>it</b>\nin 1.2" }, async question => {

            expect(question).toEqual({ connector: "ado", title: "Azure DevOps", tool: "ado_add_work_item_comment", text: "Add a comment to work item 12345 in contoso/Web App:\n\nFixed <b>it</b>\nin 1.2" });

            return false;
        });

        // No `made` either: a refused write makes nothing.
        expect(no).toEqual({ text: "The person said no. Nothing was changed.", isError: true });
        expect(calls).toEqual([]);

        const yes = await service.call("ado_add_work_item_comment", { id: 12345, text: "Fixed <b>it</b>\nin 1.2" }, async () => true);

        expect(yes.isError).toBeUndefined();
        expect(calls.at(-1)).toEqual(expect.objectContaining({ method: "POST", body: { text: "Fixed &lt;b&gt;it&lt;/b&gt;<br>in 1.2" } }));

        // A comment makes nothing new for the session's list.
        expect(yes.made).toBeUndefined();
    });

    it("keeps GitHub searches to what is in reach", async () => {

        const config: ConnectorsConfig = { github: { reach: ["octocat/hello"], sources: githubSources({ pulls: "read", repos: "read" }) } };
        const { service, calls } = connectors(config, [[/search\/issues/, { items: [{
            number: 7, title: "Add a test", state: "open", html_url: "https://github.com/octocat/hello/pull/7",
            repository_url: "https://api.github.com/repos/octocat/hello", user: { login: "octocat" }
        }] }]]);

        // One repo in reach: a pull request is named by its number alone.
        expect(await service.search(["github", "pulls"], "test")).toEqual([{ name: "7", detail: "Add a test - octocat", leaf: true }]);
        expect(decodeURIComponent(calls[0].url)).toContain("is:pr is:open repo:octocat/hello test");

        expect(await service.call("gh_read_repo", { repo: "someone/else" }, async () => true)).toEqual({
            text: "someone/else is not in reach. In reach: octocat/hello.",
            isError: true
        });
    });

    it("lists the repos first after >github>, then that repo's sources", async () => {

        const config: ConnectorsConfig = { github: { reach: ["octocat", "octocat/tools"], sources: githubSources({ pulls: "read", issues: "read" }) } };
        const { service, calls } = connectors(config, [
            [/search\/repositories/, { items: [
                { full_name: "octocat/hello", description: "Hi", html_url: "https://github.com/octocat/hello" },
                { full_name: "octocat/tools", html_url: "https://github.com/octocat/tools" }
            ] }],
            [/pulls\/7$/, { number: 7, title: "Add a test", state: "open", html_url: "https://github.com/octocat/hello/pull/7", head: { ref: "t", sha: "a" }, base: { ref: "main" } }],
            [/search\/issues/, { items: [{
                number: 7, title: "Add a test", state: "open", html_url: "https://github.com/octocat/hello/pull/7",
                repository_url: "https://api.github.com/repos/octocat/hello", user: { login: "octocat" }
            }] }]
        ]);

        expect((await service.search(["github"], "")).slice(1)).toEqual([{ name: "octocat/hello", detail: "Hi" }, { name: "octocat/tools", detail: undefined }]);
        expect(decodeURIComponent(calls[0].url)).toContain("user:octocat repo:octocat/tools");

        expect((await service.search(["github", "octocat/hello"], "")).map(row => row.name)).toEqual(["pulls", "issues"]);

        // Inside a picked repo, a pull request is named by its number alone, and searches keep to that repo.
        expect(await service.search(["github", "octocat/hello", "pulls"], "test")).toEqual([{ name: "7", detail: "Add a test - octocat", leaf: true }]);
        expect(decodeURIComponent(calls.at(-1)!.url)).toContain("is:pr is:open repo:octocat/hello test");

        expect((await service.references(">github>octocat/hello>pulls>7")).lines[0]).toContain("GitHub pull request octocat/hello#7");

        expect((await service.item(["github", "octocat/hello", "pulls", "7"]))?.link).toMatch(/^https:\/\/github\.com\/octocat\/hello\/pull\/7$/);

        const wrong = await service.references(">github>pulls>7 and >github>someone/else>pulls>1");

        expect(wrong.lines).toEqual([]);
        expect(wrong.note).toContain("pulls is not a repo in reach");
        expect(wrong.note).toContain("someone/else is not a repo in reach");
    });

    it("asks for a new token once when a call is refused", async () => {

        const fresh: boolean[] = [];
        const fake = fakeFetch([[/wit\/workitems\/12345/, { message: "expired" }, 401]]);
        const service = new Connectors({
            list: SIGN_IN_CONNECTORS,
            folders: () => [],
            onSignIn: () => undefined,
            readConfig: () => ADO_ONE,
            fetcher: fake.fetcher,
            tokens: { get: async (_id, again) => { fresh.push(!!again); return "t"; }, forget: () => undefined },
            cacheFile: false
        });

        const result = await service.call("ado_read_work_item", { id: 12345 }, async () => true);

        expect(fresh).toEqual([false, true]);
        expect(result.isError).toBe(true);
        expect(result.text).toContain("az login");
        expect(result.text).toContain("Microsoft Entra");
    });
});

describe("a workspace's linked work item or issue", () => {

    const two: ConnectorsConfig = {
        ado: { reach: [{ org: "contoso", project: "Web App" }, { org: "contoso", project: "Shop" }], sources: adoSources({ workitems: "read", builds: "read" }) },
        github: { reach: ["octocat", "octocat/tools"], sources: githubSources({ issues: "read" }) }
    };

    const ISSUE = { number: 12, title: "Crash on start", state: "open", html_url: "https://github.com/octocat/tools/issues/12", repository_url: "https://api.github.com/repos/octocat/tools", body: "" };

    it("is made from an ADO work item, named by its number, with its own path even when picked through mine", async () => {

        const { service } = connectors(ADO_ONE, [[/wit\/workitems\/12345/, WORK_ITEM]]);
        const expected = {
            link: {
                connector: "ado", kind: "workitem", id: "12345", title: "Login fails",
                path: ["ado", "workitems", "12345"],
                url: "https://dev.azure.com/contoso/Web%20App/_workitems/edit/12345"
            }
        };

        expect(await service.linkItem(["ado", "workitems", "12345"])).toEqual(expected);
        expect(await service.linkItem(["ado", "mine", "workitems", "12345"])).toEqual(expected);
    });

    it("keeps the project level in the path when more than one ADO project is in reach", async () => {

        const { service } = connectors(two, [[/wit\/workitems\/12345/, WORK_ITEM]]);
        const made = await service.linkItem(["ado", "contoso/Web-App", "workitems", "12345"]);

        expect("link" in made && made.link.path).toEqual(["ado", "contoso/Web-App", "workitems", "12345"]);
    });

    it("is made from a GitHub issue, named owner/repo#number", async () => {

        const { service } = connectors(two, [[/repos\/octocat\/tools\/issues\/12/, ISSUE]]);

        expect(await service.linkItem(["github", "octocat/tools", "issues", "12"])).toEqual({
            link: {
                connector: "github", kind: "issue", id: "octocat/tools#12", title: "Crash on start",
                path: ["github", "octocat/tools", "issues", "12"],
                url: "https://github.com/octocat/tools/issues/12"
            }
        });
    });

    it("is refused for anything else: a container level, a build, an item that cannot be read", async () => {

        const { service } = connectors(ADO_ONE);

        expect(await service.linkItem(["ado", "workitems"])).toEqual({ problem: "Pick an Azure DevOps work item or a GitHub issue." });
        expect("problem" in await service.linkItem(["ado", "workitems", "999"])).toBe(true);
    });

    it("is offered first at the top of the > list as its whole path, a leaf, while its connector is set up", async () => {

        const { service } = connectors(two);
        const link = { connector: "ado" as const, kind: "workitem" as const, id: "12345", title: "Login fails", path: ["ado", "contoso/Shop", "workitems", "12345"] };

        expect((await service.search([], "", { link }))[0]).toEqual({
            name: "ado>contoso/Shop>workitems>12345", detail: "This workspace's work item - Login fails", leaf: true
        });

        // Typing filters it like the other rows - by its path or its title.
        expect((await service.search([], "github", { link })).map(row => row.name)).toEqual(["github"]);
        expect((await service.search([], "login", { link })).map(row => row.name)).toEqual(["ado>contoso/Shop>workitems>12345"]);

        // Its connector gone: no row.
        expect((await service.search([], "", { link: { ...link, connector: "github" as const, path: ["github", "x/y", "issues", "1"] } })).map(row => row.name))
            .toEqual(["github>x/y>issues>1", "ado", "github"]);
        expect((await connectors({ github: two.github }).service.search([], "", { link })).map(row => row.name)).toEqual(["github"]);
    });
});

describe("ADO sources beyond work items and pipelines", () => {

    const ALL: ConnectorsConfig = {
        ado: { reach: [{ org: "contoso", project: "Shop" }], sources: adoSources({ repos: "read", pulls: "write", wiki: "read", testplans: "read", queries: "read" }) }
    };

    const PULL = {
        pullRequestId: 41, title: "Fix login", status: "active", sourceRefName: "refs/heads/fix", targetRefName: "refs/heads/main",
        repository: { id: "r1", name: "web" }, lastMergeSourceCommit: { commitId: "abc" }
    };

    it("lists every source that is on, in the source order", async () => {

        const { service } = connectors(ALL);

        expect((await service.search(["ado"], "")).map(row => row.name)).toEqual(["mine", "queries", "repos", "pulls", "wiki", "testplans"]);
    });

    it("lists repos in the picker and gives the clone URL in the reference line", async () => {

        const { service } = connectors(ALL, [[/git\/repositories\?/, { value: [{ id: "r1", name: "web app", defaultBranch: "refs/heads/main", remoteUrl: "https://contoso@dev.azure.com/contoso/Shop/_git/web%20app", webUrl: "https://x/web" }] }]]);

        expect(await service.search(["ado", "repos"], "web")).toEqual([{ name: "web-app", detail: "main", leaf: true }]);
        expect((await service.references(">ado>repos>web-app")).lines[0]).toContain("git clone https://contoso@dev.azure.com/contoso/Shop/_git/web%20app");
    });

    it("votes on a pull request as the signed-in person, after asking", async () => {

        const { service, calls } = connectors(ALL, [
            [/connectionData/, { authenticatedUser: { id: "me-1" } }],
            [/reviewers\/me-1/, { vote: 10 }],
            [/git\/pullrequests\/41/, PULL]
        ]);
        const ask = vi.fn(async () => true);

        const result = await service.call("ado_vote_pull_request", { id: 41, vote: "approve" }, ask);

        expect(result.isError).toBeUndefined();
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Vote \"approve\" on pull request 41 in contoso/Shop" }));
        expect(calls.at(-1)).toEqual(expect.objectContaining({ method: "PUT", body: { vote: 10 } }));
        expect(calls.at(-1)!.url).toContain("/git/repositories/r1/pullRequests/41/reviewers/me-1");
    });

    it("completes a pull request with its last commit", async () => {

        const { service, calls } = connectors(ALL, [[/pullrequests\/41/, PULL]]);

        await service.call("ado_complete_pull_request", { id: 41, mergeStrategy: "squash" }, async () => true);

        expect(calls.at(-1)).toEqual(expect.objectContaining({
            method: "PATCH",
            body: { status: "completed", lastMergeSourceCommit: { commitId: "abc" }, completionOptions: { deleteSourceBranch: false, mergeStrategy: "squash" } }
        }));
    });

    it("walks wiki pages below a wiki", async () => {

        const { service } = connectors(ALL, [
            [/wiki\/wikis\/w1\/pages/, { path: "/", subPages: [{ path: "/Home", subPages: [{ path: "/Home/Getting Started" }] }] }],
            [/wiki\/wikis\?/, { value: [{ id: "w1", name: "Shop.wiki", type: "projectWiki" }] }]
        ]);

        expect((await service.search(["ado", "wiki"], "")).map(row => row.name)).toEqual(["Shop.wiki"]);
        expect(await service.search(["ado", "wiki", "Shop.wiki"], "getting")).toEqual([{ name: "/Home/Getting-Started", leaf: true }]);
        expect((await service.references(">ado>wiki>Shop.wiki>/Home/Getting-Started")).lines[0]).toContain("\"/Home/Getting Started\"");
    });

    it("gives the test plans and their failed results, and no write tools", async () => {

        const { service } = connectors(ALL, [
            [/testplan\/plans\?/, { value: [{ id: 7, name: "Sprint 12", state: "Active" }] }],
            [/test\/Runs\/99\/results\?outcomes=Failed/, { value: [{ id: 1, testCaseTitle: "Login works", outcome: "Failed", errorMessage: "timeout" }] }]
        ]);

        expect(await service.search(["ado", "testplans"], "sprint")).toEqual([{ name: "7", detail: "Sprint 12 - Active", leaf: true }]);
        expect((await service.call("ado_read_test_run", { run: 99 }, async () => true)).text).toContain("timeout");

        const names = service.tools().map(tool => tool.name);

        expect(names.filter(name => /wiki|test/.test(name)).every(name => /_(list|read|search)_/.test(name))).toBe(true);
    });
});

describe("GitHub sources beyond pull requests and repos", () => {

    const ONE: ConnectorsConfig = {
        github: { reach: ["octocat/hello"], sources: githubSources({ files: "read", issues: "write", actions: "read", releases: "write", discussions: "read", projects: "read" }) }
    };

    it("finds files on the default branch, names first", async () => {

        const { service } = connectors(ONE, [
            [/commits\/main$/, "c0ffee"],
            [/git\/trees\/c0ffee\?recursive=1/, { tree: [{ path: "docs/app.md", type: "blob" }, { path: "src/app.ts", type: "blob" }, { path: "app-notes", type: "tree" }, { path: "app-notes/x.md", type: "blob" }] }],
            [/repos\/octocat\/hello$/, { full_name: "octocat/hello", default_branch: "main", html_url: "https://github.com/octocat/hello" }]
        ]);

        // One repo in reach: no repo level. A path that only holds the words in a folder comes last.
        expect((await service.search(["github", "files"], "app")).map(row => row.name)).toEqual(["docs/app.md", "src/app.ts", "app-notes", "app-notes/x.md"]);
        expect((await service.references(">github>files>src/app.ts")).lines[0]).toContain("GitHub file src/app.ts in octocat/hello");
    });

    it("shows a workflow's runs, with new turned off when Actions is read only", async () => {

        const { service } = connectors(ONE, [
            [/actions\/workflows\/5\/runs/, { workflow_runs: [{ id: 900, run_number: 12, status: "completed", conclusion: "failure", head_branch: "main", html_url: "u" }] }],
            [/actions\/workflows\?/, { workflows: [{ id: 5, name: "CI", path: ".github/workflows/ci.yml", state: "active" }] }]
        ]);

        expect(await service.search(["github", "actions"], "")).toEqual([{ name: "ci.yml", detail: "CI" }]);

        const rows = await service.search(["github", "actions", "ci.yml"], "");

        expect(rows[0]).toEqual(expect.objectContaining({ name: "new", disabled: true }));
        expect(rows[1]).toEqual({ name: "900", detail: "#12 - failure - main", leaf: true });
        expect(service.tools().map(tool => tool.name)).not.toContain("gh_run_workflow");
    });

    it("starts a workflow on the default branch after asking", async () => {

        const config: ConnectorsConfig = { github: { reach: ["octocat/world"], sources: githubSources({ actions: "write" }) } };
        const { service, calls } = connectors(config, [
            [/dispatches/, {}],
            [/actions\/workflows\?/, { workflows: [{ id: 6, name: "Deploy", path: ".github/workflows/deploy.yml", state: "active" }] }],
            [/repos\/octocat\/world$/, { full_name: "octocat/world", default_branch: "trunk", html_url: "u" }]
        ]);

        const result = await service.call("gh_run_workflow", { workflow: "deploy.yml", inputs: { env: "test" } }, async () => true);

        expect(result.isError).toBeUndefined();
        expect(calls.at(-1)).toEqual(expect.objectContaining({ method: "POST", body: { ref: "trunk", inputs: { env: "test" } } }));
        expect(calls.at(-1)!.url).toContain("/actions/workflows/6/dispatches");

        // GitHub gives no run id: the session's list gets the workflow's page of runs.
        expect(result.made).toEqual({ made: { kind: "workflowRun", title: "deploy.yml on trunk", link: "https://github.com/octocat/world/actions/workflows/deploy.yml" } });
    });

    it("will not read a pull request as an issue", async () => {

        const { service } = connectors(ONE, [[/issues\/7$/, { number: 7, title: "x", state: "open", html_url: "u", repository_url: "https://api.github.com/repos/octocat/hello", pull_request: {} }]]);

        expect((await service.call("gh_read_issue", { number: 7 }, async () => true)).text).toContain("gh_read_pull_request");
    });

    it("makes a release as a draft unless told otherwise", async () => {

        const { service, calls } = connectors(ONE, [[/releases$/, { id: 1, tag_name: "v1.0.0", draft: true, html_url: "u" }]]);

        await service.call("gh_create_release", { tag: "v1.0.0", generateNotes: true }, async () => true);

        expect(calls.at(-1)!.body).toEqual({ tag_name: "v1.0.0", generate_release_notes: true, draft: true, prerelease: false });
    });

    it("keeps discussions to the repos in reach", async () => {

        const { service } = connectors(ONE, [[/graphql/, { data: { search: { nodes: [
            { number: 3, title: "How to start", url: "u", category: { name: "Q&A" }, repository: { nameWithOwner: "octocat/hello" } },
            { number: 4, title: "Elsewhere", url: "u", repository: { nameWithOwner: "someone/else" } },
            {}
        ] } } }]]);

        expect(await service.search(["github", "discussions"], "start")).toEqual([{ name: "3", detail: "How to start - Q&A", leaf: true }]);
    });

    it("says how to add the project permission when the sign-in lacks it", async () => {

        const { service, calls } = connectors(ONE, [[/graphql/, { errors: [{ type: "INSUFFICIENT_SCOPES", message: "Your token has not been granted the required scopes." }] }]]);

        const result = await service.call("gh_list_projects", {}, async () => true);

        expect(result.isError).toBe(true);
        expect(result.text).toContain("gh auth refresh -s read:project");
        // Asked gh for a token again once, in case the permission was just added.
        expect(calls.length).toBe(2);
    });
});

describe("mine", () => {

    it("lists my open pull requests across GitHub reach, each once with why it is there", async () => {

        const config: ConnectorsConfig = { github: { reach: ["octocat", "octocat/tools"], sources: githubSources({ pulls: "read", issues: "read" }) } };
        const { service, calls } = connectors(config, [
            [/search\/issues/, { items: [{
                number: 7, title: "Add a test", html_url: "https://github.com/octocat/hello/pull/7",
                repository_url: "https://api.github.com/repos/octocat/hello", updated_at: "2026-11-13T00:00:00Z"
            }] }],
            [/pulls\/7$/, { number: 7, title: "Add a test", state: "open", html_url: "https://github.com/octocat/hello/pull/7", head: { ref: "t", sha: "a" }, base: { ref: "main" } }],
            [/search\/repositories/, { items: [] }]
        ]);

        expect((await service.search(["github"], ""))[0]).toEqual(expect.objectContaining({ name: "mine" }));
        expect((await service.search(["github", "mine"], "")).map(row => row.name)).toEqual(["pulls", "issues"]);

        calls.length = 0;

        expect(await service.search(["github", "mine", "pulls"], "")).toEqual([
            { name: "octocat/hello#7", detail: "Add a test - mine, review asked, assigned", leaf: true }
        ]);
        expect(calls.map(call => decodeURIComponent(call.url))).toEqual([
            expect.stringContaining("is:pr is:open author:@me user:octocat repo:octocat/tools"),
            expect.stringContaining("is:pr is:open review-requested:@me"),
            expect.stringContaining("is:pr is:open assignee:@me")
        ]);

        expect((await service.references(">github>mine>pulls>octocat/hello#7")).lines[0]).toContain("GitHub pull request octocat/hello#7");
        expect((await service.references(">github>mine>actions>1")).note).toContain("has no \"mine\" list");
    });

    it("lists my ADO work items and build runs with one project in reach, named by number", async () => {

        const { service, calls } = connectors(ADO_ONE, [
            [/wit\/wiql/, { workItems: [{ id: 12345 }] }],
            [/wit\/workitems\?ids=/, { value: [WORK_ITEM] }],
            [/wit\/workitems\/12345/, WORK_ITEM],
            [/connectionData/, { authenticatedUser: { id: "me-1" } }],
            [/build\/builds\?requestedFor/, { value: [{ id: 9, buildNumber: "20261113.1", status: "completed", result: "succeeded", sourceBranch: "refs/heads/main", definition: { name: "Web-CI" } }] }],
            [/build\/builds\/9\?/, { id: 9, buildNumber: "20261113.1", status: "completed", result: "succeeded", sourceBranch: "refs/heads/main", definition: { name: "Web-CI" } }]
        ]);

        expect((await service.search(["ado", "mine"], "")).map(row => row.name)).toEqual(["workitems", "builds"]);

        expect(await service.search(["ado", "mine", "workitems"], "")).toEqual([{ name: "12345", detail: "Bug - Login fails - Active", leaf: true }]);
        expect(calls.find(call => call.url.includes("wiql"))?.body).toEqual({ query: expect.stringContaining("[System.AssignedTo] = @Me") });
        expect((await service.references(">ado>mine>workitems>12345")).lines[0]).toContain("ADO Bug 12345 in contoso/Web App");

        expect(await service.search(["ado", "mine", "builds"], "")).toEqual([{ name: "9", detail: "Web-CI - 20261113.1 - succeeded - main", leaf: true }]);
        expect(calls.some(call => call.url.includes("requestedFor=me-1"))).toBe(true);
        expect((await service.references(">ado>mine>builds>9")).lines[0]).toContain("ADO build run 9 (20261113.1) of \"Web-CI\" in contoso/Web App - succeeded");
    });

    it("names an ADO item with its project when more than one project is in reach", async () => {

        const config: ConnectorsConfig = {
            ado: { reach: [{ org: "contoso", project: "Web App" }, { org: "contoso", project: "Shop" }], sources: adoSources({ pulls: "read" }) }
        };
        const pull = {
            pullRequestId: 41, title: "Fix login", status: "active", sourceRefName: "refs/heads/fix", targetRefName: "refs/heads/main",
            repository: { id: "r1", name: "web" }, creationDate: "2026-11-12T00:00:00Z"
        };
        const { service } = connectors(config, [
            [/connectionData/, { authenticatedUser: { id: "me-1" } }],
            [/Web%20App\/_apis\/git\/pullrequests\?/, { value: [pull] }],
            [/Shop\/_apis\/git\/pullrequests\?/, { value: [] }],
            [/Web%20App\/_apis\/git\/pullrequests\/41\?/, pull]
        ]);

        expect((await service.search(["ado"], ""))[0]).toEqual(expect.objectContaining({ name: "mine" }));
        expect(await service.search(["ado", "mine", "pulls"], "")).toEqual([{ name: "contoso/Web-App#41", detail: "web - Fix login - mine, review", leaf: true }]);
        expect((await service.references(">ado>mine>pulls>contoso/Web-App#41")).lines[0]).toContain("ADO pull request 41 in contoso/Web App");
        expect((await service.references(">ado>mine>pulls>41")).note).toContain("write it as org/project#id");
    });
});

/** Every source at the most it may have: write, or read for a source that is read only. */
function highest<Source extends string>(connector: "ado" | "github", sources: readonly Source[]): Record<Source, ConnectorAccess> {

    return Object.fromEntries(sources.map(source => [source, accessAllowed(connector, source, "write") ? "write" : "read"])) as Record<Source, ConnectorAccess>;
}

/** Every source read only. */
function readOnly<Source extends string>(sources: readonly Source[]): Record<Source, ConnectorAccess> {

    return Object.fromEntries(sources.map(source => [source, "read"])) as Record<Source, ConnectorAccess>;
}

const ADO_ALL: ConnectorsConfig = { ado: { reach: [{ org: "contoso", project: "Web App" }], sources: highest("ado", ADO_SOURCES) } };

const GITHUB_ALL: ConnectorsConfig = { github: { reach: ["octocat/hello"], sources: highest("github", GITHUB_SOURCES) } };

/** Every tool that changes something in ADO or GitHub. A new one fails the first test below until it is added here and given its own test. */
const WRITE_TOOLS = [
    "ado_add_work_item_comment", "ado_update_work_item", "ado_create_work_item",
    "ado_start_build_run", "ado_cancel_build_run", "ado_start_release", "ado_retry_release_stage",
    "ado_comment_pull_request", "ado_create_pull_request", "ado_vote_pull_request", "ado_complete_pull_request",
    "gh_comment_pull_request", "gh_create_pull_request", "gh_approve_pull_request",
    "gh_run_workflow", "gh_rerun_workflow_run", "gh_cancel_workflow_run", "gh_create_release",
    "gh_comment_issue", "gh_create_issue", "gh_update_issue"
];

const JSON_BODY = "application/json";

describe("connector writes", () => {

    it("are exactly the tools listed here", () => {

        const writes = [...toolsOf("ado", ADO_ALL.ado!.sources), ...toolsOf("github", GITHUB_ALL.github!.sources)].filter(one => one.write).map(one => one.name);

        expect([...writes].sort()).toEqual([...WRITE_TOOLS].sort());
    });

    it("are never offered when every source is on Read", () => {

        expect([...toolsOf("ado", readOnly(ADO_SOURCES)), ...toolsOf("github", readOnly(GITHUB_SOURCES))].filter(one => one.write)).toEqual([]);
    });

    it("each asks the person first, and sends nothing on a no", async () => {

        for (const name of WRITE_TOOLS) {

            const ado = name.startsWith("ado_");
            const { service, calls } = connectors(ado ? ADO_ALL : GITHUB_ALL);
            const ask = vi.fn(async () => false);

            expect(await service.call(name, {}, ask), name).toEqual({ text: "The person said no. Nothing was changed.", isError: true });
            expect(ask, name).toHaveBeenCalledTimes(1);
            expect(ask, name).toHaveBeenCalledWith({ connector: ado ? "ado" : "github", title: ado ? "Azure DevOps" : "GitHub", tool: name, text: expect.stringMatching(/\S/) });
            expect(calls, name).toEqual([]);
        }
    });

    it("change nothing outside reach, even after a yes", async () => {

        const ado = connectors(ADO_ALL);
        const adoAsk = vi.fn(async () => true);
        const outsideProject = await ado.service.call("ado_create_work_item", { project: "fabrikam/Ops", type: "Bug", title: "x" }, adoAsk);

        expect(outsideProject).toEqual({ text: "fabrikam/Ops is not in reach. In reach: contoso/Web App.", isError: true });
        expect(ado.calls).toEqual([]);

        // The question names the project, so a project out of reach is refused before it.
        expect(adoAsk).not.toHaveBeenCalled();

        const github = connectors(GITHUB_ALL);
        const githubAsk = vi.fn(async () => true);
        const outsideRepo = await github.service.call("gh_create_issue", { repo: "someone/else", title: "x" }, githubAsk);

        expect(outsideRepo).toEqual({ text: "someone/else is not in reach. In reach: octocat/hello.", isError: true });
        expect(github.calls).toEqual([]);

        // The question names the repo, so a repo out of reach is refused before it.
        expect(githubAsk).not.toHaveBeenCalled();
    });

    it("name the project on every ADO question, also when the AI leaves it out", async () => {

        const twoProjects: ConnectorsConfig = { ado: { reach: [{ org: "contoso", project: "Web App" }, { org: "contoso", project: "Shop" }], sources: highest("ado", ADO_SOURCES) } };

        for (const name of WRITE_TOOLS.filter(one => one.startsWith("ado_"))) {

            const ask = vi.fn(async () => false);

            await connectors(ADO_ALL).service.call(name, {}, ask);
            expect(ask, name).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("contoso/Web App") }));

            const named = vi.fn(async () => false);

            await connectors(twoProjects).service.call(name, { project: "contoso/Shop" }, named);
            expect(named, name).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("contoso/Shop") }));

            const unnamed = vi.fn(async () => true);
            const { service, calls } = connectors(twoProjects);

            expect(await service.call(name, {}, unnamed), name).toEqual({ text: "Say which project: contoso/Web App, contoso/Shop.", isError: true });
            expect(unnamed, name).not.toHaveBeenCalled();
            expect(calls, name).toEqual([]);
        }
    });

    it("name the repo on every GitHub question, also when the AI leaves it out", async () => {

        const twoRepos: ConnectorsConfig = { github: { reach: ["octocat/hello", "octocat/tools"], sources: highest("github", GITHUB_SOURCES) } };

        for (const name of WRITE_TOOLS.filter(one => one.startsWith("gh_"))) {

            const ask = vi.fn(async () => false);

            await connectors(GITHUB_ALL).service.call(name, {}, ask);
            expect(ask, name).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("octocat/hello") }));

            const named = vi.fn(async () => false);

            await connectors(twoRepos).service.call(name, { repo: "octocat/tools" }, named);
            expect(named, name).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("octocat/tools") }));

            const unnamed = vi.fn(async () => true);
            const { service, calls } = connectors(twoRepos);

            expect(await service.call(name, {}, unnamed), name).toEqual({ text: "Say which repo, as owner/name. In reach: octocat/hello, octocat/tools.", isError: true });
            expect(unnamed, name).not.toHaveBeenCalled();
            expect(calls, name).toEqual([]);
        }
    });

    it("forget the kept lists afterwards, also after a write that failed", async () => {

        const { service, calls } = connectors(ADO_ALL, [
            [/repositories\/r1\/pullrequests/, { message: "An active pull request for the source and target branch already exists." }, 409],
            [/git\/repositories\?/, { value: [{ id: "r1", name: "web", defaultBranch: "refs/heads/main" }] }]
        ]);
        const listed = () => calls.filter(call => /git\/repositories\?/.test(call.url)).length;

        await service.search(["ado", "repos"], "");
        await service.search(["ado", "repos"], "");

        expect(listed()).toBe(1);

        const failed = await service.call("ado_create_pull_request", { repo: "web", title: "Fix", from: "fix" }, async () => true);

        expect(failed.isError).toBe(true);
        expect(failed.text).toContain("409");

        await service.search(["ado", "repos"], "");

        expect(listed()).toBe(2);
    });
});

describe("ADO writes", () => {

    const API = "https://dev.azure.com/contoso/Web%20App/_apis";
    const RELEASE_API = "https://vsrm.dev.azure.com/contoso/Web%20App/_apis";

    const PULL = {
        pullRequestId: 41, title: "Fix login", status: "active", sourceRefName: "refs/heads/fix", targetRefName: "refs/heads/main",
        repository: { id: "r1", name: "web" }, lastMergeSourceCommit: { commitId: "abc" }
    };

    it("changes a work item's fields with one JSON patch", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/wit\/workitems\/12345/, WORK_ITEM]]);
        const ask = vi.fn(async () => true);

        const result = await service.call("ado_update_work_item", { id: 12345, fields: { "System.State": "Resolved", "System.AssignedTo": "ana@contoso.com" } }, ask);

        expect(result.isError).toBeUndefined();
        expect(result.made).toEqual({ changed: expect.stringContaining("12345") });
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({
            text: "Change work item 12345 in contoso/Web App:\n\n{\n  \"System.State\": \"Resolved\",\n  \"System.AssignedTo\": \"ana@contoso.com\"\n}"
        }));
        expect(calls.at(-1)).toEqual({
            url: "https://dev.azure.com/contoso/_apis/wit/workitems/12345?api-version=7.1",
            method: "PATCH",
            body: [
                { op: "add", path: "/fields/System.State", value: "Resolved" },
                { op: "add", path: "/fields/System.AssignedTo", value: "ana@contoso.com" }
            ],
            contentType: "application/json-patch+json"
        });
    });

    it("will not change a work item of a project out of reach, or a field that is not a name", async () => {

        const elsewhere = { ...WORK_ITEM, fields: { ...WORK_ITEM.fields, "System.TeamProject": "Shop" } };
        const { service, calls } = connectors(ADO_ALL, [[/wit\/workitems\/12345/, elsewhere]]);

        const other = await service.call("ado_update_work_item", { id: 12345, fields: { "System.State": "Closed" } }, async () => true);

        expect(other).toEqual({ text: "Work item 12345 is not in contoso/Web App, or cannot be read.", isError: true });
        expect(calls.map(call => call.method)).toEqual(["GET"]);

        calls.length = 0;

        expect((await service.call("ado_update_work_item", { id: 12345, fields: { "System.State; drop": "x" } }, async () => true)).text).toBe("System.State; drop is not a field name.");
        expect((await service.call("ado_update_work_item", { id: 12345, fields: {} }, async () => true)).text).toBe("Give at least one field to change.");
        expect(calls).toEqual([]);
    });

    it("creates a work item with its title first, then the other fields", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/wit\/workitems\/\$/, { id: 77, fields: { "System.Title": "Slow login", "System.WorkItemType": "User Story", "System.State": "New" } }]]);

        const result = await service.call("ado_create_work_item", { type: "User Story", title: "Slow login", fields: { "System.Description": "Takes 9 s" } }, async () => true);

        expect(JSON.parse(result.text)).toEqual(expect.objectContaining({ created: true, link: "https://dev.azure.com/contoso/Web%20App/_workitems/edit/77" }));
        expect(calls).toEqual([{
            url: `${API}/wit/workitems/$User%20Story?api-version=7.1`,
            method: "POST",
            body: [
                { op: "add", path: "/fields/System.Title", value: "Slow login" },
                { op: "add", path: "/fields/System.Description", value: "Takes 9 s" }
            ],
            contentType: "application/json-patch+json"
        }]);
    });

    it("starts a build run on a branch with its parameters, and refuses parameters that are not an object", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/build\/builds\?/, { id: 9, buildNumber: "20261129.1", status: "notStarted", definition: { name: "Web-CI" } }]]);
        const ask = vi.fn(async () => true);

        const result = await service.call("ado_start_build_run", { pipelineId: 3, branch: "main", parameters: { env: "test" } }, ask);

        expect(JSON.parse(result.text)).toEqual(expect.objectContaining({ action: "started", id: 9, link: "https://dev.azure.com/contoso/Web%20App/_build/results?buildId=9" }));
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Start a run of build pipeline 3 in contoso/Web App on main\n\n{\n  \"env\": \"test\"\n}" }));
        expect(calls).toEqual([{
            url: `${API}/build/builds?api-version=7.1`,
            method: "POST",
            body: { definition: { id: 3 }, sourceBranch: "refs/heads/main", templateParameters: { env: "test" } },
            contentType: JSON_BODY
        }]);

        const wrong = await service.call("ado_start_build_run", { pipelineId: 3, parameters: ["env=test"] }, async () => true);

        expect(wrong).toEqual({ text: "parameters must be an object of name to value.", isError: true });
        expect(calls).toHaveLength(1);
    });

    it("cancels a build run", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/build\/builds\/9\?/, { id: 9, status: "cancelling" }]]);

        expect(JSON.parse((await service.call("ado_cancel_build_run", { id: 9 }, async () => true)).text)).toEqual(expect.objectContaining({ cancelling: true, id: 9 }));
        expect(calls).toEqual([{ url: `${API}/build/builds/9?api-version=7.1`, method: "PATCH", body: { status: "cancelling" }, contentType: JSON_BODY }]);
    });

    it("starts a release on the release address, not a draft", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/release\/releases\?/, { id: 5, name: "Release-5", status: "active" }]]);

        const result = await service.call("ado_start_release", { pipelineId: 2 }, async () => true);

        expect(JSON.parse(result.text)).toEqual({
            started: true, id: 5, name: "Release-5",
            link: "https://dev.azure.com/contoso/Web%20App/_releaseProgress?_a=release-pipeline-progress&releaseId=5"
        });
        expect(calls).toEqual([{
            url: `${RELEASE_API}/release/releases?api-version=7.1`,
            method: "POST",
            body: { definitionId: 2, description: "Started from Eesha Code", isDraft: false },
            contentType: JSON_BODY
        }]);
    });

    it("deploys one stage of a release again", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/environments\/7/, { id: 7, name: "Prod", status: "queued" }]]);
        const ask = vi.fn(async () => true);

        const result = await service.call("ado_retry_release_stage", { releaseId: 5, stageId: 7, comment: "Disk was full" }, ask);

        expect(JSON.parse(result.text)).toEqual({ deploying: true, stage: "Prod", status: "queued" });
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Deploy stage 7 of release 5 again in contoso/Web App" }));
        expect(calls).toEqual([{
            url: `${RELEASE_API}/release/releases/5/environments/7?api-version=7.1-preview.7`,
            method: "PATCH",
            body: { status: "inProgress", scheduledDeploymentTime: null, comment: "Disk was full" },
            contentType: JSON_BODY
        }]);
    });

    it("comments on a line of a pull request's file, or on the whole request", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/threads/, { id: 3 }], [/git\/pullrequests\/41/, PULL]]);
        const ask = vi.fn(async () => true);
        const threads = `${API}/git/repositories/r1/pullRequests/41/threads?api-version=7.1`;

        const onLine = await service.call("ado_comment_pull_request", { id: 41, text: "Use a const", file: "/src/app.ts", line: 12 }, ask);

        expect(JSON.parse(onLine.text)).toEqual({ added: true, thread: 3, link: "https://dev.azure.com/contoso/Web%20App/_git/web/pullrequest/41" });
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Comment on pull request 41 in contoso/Web App at /src/app.ts:12:\n\nUse a const" }));
        expect(calls.at(-1)).toEqual({
            url: threads,
            method: "POST",
            body: {
                comments: [{ parentCommentId: 0, content: "Use a const", commentType: 1 }],
                status: 1,
                threadContext: { filePath: "/src/app.ts", rightFileStart: { line: 12, offset: 1 }, rightFileEnd: { line: 12, offset: 1 } }
            },
            contentType: JSON_BODY
        });

        await service.call("ado_comment_pull_request", { id: 41, text: "Thanks" }, async () => true);

        expect(calls.at(-1)).toEqual({
            url: threads,
            method: "POST",
            body: { comments: [{ parentCommentId: 0, content: "Thanks", commentType: 1 }], status: 1 },
            contentType: JSON_BODY
        });
    });

    it("opens a pull request into the repo's default branch, and refuses a repo that is not there", async () => {

        const { service, calls } = connectors(ADO_ALL, [
            [/repositories\/r1\/pullrequests/, { pullRequestId: 42, title: "Fix login", status: "active", repository: { id: "r1", name: "web app" } }],
            [/git\/repositories\?/, { value: [{ id: "r1", name: "web app", defaultBranch: "refs/heads/main" }] }]
        ]);
        const ask = vi.fn(async () => true);

        const result = await service.call("ado_create_pull_request", { repo: "web-app", title: "Fix login", from: "fix/login", draft: true }, ask);

        expect(JSON.parse(result.text)).toEqual({ created: true, id: 42, link: "https://dev.azure.com/contoso/Web%20App/_git/web%20app/pullrequest/42" });
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Open a draft pull request in web-app of contoso/Web App: \"Fix login\" from fix/login" }));
        expect(calls.at(-1)).toEqual({
            url: `${API}/git/repositories/r1/pullrequests?api-version=7.1`,
            method: "POST",
            body: { sourceRefName: "refs/heads/fix/login", targetRefName: "refs/heads/main", title: "Fix login", description: "", isDraft: true },
            contentType: JSON_BODY
        });

        const before = calls.length;
        const missing = await service.call("ado_create_pull_request", { repo: "nope", title: "x", from: "x" }, async () => true);

        expect(missing).toEqual({ text: "nope is not a repo in contoso/Web App. List them with ado_list_repos.", isError: true });
        expect(calls.slice(before).filter(call => call.method !== "GET")).toEqual([]);
    });

    it("says on the question when completing a pull request deletes its branch", async () => {

        const { service, calls } = connectors(ADO_ALL, [[/pullrequests\/41/, PULL]]);
        const ask = vi.fn(async () => true);

        await service.call("ado_complete_pull_request", { id: 41, deleteSourceBranch: true }, ask);

        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Complete (merge) pull request 41 in contoso/Web App, deleting its branch" }));
        expect(calls.at(-1)!.body).toEqual({ status: "completed", lastMergeSourceCommit: { commitId: "abc" }, completionOptions: { deleteSourceBranch: true } });
    });
});

describe("GitHub writes", () => {

    const REPO = "https://api.github.com/repos/octocat/hello";

    const ISSUE = { number: 12, title: "Crash on start", state: "open", html_url: "https://github.com/octocat/hello/issues/12", repository_url: REPO, body: "" };

    /** What GitHub answers for a pull request asked for as an issue. */
    const PULL_AS_ISSUE = { number: 7, title: "Add a test", state: "open", html_url: "https://github.com/octocat/hello/pull/7", repository_url: REPO, pull_request: {} };

    it("comments on a pull request through its issue thread, and refuses an issue's number", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [
            [/issues\/7\/comments$/, { html_url: "https://github.com/octocat/hello/pull/7#issuecomment-1" }],
            [/pulls\/7$/, { number: 7, title: "Add a test", state: "open", html_url: "https://github.com/octocat/hello/pull/7", head: { ref: "test", sha: "abc" }, base: { ref: "main" } }]
        ]);
        const ask = vi.fn(async () => true);

        const result = await service.call("gh_comment_pull_request", { number: 7, body: "Looks good" }, ask);

        expect(JSON.parse(result.text)).toEqual({ added: true, link: "https://github.com/octocat/hello/pull/7#issuecomment-1" });
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Comment on pull request octocat/hello#7:\n\nLooks good" }));
        expect(calls.at(-1)).toEqual({ url: `${REPO}/issues/7/comments`, method: "POST", body: { body: "Looks good" }, contentType: JSON_BODY });

        calls.length = 0;

        // Issue 12 has no pull request: GitHub answers 404 on /pulls/12.
        expect(await service.call("gh_comment_pull_request", { number: 12, body: "x" }, async () => true)).toEqual({ text: "octocat/hello#12 is not a pull request.", isError: true });
        expect(calls.map(call => call.method)).toEqual(["GET"]);
    });

    it("opens a pull request into the default branch when no base is given", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [
            [/pulls$/, { number: 8, html_url: "https://github.com/octocat/hello/pull/8" }],
            [/repos\/octocat\/hello$/, { full_name: "octocat/hello", default_branch: "trunk", html_url: "https://github.com/octocat/hello" }]
        ]);

        const result = await service.call("gh_create_pull_request", { title: "Add tests", head: "tests", body: "Adds tests" }, async () => true);

        expect(JSON.parse(result.text)).toEqual({ created: true, number: 8, link: "https://github.com/octocat/hello/pull/8" });
        expect(calls.at(-1)).toEqual({
            url: `${REPO}/pulls`,
            method: "POST",
            body: { title: "Add tests", head: "tests", base: "trunk", body: "Adds tests", draft: false },
            contentType: JSON_BODY
        });
    });

    it("approves a pull request with a comment", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [[/pulls\/7\/reviews$/, { state: "APPROVED", html_url: "https://github.com/octocat/hello/pull/7#pullrequestreview-1" }]]);

        const result = await service.call("gh_approve_pull_request", { number: 7, body: "Ship it" }, async () => true);

        expect(JSON.parse(result.text)).toEqual({ approved: true, link: "https://github.com/octocat/hello/pull/7#pullrequestreview-1" });
        expect(calls).toEqual([{ url: `${REPO}/pulls/7/reviews`, method: "POST", body: { event: "APPROVE", body: "Ship it" }, contentType: JSON_BODY }]);
    });

    it("runs only the failed jobs again unless told all, and cancels a run", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [[/actions\/runs\/900\//, {}]]);
        const ask = vi.fn(async () => true);

        await service.call("gh_rerun_workflow_run", { run: 900 }, ask);
        await service.call("gh_rerun_workflow_run", { run: 900, all: true }, ask);
        await service.call("gh_cancel_workflow_run", { run: 900 }, ask);

        expect(ask.mock.calls.map(call => (call as unknown[])[0])).toEqual([
            expect.objectContaining({ text: "Run the failed jobs of run 900 again in octocat/hello" }),
            expect.objectContaining({ text: "Run all jobs of run 900 again in octocat/hello" }),
            expect.objectContaining({ text: "Cancel run 900 in octocat/hello" })
        ]);
        expect(calls.map(call => `${call.method} ${call.url}`)).toEqual([
            `POST ${REPO}/actions/runs/900/rerun-failed-jobs`,
            `POST ${REPO}/actions/runs/900/rerun`,
            `POST ${REPO}/actions/runs/900/cancel`
        ]);
    });

    it("says on the question when a release is published, not kept as a draft", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [[/releases$/, { id: 2, tag_name: "v2.0.0", draft: false, html_url: "u" }]]);
        const ask = vi.fn(async () => true);

        await service.call("gh_create_release", { tag: "v2.0.0", name: "Two", draft: false, target: "main" }, ask);

        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Make and publish release v2.0.0 in octocat/hello \"Two\" from main" }));
        expect(calls.at(-1)!.body).toEqual({ tag_name: "v2.0.0", name: "Two", target_commitish: "main", generate_release_notes: false, draft: false, prerelease: false });
    });

    it("comments on an issue, and refuses a pull request's number", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [
            [/issues\/12\/comments$/, { html_url: "https://github.com/octocat/hello/issues/12#issuecomment-2" }],
            [/issues\/12$/, ISSUE],
            [/issues\/7$/, PULL_AS_ISSUE]
        ]);

        const result = await service.call("gh_comment_issue", { number: 12, body: "Seen on Windows too" }, async () => true);

        expect(JSON.parse(result.text)).toEqual({ added: true, link: "https://github.com/octocat/hello/issues/12#issuecomment-2" });
        expect(calls.at(-1)).toEqual({ url: `${REPO}/issues/12/comments`, method: "POST", body: { body: "Seen on Windows too" }, contentType: JSON_BODY });

        calls.length = 0;

        expect(await service.call("gh_comment_issue", { number: 7, body: "x" }, async () => true)).toEqual({ text: "octocat/hello#7 is not an issue.", isError: true });
        expect(calls.map(call => call.method)).toEqual(["GET"]);
    });

    it("opens an issue with its labels and assignees", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [[/issues$/, { number: 13, html_url: "https://github.com/octocat/hello/issues/13" }]]);

        const result = await service.call("gh_create_issue", { title: "Crash", body: "On start", labels: ["bug"], assignees: ["octocat"] }, async () => true);

        expect(JSON.parse(result.text)).toEqual({ created: true, number: 13, link: "https://github.com/octocat/hello/issues/13" });
        expect(calls).toEqual([{
            url: `${REPO}/issues`,
            method: "POST",
            body: { title: "Crash", body: "On start", labels: ["bug"], assignees: ["octocat"] },
            contentType: JSON_BODY
        }]);
    });

    it("closes an issue and clears its labels, and refuses a change of nothing or a pull request", async () => {

        const { service, calls } = connectors(GITHUB_ALL, [[/issues\/12$/, ISSUE], [/issues\/7$/, PULL_AS_ISSUE]]);
        const ask = vi.fn(async () => true);

        const result = await service.call("gh_update_issue", { number: 12, state: "closed", reason: "completed", labels: [] }, ask);

        expect(result.isError).toBeUndefined();
        expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "Change issue octocat/hello#12: state to closed (completed); labels to none" }));
        expect(calls.at(-1)).toEqual({ url: `${REPO}/issues/12`, method: "PATCH", body: { state: "closed", state_reason: "completed", labels: [] }, contentType: JSON_BODY });

        calls.length = 0;

        expect(await service.call("gh_update_issue", { number: 12 }, async () => true)).toEqual({ text: "Give at least one thing to change.", isError: true });
        expect(await service.call("gh_update_issue", { number: 7, state: "closed" }, async () => true)).toEqual({ text: "octocat/hello#7 is not an issue.", isError: true });
        expect(calls.filter(call => call.method !== "GET")).toEqual([]);
    });
});
