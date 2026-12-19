import type { OfferedGroup } from "../../protocol";
import type { Connector } from "../base/connector";
import type { Api } from "../base/webApi";
import { API_VERSION, projectLabel, type AdoContext, type WorkItemSubject } from "./base";
import { ADO_SOURCES, type AdoProject } from "./choices";
import { adoLevels, adoReference } from "./paths";
import { ALL_ADO_TOOLS } from "./tools";

/*
 * Azure DevOps, as a connector. Sign-in and tokens come from the `az`
 * command line only: no token is ever asked for. Everything else goes to
 * the Azure DevOps web API with that token.
 */

/** The resource id of Azure DevOps, which `az` hands out tokens for. */
const ADO_RESOURCE = "499b84ac-1321-427f-aa17-267ca6975798";

/** An organization's and a project's name: no slashes, spaces only inside a project's. */
const ORG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

const PROJECT = /^[^/\\:*?"<>|#%&+]{1,64}$/;

const MINUTE = 60_000;

/** {org, project} as settings.json has it, or "org/project" as the page sends it. */
function checkProject(value: unknown): AdoProject | undefined {

    const at = typeof value === "string" ? value.indexOf("/") : -1;

    const { org, project } = (typeof value === "string"
        ? { org: value.slice(0, Math.max(at, 0)).trim(), project: value.slice(at + 1) }
        : value ?? {}) as { org?: unknown; project?: unknown };

    return typeof org === "string" && ORG.test(org) && typeof project === "string" && PROJECT.test(project.trim())
        ? { org, project: project.trim() }
        : undefined;
}

function decode(part: string): string {

    try {

        return decodeURIComponent(part);

    } catch {

        return part;
    }
}

/**
 * The forms git prints for a repo on Azure DevOps:
 *
 *   https://dev.azure.com/{org}/{project}/_git/{repo}   (also user@dev.azure.com)
 *   https://{org}.visualstudio.com/[DefaultCollection/]{project}/_git/{repo}
 *   git@ssh.dev.azure.com:v3/{org}/{project}/{repo}
 *   {org}@vs-ssh.visualstudio.com:v3/{org}/{project}/{repo}
 */
const REMOTES = [
    /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+)/i,
    /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+)/i,
    /^(?:ssh:\/\/)?[^@]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)[:/]v3\/([^/]+)\/([^/]+)\/([^/?#]+)/i
];

/** The project and repo a git remote's address points to. */
export function adoRepoOf(url: string): AdoProject & { repo: string } | undefined {

    for (const form of REMOTES) {

        const match = form.exec(url.trim());

        if (match)
            return { org: decode(match[1]), project: decode(match[2]), repo: decode(match[3]) };
    }

    return undefined;
}

/**
 * Each organization the az sign-in belongs to, with its projects as
 * "org/project". One that does not answer is left out.
 */
async function offered(api: Api): Promise<OfferedGroup[]> {

    const me = await api<{ publicAlias: string }>(`https://app.vssps.visualstudio.com/_apis/profile/profiles/me?${API_VERSION}`);
    const orgs = await api<{ value: { accountName: string }[] }>(
        `https://app.vssps.visualstudio.com/_apis/accounts?memberId=${encodeURIComponent(me.publicAlias)}&${API_VERSION}`);

    const groups = await Promise.all(orgs.value.map(async org => {

        try {

            const projects = await api<{ value: { name: string }[] }>(
                `https://dev.azure.com/${encodeURIComponent(org.accountName)}/_apis/projects?$top=1000&${API_VERSION}`);

            return { name: org.accountName, items: projects.value.map(project => `${org.accountName}/${project.name}`).sort((a, b) => a.localeCompare(b)) };

        } catch {

            return { name: org.accountName, items: [] };
        }
    }));

    return groups.filter(group => group.items.length).sort((a, b) => a.name.localeCompare(b.name));
}

export const ado: Connector<AdoContext, AdoProject, WorkItemSubject> = {

    id: "ado",
    title: "Azure DevOps",
    short: "ADO",
    about: "Work items, repos, pull requests and pipelines.",

    signIn: {
        cli: "az",
        install: "Install the Azure CLI: https://learn.microsoft.com/cli/azure/install-azure-cli - then sign in here.",
        login: ["login", "--allow-no-subscriptions", "--only-show-errors", "-o", "none"],
        env: { AZURE_CORE_NO_COLOR: "true", AZURE_CORE_ONLY_SHOW_ERRORS: "true" },
        loginEnv: { AZURE_CORE_NO_COLOR: "true" },
        account: async run => (await run(["account", "show", "--query", "user.name", "-o", "tsv"])).trim() || undefined,
        token: async run => {

            const answer = JSON.parse(await run(["account", "get-access-token", "--resource", ADO_RESOURCE, "-o", "json"])) as { accessToken?: string; expires_on?: number; expiresOn?: string };

            if (!answer.accessToken)
                throw new Error("az gave no token. Sign in to ADO again.");

            const expires = typeof answer.expires_on === "number"
                ? answer.expires_on * 1000
                : Date.parse(answer.expiresOn ?? "") || Date.now() + 30 * MINUTE;

            // Five minutes early, so a long call does not run out halfway.
            return { value: answer.accessToken, until: expires - 5 * MINUTE };
        },
        // The token carries the person's directory and object ids, which
        // stay the same when az hands out a new one.
        owner: token => {

            try {

                const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { oid?: string; tid?: string };

                return claims.oid ? `${claims.tid ?? ""}:${claims.oid}` : undefined;

            } catch {

                return undefined;
            }
        }
    },

    web: {
        // Also what an organization linked only to personal Microsoft
        // accounts answers: az's tokens never reach one of those.
        refused: "Azure DevOps did not take the az sign-in for this organization. Either az is signed in as someone who is not a member (run `az login` as the right account), or the organization is not linked to a Microsoft Entra directory - az cannot reach those."
    },

    keeps: {
        /** The organizations and projects the Connect window offers. */
        offered: 60 * MINUTE,
        /** The signed-in person's id in an organization. */
        me: 24 * 60 * MINUTE,
        repos: 30 * MINUTE,
        /** Build or release pipelines. */
        pipelines: 30 * MINUTE,
        queries: 30 * MINUTE,
        wikis: 60 * MINUTE,
        wikipages: 10 * MINUTE,
        testplans: 30 * MINUTE
    },

    reach: {
        items: "projects",
        example: "org/project",
        texts: {
            help: "The projects the agent may look at. The list starts with what your folders' git remotes point to, then each Azure DevOps organization you belong to, with its projects. Ticking an organization ticks all the projects it has now; a project made later is not included.",
            empty: "No project found in your folders' remotes or your Azure DevOps organizations - add it below.",
            none: "Tick at least one project, or add one as org/project.",
            shape: "^[^/\\s]+/[^/]+$",
            wrong: "Write an ADO project as org/project, like contoso/Web."
        },
        check: checkProject,
        problem: "Each ADO entry is an organization and a project, like contoso and Web.",
        label: projectLabel,
        fromRemote: url => {

            const found = adoRepoOf(url);

            return found && { org: found.org, project: found.project };
        },
        offered
    },

    sources: ADO_SOURCES,

    tools: ALL_ADO_TOOLS,

    paths: { rows: adoLevels, item: adoReference },

    link: {
        what: "an Azure DevOps work item",
        kind: "workitem",
        pick: [{ path: ["ado", "mine", "workitems"], label: "My Azure DevOps work items" }, { path: ["ado"], label: "All of Azure DevOps" }],
        make: ({ config }, { number, title, project }) => ({
            id: String(number),
            title,
            path: ["ado", ...(config.reach.length === 1 ? [] : [project]), "workitems", String(number)]
        }),
        branches: async (_context, link, read) => {

            // ["ado", project?, "workitems", id]
            const project = link.path.length > 3 ? link.path[1] : undefined;
            const answer = await read("ado_read_work_item", { ...(project ? { project } : {}), id: Number(link.id) });

            if (answer.isError)
                throw new Error(answer.text);

            const item = JSON.parse(answer.text) as { links?: { kind?: string; url?: string }[] };

            // vstfs:///Git/Ref/<project id>%2F<repo id>%2FGB<branch>
            return (item.links ?? [])
                .filter(one => one.kind === "Branch" && typeof one.url === "string" && one.url.includes("/Git/Ref/"))
                .map(one => decodeURIComponent(one.url!.slice(one.url!.indexOf("/Git/Ref/") + "/Git/Ref/".length)))
                .map(ref => ref.slice(ref.indexOf("/GB") + 3))
                .filter((name, at, all) => name && all.indexOf(name) === at);
        },
        // On Azure DevOps the pull request has the work item as a link of its own.
        pullRequestText: (link, same) => same ? "" : `AB#${link.id}`
    },

    pullRequest: ({ remoteUrl, title, branch, base, body, link }) => {

        const remote = adoRepoOf(remoteUrl);

        return remote && {
            tool: "ado_create_pull_request",
            args: {
                project: projectLabel(remote),
                repo: remote.repo,
                title,
                from: branch,
                into: base,
                description: body,
                ...(link ? { workItem: Number(link.id) } : {})
            }
        };
    },

    insteadOf: { tools: "ado_", command: "az" }
};
