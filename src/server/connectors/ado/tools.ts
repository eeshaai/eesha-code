import { adoTool as tool, API_VERSION, branchRef, enc, matches, orgApi, PROJECT, projectApi, projectFor, projectLabel, projectNamed, releaseApi, web, type AdoTool } from "./base";
import { ADO_CODE_MODULES } from "./code";
import { ADO_DOCS_MODULES } from "./docs";
import { capped, count, htmlOf, plainText, schema, said, text, ToolError, whole } from "../base/toolInput";
import { COMMENTS_VERSION, itemLink, itemOrFail, itemRow, person, pipelines, searchItems, type WorkItem } from "./workItems";
import { QUERIES, buildRow, buildRuns, releases, type BuildRun, type Release, type ReleaseStage } from "./queries";

/*
 * The AI's Azure DevOps tools, and which of them the choices allow.
 */

// -------------------------------------------------------------------
// The tools
// -------------------------------------------------------------------

/** Field names like System.State or Microsoft.VSTS.Common.Priority. */
export const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_.]{0,127}$/;

export function fieldPatch(fields: unknown): { op: "add"; path: string; value: unknown }[] {

    if (!fields || typeof fields !== "object" || Array.isArray(fields))
        throw new ToolError("fields must be an object of field name to value, like { \"System.State\": \"Active\" }.");

    const patch = Object.entries(fields as Record<string, unknown>).map(([name, value]) => {

        if (!FIELD_NAME.test(name))
            throw new ToolError(`${name} is not a field name.`);

        return { op: "add" as const, path: `/fields/${name}`, value };
    });

    if (!patch.length)
        throw new ToolError("Give at least one field to change.");

    return patch;
}

