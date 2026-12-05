import { pathKey, pathName, sameText, type AdoProject, type AdoSource } from "./config";
import { API_VERSION, orgApi, projectApi, projectFor, projectLabel, releaseApi, web, type AdoContext, type AdoSourceModule } from "./adoBase";
import { ADO_CODE_MODULES } from "./adoCode";
import { ADO_DOCS_MODULES } from "./adoDocs";
import { ApiError } from "./http";
import { ToolError } from "./tools";
import { QUERIES } from "./ado/queries";

export { adoLevels, adoReference } from "./ado/paths";
export { ADO_TOOLS, adoToolsFor } from "./ado/tools";



export type { AdoContext };
export { projectFor, projectLabel };

/*
 * Azure DevOps: work items, build pipelines and release pipelines.
 *
 * Three things for each: the `>ado>...` levels the compose box lists, the
 * one reference line a picked path adds to the message, and the tools the
 * AI calls.
 *
 * Only projects in `reach` are ever asked about, and a tool's source must
 * be on Read or Write - Write for a tool that changes something.
 */

export const COMMENTS_VERSION = "api-version=7.1-preview.4";

export const SOURCE_LABEL: Record<AdoSource, string> = {
    workitems: "Work items",
    queries: "Saved queries",
    repos: "Repos",
    pulls: "Pull requests",
    builds: "Build pipelines",
    releases: "Release pipelines",
    wiki: "Wiki",
    testplans: "Test plans"
};

/** The sources in other files, and saved queries below. */
export function moduleOf(source: string): AdoSourceModule | undefined {

    return [QUERIES, ...ADO_CODE_MODULES, ...ADO_DOCS_MODULES].find(one => one.source === source);
}

// -------------------------------------------------------------------
// Pipelines, kept half an hour: they change rarely, and the picker
// asks on every pause in typing.
// -------------------------------------------------------------------

interface Pipeline {

    id: number;

    name: string;

    folder?: string;
}

export function pipelines(context: AdoContext, project: AdoProject, kind: "builds" | "releases"): Promise<Pipeline[]> {

    return context.api.kept("pipelines", `${kind}:${projectLabel(project)}`, async () => {

        const url = kind === "builds"
            ? `${projectApi(project)}/build/definitions?$top=1000&queryOrder=definitionNameAscending&${API_VERSION}`
            : `${releaseApi(project)}/release/definitions?$top=1000&${API_VERSION}`;

        const answer = await context.api<{ value: { id: number; name: string; path?: string }[] }>(url);

        return answer.value.map(one => ({ id: one.id, name: one.name, folder: one.path && one.path !== "\\" ? one.path : undefined }));
    });
}

/** A pipeline named by a path level: its own name, or its id. */
export async function pipelineAt(context: AdoContext, project: AdoProject, kind: "builds" | "releases", level: string): Promise<Pipeline | undefined> {

    const list = await pipelines(context, project, kind);

    return list.find(one => pathKey(pathName(one.name)) === pathKey(level)) ?? list.find(one => String(one.id) === level);
}

// -------------------------------------------------------------------
// Work items
// -------------------------------------------------------------------

const ROW_FIELDS = ["System.Id", "System.Title", "System.State", "System.WorkItemType", "System.TeamProject", "System.AssignedTo", "System.ChangedDate"];

export interface WorkItem {

    id: number;

    fields: Record<string, unknown>;

    relations?: { rel: string; url: string; attributes?: { name?: string; comment?: string } }[];
}

export function person(value: unknown): string | undefined {

    return value && typeof value === "object" ? (value as { displayName?: string }).displayName : typeof value === "string" ? value : undefined;
}

/** Work item rows: id, type, title, state, assigned to. */
export function itemRow(item: WorkItem) {

    const f = item.fields;

    return {
        id: item.id,
        type: f["System.WorkItemType"],
        title: f["System.Title"],
        state: f["System.State"],
        assignedTo: person(f["System.AssignedTo"]),
        changed: f["System.ChangedDate"]
    };
}

export async function itemsByIds(context: AdoContext, project: AdoProject, ids: number[]): Promise<WorkItem[]> {

    if (!ids.length)
        return [];

    const answer = await context.api<{ value: WorkItem[] }>(
        `${orgApi(project)}/wit/workitems?ids=${ids.join(",")}&fields=${ROW_FIELDS.join(",")}&errorPolicy=omit&${API_VERSION}`);

    // errorPolicy=omit leaves nulls for ids it cannot read.
    return answer.value.filter(Boolean).filter(item => sameText(String(item.fields["System.TeamProject"] ?? ""), project.project));
}

/** WIQL text inside single quotes. */
function wiqlText(value: string): string {

    return value.replace(/'/g, "''");
}

export async function searchItems(context: AdoContext, project: AdoProject, words: string | undefined, top: number, wiql?: string): Promise<WorkItem[]> {

    const query = wiql ?? [
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project",
        words ? `AND [System.Title] CONTAINS '${wiqlText(words)}'` : "",
        "ORDER BY [System.ChangedDate] DESC"
    ].filter(Boolean).join(" ");

    const answer = await context.api<{ workItems?: { id: number }[] }>(
        `${projectApi(project)}/wit/wiql?$top=${top}&${API_VERSION}`, { method: "POST", body: { query } });

    return itemsByIds(context, project, (answer.workItems ?? []).slice(0, top).map(one => one.id));
}

/** One work item, checked to be in this project. Nothing when it is not there. */
export async function itemIn(context: AdoContext, project: AdoProject, id: number, expand = false): Promise<WorkItem | undefined> {

    try {

        const item = await context.api<WorkItem>(`${orgApi(project)}/wit/workitems/${id}?${expand ? "$expand=relations&" : ""}${API_VERSION}`);

        return sameText(String(item.fields["System.TeamProject"] ?? ""), project.project) ? item : undefined;

    } catch (error) {

        if (error instanceof ApiError && error.status === 404)
            return undefined;

        throw error;
    }
}

export async function itemOrFail(context: AdoContext, project: AdoProject, id: number, expand = false): Promise<WorkItem> {

    const item = await itemIn(context, project, id, expand);

    if (!item)
        throw new ToolError(`Work item ${id} is not in ${projectLabel(project)}, or cannot be read.`);

    return item;
}

export const itemLink = (project: AdoProject, id: number) => `${web(project)}/_workitems/edit/${id}`;
