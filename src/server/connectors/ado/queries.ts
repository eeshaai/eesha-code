import { pathKey, pathName } from "../base/names";
import type { AdoProject } from "./choices";
import { adoTool as tool, API_VERSION, enc, matches, PROJECT, projectApi, projectFor, projectLabel, releaseApi, type AdoContext, type AdoSourceModule } from "./base";
import { count, schema, text, ToolError } from "../base/toolInput";
import { itemRow, itemsByIds } from "./workItems";

/*
 * Saved queries, build runs and releases.
 */

// -------------------------------------------------------------------
// Saved queries - the team's and the person's own work item queries
// -------------------------------------------------------------------

export interface SavedQuery {

    id: string;

    name: string;

    path: string;

    isFolder?: boolean;

    children?: SavedQuery[];
}

/** Every saved query two folders deep, as id and path ("Shared Queries/Active bugs"). */
export function savedQueries(context: AdoContext, project: AdoProject): Promise<{ id: string; path: string }[]> {

    return context.api.kept("queries", projectLabel(project), async () => {

        const answer = await context.api<{ value: SavedQuery[] }>(`${projectApi(project)}/wit/queries?$depth=2&$expand=minimal&${API_VERSION}`);
        const found: { id: string; path: string }[] = [];

        const walk = (list: SavedQuery[] | undefined) => {

            for (const one of list ?? []) {

                if (one.isFolder)
                    walk(one.children);
                else
                    found.push({ id: one.id, path: one.path });
            }
        };

        walk(answer.value);

        return found;
    });
}

export async function savedQueryAt(context: AdoContext, project: AdoProject, given: string): Promise<{ id: string; path: string } | undefined> {

    const list = await savedQueries(context, project);

    return list.find(one => one.id.toLowerCase() === given.toLowerCase())
        ?? list.find(one => pathKey(pathName(one.path)) === pathKey(pathName(given)));
}

export const QUERIES: AdoSourceModule = {

    source: "queries",

    levels: async (context, project, below, query) => below.length
        ? []
        : (await savedQueries(context, project))
            .filter(one => matches(one.path, query))
            .slice(0, 50)
            .map(one => ({ name: pathName(one.path), leaf: true })),

    reference: async (context, project, below) => {

        if (!below[0])
            return {};

        const found = await savedQueryAt(context, project, below[0]);

        return found
            ? { line: `ADO saved query "${found.path}" (id ${found.id}) in ${projectLabel(project)} - run it with ado_run_query.` }
            : { problem: `${below[0]} is not a saved query in ${projectLabel(project)}` };
    },

    tools: [

        tool("queries", false, {
            name: "ado_list_queries",
            description: "List the saved work item queries of an Azure DevOps project - shared ones and the person's own - with their ids.",
            inputSchema: schema({ project: PROJECT, name: { type: "string", description: "Words the path contains." } }),
            run: async (args, context) => {

                const project = projectFor(context.config, args.project);
                const name = text(args, "name") ?? "";

                return { project: projectLabel(project), queries: (await savedQueries(context, project)).filter(one => matches(one.path, name)) };
            }
        }),

        tool("queries", false, {
            name: "ado_run_query",
            description: "Run a saved Azure DevOps work item query and list the work items it finds.",
            inputSchema: schema({
                project: PROJECT,
                query: { type: "string", description: "The query's id, or its path like Shared Queries/Active bugs." },
                top: { type: "integer", description: "How many, 1 to 200. Default 50." }
            }, ["query"]),
            run: async (args, context) => {

                const project = projectFor(context.config, args.project);
                const found = await savedQueryAt(context, project, text(args, "query", true));

                if (!found)
                    throw new ToolError(`${String(args.query)} is not a saved query in ${projectLabel(project)}. List them with ado_list_queries.`);

                const answer = await context.api<{ workItems?: { id: number }[]; workItemRelations?: { target?: { id: number } }[] }>(
                    `${projectApi(project)}/wit/wiql/${enc(found.id)}?${API_VERSION}`);

                const ids = [...new Set([
                    ...(answer.workItems ?? []).map(one => one.id),
                    ...(answer.workItemRelations ?? []).map(one => one.target?.id).filter((id): id is number => typeof id === "number")
                ])];

                const top = count(args, "top", 50, 200);

                return { query: found.path, total: ids.length, items: (await itemsByIds(context, project, ids.slice(0, top))).map(itemRow) };
            }
        })
    ]
};

// -------------------------------------------------------------------
// Builds and releases
// -------------------------------------------------------------------

export interface BuildRun {

    id: number;

    buildNumber: string;

    status: string;

    result?: string;

    sourceBranch?: string;

    sourceVersion?: string;

    queueTime?: string;

    startTime?: string;

    finishTime?: string;

    definition?: { id: number; name: string };

    requestedFor?: { displayName?: string };

    reason?: string;
}

export function buildRow(run: BuildRun) {

    return {
        id: run.id,
        number: run.buildNumber,
        pipeline: run.definition?.name,
        status: run.status,
        result: run.result,
        branch: run.sourceBranch,
        commit: run.sourceVersion,
        reason: run.reason,
        by: run.requestedFor?.displayName,
        queued: run.queueTime,
        started: run.startTime,
        finished: run.finishTime
    };
}

export async function buildRuns(context: AdoContext, project: AdoProject, pipelineId: number | undefined, top: number, extra = ""): Promise<BuildRun[]> {

    const answer = await context.api<{ value: BuildRun[] }>(
        `${projectApi(project)}/build/builds?${pipelineId !== undefined ? `definitions=${pipelineId}&` : ""}$top=${top}&queryOrder=queueTimeDescending${extra}&${API_VERSION}`);

    return answer.value;
}

export interface Release {

    id: number;

    name: string;

    status: string;

    createdOn?: string;

    description?: string;

    createdBy?: { displayName?: string };

    releaseDefinition?: { id: number; name: string };

    environments?: ReleaseStage[];
}

export interface ReleaseStage {

    id: number;

    name: string;

    status: string;

    deploySteps?: {
        attempt?: number;
        status?: string;
        releaseDeployPhases?: {
            name?: string;
            status?: string;
            deploymentJobs?: { tasks?: { name?: string; status?: string; issues?: { message?: string }[]; logUrl?: string }[] }[];
        }[];
    }[];
}

export function stagesLine(release: Release): string {

    return (release.environments ?? []).map(stage => `${stage.name}: ${stage.status}`).join(", ") || release.status;
}

export async function releases(context: AdoContext, project: AdoProject, pipelineId: number | undefined, top: number): Promise<Release[]> {

    const answer = await context.api<{ value: Release[] }>(
        `${releaseApi(project)}/release/releases?${pipelineId !== undefined ? `definitionId=${pipelineId}&` : ""}$top=${top}&$expand=environments&${API_VERSION}`);

    return answer.value;
}
