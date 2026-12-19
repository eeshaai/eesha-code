import type { OfferedGroup } from "../../protocol";
import type { Connector } from "../base/connector";
import type { Api } from "../base/webApi";
import { API, graphql, singleRepo, type GithubContext, type IssueSubject } from "./base";
import { GITHUB_SOURCES } from "./choices";
import { ALL_GITHUB_TOOLS, githubLevels, githubReference } from "./pulls";

/*
 * GitHub, as a connector. Sign-in and tokens come from the `gh` command
 * line. Everything else goes to GitHub's web API with that token.
 */

/** owner, or owner/repo. */
const REACH = /^[A-Za-z0-9-]{1,39}(\/[A-Za-z0-9._-]{1,100})?$/;

/** https://github.com/{owner}/{repo}[.git], git@github.com:{owner}/{repo}.git, ssh://git@github.com/{owner}/{repo} */
const REMOTE = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?\/?$/i;

/** The repo a git remote's address points to, as owner/repo. */
export function githubRepoOf(url: string): string | undefined {

    const match = REMOTE.exec(url.trim());

    return match ? `${match[1]}/${match[2]}` : undefined;
}

/**
 * The signed-in user and each organization they belong to, with its
 * repos: the most recently pushed first, up to 300.
 */
async function offered(api: Api): Promise<OfferedGroup[]> {

    const [user, orgs] = await Promise.all([
        api<{ login: string }>(`${API}/user`),
        api<{ login: string }[]>(`${API}/user/orgs?per_page=100`).catch(() => [])
    ]);

    const repos = async (first: string): Promise<string[]> => {

        const names: string[] = [];

        for (let page = 1; page <= 3; page++) {

            const list = await api<{ full_name: string }[]>(`${first}&per_page=100&page=${page}`).catch(() => []);

            names.push(...list.map(repo => repo.full_name));

            if (list.length < 100)
                break;
        }

        return names;
    };

    return Promise.all([
        repos(`${API}/user/repos?affiliation=owner&sort=pushed`).then(items => ({ name: user.login, items })),
        ...orgs.map(org => repos(`${API}/orgs/${encodeURIComponent(org.login)}/repos?sort=pushed`).then(items => ({ name: org.login, items })))
    ]);
}

const MINUTE = 60_000;

export const github: Connector<GithubContext, string, IssueSubject> = {

    id: "github",
    title: "GitHub",
    about: "Repos, pull requests, issues and workflow runs.",

    signIn: {
        cli: "gh",
        install: "Install the GitHub CLI: https://cli.github.com - then sign in here.",
        login: ["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"],
        env: { GH_PROMPT_DISABLED: "1" },
        account: async run => {

            const status = await run(["auth", "status", "--hostname", "github.com"]);

            return /account\s+(\S+)/i.exec(status)?.[1] ?? (status.trim() ? "GitHub" : undefined);
        },
        token: async run => {

            const value = (await run(["auth", "token", "--hostname", "github.com"])).trim();

            if (!value)
                throw new Error("gh gave no token. Sign in to GitHub again.");

            // gh's tokens do not run out on a clock; asked again after an hour anyway.
            return { value, until: Date.now() + 60 * MINUTE };
        }
    },

    web: {
        accept: "application/vnd.github+json",
        headers: { "X-GitHub-Api-Version": "2022-11-28" },
        refused: "GitHub did not take the sign-in. Run `gh auth login` again, or Connect on the Connectors page.",
        // GraphQL answers a missing permission with 200. After `gh auth
        // refresh -s ...` the kept token is the old one.
        oldToken: (url, body) => url.endsWith("/graphql") && body.includes("\"INSUFFICIENT_SCOPES\"")
    },

    keeps: {
        /** The owners and repos the Connect window offers. */
        offered: 60 * MINUTE,
        /** One repo's details, like its default branch. */
        repo: 30 * MINUTE,
        workflows: 30 * MINUTE,
        /** Which commit a branch is on now. */
        head: MINUTE,
        /** All file paths at one commit. A commit never changes, so no time. */
        tree: Infinity
    },

    reach: {
        items: "repos",
        example: "owner or owner/repo",
        texts: {
            help: "The owners and repos the agent may look at. The list starts with what your folders' git remotes point to, then your GitHub account and its organizations, each with its repos. Tick an owner for all its repos, also ones made later, or open it and tick only some repos.",
            empty: "Nothing found in your folders' remotes - add it below.",
            none: "Tick at least one owner or repo, or add one.",
            shape: "^[^/\\s]+(/[^/\\s]+)?$",
            wrong: "Write a GitHub owner, like octocat, or a repo, like octocat/hello."
        },
        groupIsOne: true,
        check: value => typeof value === "string" && REACH.test(value.trim()) ? value.trim() : undefined,
        problem: "Each GitHub entry is an owner, like octocat, or a repo, like octocat/hello.",
        label: item => item,
        fromRemote: githubRepoOf,
        offered
    },

    sources: GITHUB_SOURCES,

    tools: ALL_GITHUB_TOOLS,

    paths: { rows: githubLevels, item: githubReference },

    link: {
        what: "a GitHub issue",
        kind: "issue",
        pick: [{ path: ["github", "mine", "issues"], label: "My GitHub issues" }, { path: ["github"], label: "All of GitHub" }],
        make: ({ config }, { number, title, repo }) => ({
            id: `${repo}#${number}`,
            title,
            path: ["github", ...(singleRepo(config) ? [] : [repo]), "issues", String(number)]
        }),
        branches: async (context, link) => {

            const [owner, rest] = link.id.split("/");
            const [name, number] = (rest ?? "").split("#");

            if (!owner || !name || !number)
                throw new Error(`${link.id} is not a GitHub issue.`);

            const answer = await graphql<{ repository?: { issue?: { linkedBranches?: { nodes?: { ref?: { name?: string } }[] } } } }>(context,
                "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) { linkedBranches(first: 20) { nodes { ref { name } } } } } }",
                { owner, name, number: Number(number) });

            return (answer.repository?.issue?.linkedBranches?.nodes ?? [])
                .map(one => one.ref?.name ?? "")
                .filter(Boolean);
        },
        pullRequestText: link => `Closes ${link.id}`
    },

    pullRequest: ({ remoteUrl, title, branch, base, body }) => {

        const repo = githubRepoOf(remoteUrl);

        return repo ? { tool: "gh_create_pull_request", args: { repo, title, head: branch, base, body } } : undefined;
    },

    insteadOf: { tools: "gh_", command: "gh" }
};