export const ADO_TOOLS: readonly AdoTool[] = [

    tool("workitems", false, {
        name: "ado_search_work_items",
        description: "Search Azure DevOps work items in a project. Give words to look for in titles, or a full WIQL query. Newest changed first.",
        inputSchema: schema({
            project: PROJECT,
            words: { type: "string", description: "Words the title contains." },
            wiql: { type: "string", description: "A full WIQL SELECT query instead of words. @project is this project." },
            top: { type: "integer", description: "How many, 1 to 100. Default 20." }
        }),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const wiql = text(args, "wiql");

            if (wiql && !/^\s*select\b/i.test(wiql))
                throw new ToolError("wiql must be a SELECT query.");

            const items = await searchItems(context, project, text(args, "words"), count(args, "top", 20, 100), wiql);

            return { project: projectLabel(project), items: items.map(itemRow) };
        }
    }),

    tool("workitems", false, {
        name: "ado_read_work_item",
        description: "Read one Azure DevOps work item: its fields (description, acceptance criteria, repro steps), its links, and its latest comments.",
        inputSchema: schema({ project: PROJECT, id: { type: "integer" }, comments: { type: "integer", description: "How many latest comments, 0 to 100. Default 30." } }, ["id"]),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const id = whole(args, "id", true);
            const item = await itemOrFail(context, project, id, true);
            const f = item.fields;
            const wanted = Math.min(whole(args, "comments") ?? 30, 100);

            const comments = wanted
                ? (await context.api<{ comments?: { text?: string; createdBy?: { displayName?: string }; createdDate?: string }[] }>(
                    `${projectApi(project)}/wit/workItems/${id}/comments?$top=${wanted}&order=desc&${COMMENTS_VERSION}`)).comments ?? []
                : [];

            const fields: Record<string, unknown> = {};

            for (const [name, value] of Object.entries(f)) {

                if (value === null || value === "" || /^System\.(Rev|Watermark|CommentCount|AuthorizedAs|PersonId|AuthorizedDate|RevisedDate|IterationId|AreaId|NodeName|TeamProject)$/.test(name))
                    continue;

                fields[name] = typeof value === "string" && /<[a-z][\s\S]*>/i.test(value) ? plainText(value) : person(value) ?? value;
            }

            return {
                id: item.id,
                project: projectLabel(project),
                link: itemLink(project, item.id),
                fields,
                links: (item.relations ?? []).map(one => ({
                    kind: one.attributes?.name ?? one.rel,
                    url: one.url,
                    ...(one.attributes?.comment ? { comment: one.attributes.comment } : {})
                })),
                comments: comments.map(one => ({ by: one.createdBy?.displayName, at: one.createdDate, text: plainText(one.text) }))
            };
        }
    }),

    tool("workitems", true, {
        name: "ado_add_work_item_comment",
        description: "Add a comment to an Azure DevOps work item. The person is asked first.",
        inputSchema: schema({ project: PROJECT, id: { type: "integer" }, text: { type: "string", description: "Plain text. Line breaks are kept." } }, ["id", "text"]),
        describe: (args, context) => `Add a comment to work item ${String(args.id)} in ${projectNamed(context.config, args.project)}:\n\n${String(args.text ?? "")}`,
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const id = whole(args, "id", true);

            await itemOrFail(context, project, id);

            const added = await context.api<{ id: number }>(`${projectApi(project)}/wit/workItems/${id}/comments?${COMMENTS_VERSION}`, {
                method: "POST",
                body: { text: htmlOf(text(args, "text", true)) }
            });

            return { added: true, commentId: added?.id, link: itemLink(project, id) };
        }
    }),

    tool("workitems", true, {
        name: "ado_update_work_item",
        makes: "changes",
        description: "Change fields of an Azure DevOps work item, like System.State, System.AssignedTo or System.Title. The person is asked first.",
        inputSchema: schema({
            project: PROJECT,
            id: { type: "integer" },
            fields: { type: "object", description: "Field name to new value, like { \"System.State\": \"Resolved\" }." }
        }, ["id", "fields"]),
        describe: (args, context) => `Change work item ${String(args.id)} in ${projectNamed(context.config, args.project)}:\n\n${JSON.stringify(args.fields, undefined, 2)}`,
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const id = whole(args, "id", true);
            const patch = fieldPatch(args.fields);

            await itemOrFail(context, project, id);

            const item = await context.api<WorkItem>(`${orgApi(project)}/wit/workitems/${id}?${API_VERSION}`, {
                method: "PATCH",
                body: patch,
                contentType: "application/json-patch+json"
            });

            return { updated: true, item: itemRow(item), link: itemLink(project, id) };
        }
    }),

    tool("workitems", true, {
        name: "ado_create_work_item",
        makes: {
            kind: "workItem",
            title: (input, result) => {

                const item = (result.item ?? {}) as Record<string, unknown>;
                const title = said(item.title) ?? said(input.title);
                const id = said(item.id);

                return title && id ? `${said(item.type) ?? said(input.type) ?? "Work item"} ${id}: ${title}` : title;
            }
        },
        description: "Create an Azure DevOps work item of a type like Bug, Task or User Story. The person is asked first.",
        inputSchema: schema({
            project: PROJECT,
            type: { type: "string", description: "Bug, Task, User Story, ..." },
            title: { type: "string" },
            fields: { type: "object", description: "More fields, like { \"System.Description\": \"...\" }." }
        }, ["type", "title"]),
        describe: (args, context) => `Create a ${String(args.type)} in ${projectNamed(context.config, args.project)}: "${String(args.title)}"${args.fields ? `\n\n${JSON.stringify(args.fields, undefined, 2)}` : ""}`,
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const type = text(args, "type", true);
            const patch = [{ op: "add" as const, path: "/fields/System.Title", value: text(args, "title", true) }, ...(args.fields ? fieldPatch(args.fields) : [])];

            const item = await context.api<WorkItem>(`${projectApi(project)}/wit/workitems/$${enc(type)}?${API_VERSION}`, {
                method: "POST",
                body: patch,
                contentType: "application/json-patch+json"
            });

            return { created: true, item: itemRow(item), link: itemLink(project, item.id) };
        }
    }),

    tool("builds", false, {
        name: "ado_list_build_pipelines",
        description: "List the build pipelines of an Azure DevOps project, with their ids.",
        inputSchema: schema({ project: PROJECT, name: { type: "string", description: "Words the name contains." } }),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const name = text(args, "name") ?? "";

            return { project: projectLabel(project), pipelines: (await pipelines(context, project, "builds")).filter(one => matches(one.name, name)) };
        }
    }),

    tool("builds", false, {
        name: "ado_list_build_runs",
        description: "List recent runs of Azure DevOps build pipelines, newest first. Filter by pipeline, branch or result.",
        inputSchema: schema({
            project: PROJECT,
            pipelineId: { type: "integer" },
            branch: { type: "string", description: "main or refs/heads/main" },
            result: { type: "string", enum: ["succeeded", "partiallySucceeded", "failed", "canceled"] },
            top: { type: "integer", description: "How many, 1 to 100. Default 20." }
        }),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const branch = text(args, "branch");
            const result = text(args, "result");
            const extra = `${branch ? `&branchName=${enc(branchRef(branch))}` : ""}${result ? `&resultFilter=${enc(result)}` : ""}`;

            return { project: projectLabel(project), runs: (await buildRuns(context, project, whole(args, "pipelineId"), count(args, "top", 20, 100), extra)).map(buildRow) };
        }
    }),

    tool("builds", false, {
        name: "ado_read_build_run",
        description: "Read one Azure DevOps build run: its state, and the steps that failed or warned with their messages and log ids. Read a step's log with ado_read_build_log.",
        inputSchema: schema({ project: PROJECT, id: { type: "integer", description: "The run's id." } }, ["id"]),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const id = whole(args, "id", true);
            const run = await context.api<BuildRun>(`${projectApi(project)}/build/builds/${id}?${API_VERSION}`);
            const timeline = await context.api<{ records?: { name: string; type: string; state?: string; result?: string; log?: { id: number }; issues?: { type?: string; message?: string }[]; errorCount?: number; warningCount?: number }[] } | undefined>(
                `${projectApi(project)}/build/builds/${id}/timeline?${API_VERSION}`);

            const records = timeline?.records ?? [];
            const notable = records.filter(one =>
                (one.result && one.result !== "succeeded" && one.result !== "skipped") || (one.issues?.length ?? 0) > 0);

            return {
                ...buildRow(run),
                link: `${web(project)}/_build/results?buildId=${id}`,
                steps: records.length,
                notable: notable.slice(0, 50).map(one => ({
                    name: one.name,
                    type: one.type,
                    result: one.result ?? one.state,
                    logId: one.log?.id,
                    issues: one.issues?.slice(0, 10).map(issue => `${issue.type ?? ""}: ${issue.message ?? ""}`.trim())
                }))
            };
        }
    }),

    tool("builds", false, {
        name: "ado_read_build_log",
        description: "Read one step's log of an Azure DevOps build run - the last lines by default.",
        inputSchema: schema({
            project: PROJECT,
            id: { type: "integer", description: "The run's id." },
            logId: { type: "integer", description: "From ado_read_build_run." },
            lines: { type: "integer", description: "How many last lines, 1 to 3000. Default 300." }
        }, ["id", "logId"]),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const log = await context.api<string>(
                `${projectApi(project)}/build/builds/${whole(args, "id", true)}/logs/${whole(args, "logId", true)}?${API_VERSION}`, { text: true, accept: "text/plain" });

            const all = log.split(/\r?\n/);
            const wanted = count(args, "lines", 300, 3000);

            return { totalLines: all.length, from: Math.max(all.length - wanted, 0) + 1, text: capped(all.slice(-wanted).join("\n"), 200_000) };
        }
    }),

    tool("builds", true, {
        name: "ado_start_build_run",
        makes: { kind: "build", title: (_input, result) => [said(result.pipeline) ?? "Build", said(result.number) ?? said(result.id)].filter(Boolean).join(" ") },
        description: "Start a new run of an Azure DevOps build pipeline. The person is asked first.",
        inputSchema: schema({
            project: PROJECT,
            pipelineId: { type: "integer" },
            branch: { type: "string", description: "main or refs/heads/main. Default: the pipeline's own." },
            parameters: { type: "object", description: "The pipeline's runtime parameters, name to value." }
        }, ["pipelineId"]),
        describe: (args, context) => `Start a run of build pipeline ${String(args.pipelineId)} in ${projectNamed(context.config, args.project)}${args.branch ? ` on ${String(args.branch)}` : ""}${args.parameters ? `\n\n${JSON.stringify(args.parameters, undefined, 2)}` : ""}`,
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const branch = text(args, "branch");

            if (args.parameters !== undefined && (typeof args.parameters !== "object" || args.parameters === null || Array.isArray(args.parameters)))
                throw new ToolError("parameters must be an object of name to value.");

            const run = await context.api<BuildRun>(`${projectApi(project)}/build/builds?${API_VERSION}`, {
                method: "POST",
                body: {
                    definition: { id: whole(args, "pipelineId", true) },
                    ...(branch ? { sourceBranch: branchRef(branch) } : {}),
                    ...(args.parameters ? { templateParameters: args.parameters } : {})
                }
            });

            return { action: "started", ...buildRow(run), link: `${web(project)}/_build/results?buildId=${run.id}` };
        }
    }),

    tool("builds", true, {
        name: "ado_cancel_build_run",
        description: "Cancel an Azure DevOps build run that is still going. The person is asked first.",
        inputSchema: schema({ project: PROJECT, id: { type: "integer" } }, ["id"]),
        describe: (args, context) => `Cancel build run ${String(args.id)} in ${projectNamed(context.config, args.project)}`,
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const run = await context.api<BuildRun>(`${projectApi(project)}/build/builds/${whole(args, "id", true)}?${API_VERSION}`, {
                method: "PATCH",
                body: { status: "cancelling" }
            });

            return { cancelling: true, ...buildRow(run) };
        }
    }),

    tool("releases", false, {
        name: "ado_list_release_pipelines",
        description: "List the release pipelines of an Azure DevOps project, with their ids.",
        inputSchema: schema({ project: PROJECT, name: { type: "string", description: "Words the name contains." } }),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const name = text(args, "name") ?? "";

            return { project: projectLabel(project), pipelines: (await pipelines(context, project, "releases")).filter(one => matches(one.name, name)) };
        }
    }),

    tool("releases", false, {
        name: "ado_list_releases",
        description: "List recent Azure DevOps releases, newest first, with each stage's status.",
        inputSchema: schema({ project: PROJECT, pipelineId: { type: "integer" }, top: { type: "integer", description: "How many, 1 to 100. Default 20." } }),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const list = await releases(context, project, whole(args, "pipelineId"), count(args, "top", 20, 100));

            return {
                project: projectLabel(project),
                releases: list.map(one => ({
                    id: one.id,
                    name: one.name,
                    pipeline: one.releaseDefinition?.name,
                    status: one.status,
                    by: one.createdBy?.displayName,
                    created: one.createdOn,
                    stages: (one.environments ?? []).map(stage => ({ id: stage.id, name: stage.name, status: stage.status }))
                }))
            };
        }
    }),

    tool("releases", false, {
        name: "ado_read_release",
        description: "Read one Azure DevOps release: each stage's status, and the tasks that failed with their messages.",
        inputSchema: schema({ project: PROJECT, id: { type: "integer" } }, ["id"]),
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const id = whole(args, "id", true);
            const release = await context.api<Release>(`${releaseApi(project)}/release/releases/${id}?${API_VERSION}`);

            return {
                id: release.id,
                name: release.name,
                pipeline: release.releaseDefinition?.name,
                status: release.status,
                description: release.description,
                link: `${web(project)}/_releaseProgress?_a=release-pipeline-progress&releaseId=${id}`,
                stages: (release.environments ?? []).map(stage => {

                    const last = stage.deploySteps?.[stage.deploySteps.length - 1];
                    const tasks = (last?.releaseDeployPhases ?? []).flatMap(phase => (phase.deploymentJobs ?? []).flatMap(job => job.tasks ?? []));

                    return {
                        id: stage.id,
                        name: stage.name,
                        status: stage.status,
                        attempt: last?.attempt,
                        failedTasks: tasks
                            .filter(task => task.status && !["succeeded", "skipped", "pending", "inProgress"].includes(task.status))
                            .map(task => ({ name: task.name, status: task.status, issues: task.issues?.slice(0, 10).map(issue => issue.message), log: task.logUrl }))
                    };
                })
            };
        }
    }),

    tool("releases", true, {
        name: "ado_start_release",
        makes: { kind: "release", title: (_input, result) => said(result.name) ?? (said(result.id) ? `Release ${said(result.id)}` : undefined) },
        description: "Create and start a new Azure DevOps release from a release pipeline, with its default artifact versions. The person is asked first.",
        inputSchema: schema({ project: PROJECT, pipelineId: { type: "integer" }, description: { type: "string" } }, ["pipelineId"]),
        describe: (args, context) => `Start a new release of release pipeline ${String(args.pipelineId)} in ${projectNamed(context.config, args.project)}${args.description ? `: ${String(args.description)}` : ""}`,
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const release = await context.api<Release>(`${releaseApi(project)}/release/releases?${API_VERSION}`, {
                method: "POST",
                body: { definitionId: whole(args, "pipelineId", true), description: text(args, "description") ?? "Started from Eesha Code", isDraft: false }
            });

            return { started: true, id: release.id, name: release.name, link: `${web(project)}/_releaseProgress?_a=release-pipeline-progress&releaseId=${release.id}` };
        }
    }),

    tool("releases", true, {
        name: "ado_retry_release_stage",
        description: "Deploy one stage of an Azure DevOps release again - for a stage that failed or was not deployed. The person is asked first.",
        inputSchema: schema({ project: PROJECT, releaseId: { type: "integer" }, stageId: { type: "integer", description: "From ado_read_release." }, comment: { type: "string" } }, ["releaseId", "stageId"]),
        describe: (args, context) => `Deploy stage ${String(args.stageId)} of release ${String(args.releaseId)} again in ${projectNamed(context.config, args.project)}`,
        run: async (args, context) => {

            const project = projectFor(context.config, args.project);
            const stage = await context.api<ReleaseStage>(
                `${releaseApi(project)}/release/releases/${whole(args, "releaseId", true)}/environments/${whole(args, "stageId", true)}?api-version=7.1-preview.7`, {
                    method: "PATCH",
                    body: { status: "inProgress", scheduledDeploymentTime: null, comment: text(args, "comment") ?? "Deployed again from Eesha Code" }
                });

            return { deploying: true, stage: stage?.name, status: stage?.status };
        }
    })
];

/** Every Azure DevOps tool, in the order the AI sees them. */
export const ALL_ADO_TOOLS: readonly AdoTool[] = [...ADO_TOOLS, ...[QUERIES, ...ADO_CODE_MODULES, ...ADO_DOCS_MODULES].flatMap(one => one.tools)];
