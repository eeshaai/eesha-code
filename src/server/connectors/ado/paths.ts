import type { PathMatch } from "../../../shared/composeFiles";
import { pathKey, pathName, sameText } from "../base/names";
import { SOURCE_LABEL, type AdoConfig, type AdoProject, type AdoSource } from "./choices";
import { matches, projectLabel, web, type AdoContext } from "./base";
import { adoMineLevels, adoMineReference, MINE, mineRow } from "./mine";
import type { ItemReference } from "./base";
import { itemIn, itemLink, itemRow, moduleOf, pipelineAt, pipelines, searchItems, type WorkItem } from "./workItems";
import { buildRuns, releases, stagesLine } from "./queries";

/*
 * `>ado>` paths: the rows for each level as it is typed, and the line a picked path adds to the message.
 */

// -------------------------------------------------------------------
// The compose box's levels
// -------------------------------------------------------------------

export function sourceOn(config: AdoConfig, source: string): source is AdoSource {

    return source in SOURCE_LABEL && config.sources[source as AdoSource] !== "off";
}

/**
 * The project a path names, and the rest of the path. With one project in
 * reach the path has no project level.
 */
export function splitProject(config: AdoConfig, path: readonly string[]): { project?: AdoProject; rest: readonly string[] } {

    if (config.reach.length === 1)
        return { project: config.reach[0], rest: path };

    const project = path.length ? config.reach.find(p => pathKey(pathName(projectLabel(p))) === pathKey(path[0])) : undefined;

    return { project, rest: path.slice(1) };
}

/** The rows for `>ado>` + `path` with `query` typed at the next level. */
export async function adoLevels(context: AdoContext, path: readonly string[], query: string): Promise<PathMatch[]> {

    const { config } = context;

    if (!config.reach.length)
        return [{ name: "nothing", detail: "No project in reach - add one on the Connectors page.", disabled: true }];

    // `mine` comes first, before the project level.
    if (path.length && sameText(path[0], MINE))
        return adoMineLevels(context, path.slice(1), query);

    if (config.reach.length > 1 && !path.length)
        return [
            ...mineRow(context, query),
            ...config.reach
                .map(p => pathName(projectLabel(p)))
                .filter(name => matches(name, query))
                .map(name => ({ name, detail: "Project" }))
        ];

    const { project, rest } = splitProject(config, path);

    if (!project)
        return [];

    if (!rest.length)
        return [...(path.length ? [] : mineRow(context, query)), ...(Object.keys(SOURCE_LABEL) as AdoSource[])
            .filter(source => config.sources[source] !== "off" && matches(source, query))
            .map(source => ({ name: source, detail: SOURCE_LABEL[source] }))];

    const [source, ...below] = rest;

    if (!sourceOn(config, source))
        return [];

    const module = moduleOf(source);

    if (module)
        return module.levels(context, project, below, query);

    if (source === "workitems") {

        if (below.length)
            return [];

        const term = query.trim();

        if (/^\d+$/.test(term)) {

            const item = await itemIn(context, project, Number(term));

            return item ? [itemMatch(item)] : [{ name: term, detail: "No such work item in this project.", disabled: true }];
        }

        return (await searchItems(context, project, term || undefined, 20)).map(itemMatch);
    }

    if (source !== "builds" && source !== "releases")
        return [];

    if (!below.length)
        return (await pipelines(context, project, source))
            .filter(one => matches(one.name, query))
            .slice(0, 50)
            .map(one => ({ name: pathName(one.name), detail: one.folder ? `${one.folder.replace(/^\\/, "")}` : undefined }));

    if (below.length > 1)
        return [];

    const pipeline = await pipelineAt(context, project, source, below[0]);

    if (!pipeline)
        return [];

    const writable = config.sources[source] === "write";
    const fresh: PathMatch = {
        name: "new",
        detail: source === "builds" ? "Ask the agent to start a new run" : "Ask the agent to start a new release",
        leaf: true,
        ...(writable ? {} : { disabled: true, hint: "Set this source to Read and write on the Connectors page." })
    };

    const rows = source === "builds"
        ? (await buildRuns(context, project, pipeline.id, 20)).map(run => ({
            name: String(run.id),
            detail: [run.buildNumber, run.result ?? run.status, run.sourceBranch?.replace(/^refs\/heads\//, "")].filter(Boolean).join(" - "),
            leaf: true
        }))
        : (await releases(context, project, pipeline.id, 20)).map(release => ({
            name: String(release.id),
            detail: [release.name, stagesLine(release)].filter(Boolean).join(" - "),
            leaf: true
        }));

    return [fresh, ...rows].filter(row => !query || matches(`${row.name} ${row.detail ?? ""}`, query));
}

export function itemMatch(item: WorkItem): PathMatch {

    const row = itemRow(item);

    return { name: String(row.id), detail: `${row.type} - ${row.title} - ${row.state}`, leaf: true };
}

/**
 * The line a picked `>ado>...` path adds to the message: what it is, its title and state, its link, and which tools read
 * it. A container level (`>ado>workitems`) adds nothing. A path that does
 * not resolve gives a reason instead.
 */
export async function adoReference(context: AdoContext, path: readonly string[]): Promise<ItemReference> {

    const { config } = context;

    if (path.length && sameText(path[0], MINE))
        return adoMineReference(context, path.slice(1), adoReference);

    const { project, rest } = splitProject(config, path);

    if (!project)
        return path.length ? { problem: `${path[0]} is not a project in reach` } : {};

    const [source, level, run] = rest;

    if (!source)
        return {};

    if (!sourceOn(config, source))
        return { problem: `${source} is off or not an ADO source` };

    const module = moduleOf(source);

    if (module)
        return module.reference(context, project, rest.slice(1));

    const where = `in ${projectLabel(project)}`;

    if (source === "workitems") {

        if (!level)
            return {};

        if (!/^\d+$/.test(level))
            return { problem: `${level} is not a work item number` };

        const item = await itemIn(context, project, Number(level));

        if (!item)
            return { problem: `work item ${level} is not ${where}` };

        const row = itemRow(item);

        return {
            line: `ADO ${row.type} ${row.id} ${where} - ${row.title} - ${row.state} - ${itemLink(project, row.id)} - read it with ado_read_work_item.`,
            link: itemLink(project, row.id),
            subject: { number: Number(row.id), title: String(row.title ?? ""), project: pathName(projectLabel(project)) }
        };
    }

    if (!level || (source !== "builds" && source !== "releases"))
        return {};

    const pipeline = await pipelineAt(context, project, source, level);
    const kind = source === "builds" ? "build pipeline" : "release pipeline";

    if (!pipeline)
        return { problem: `${level} is not a ${kind} ${where}` };

    const named = `ADO ${kind} "${pipeline.name}" (id ${pipeline.id}) ${where}`;
    const pipelineLink = source === "builds" ? `${web(project)}/_build?definitionId=${pipeline.id}` : `${web(project)}/_release?definitionId=${pipeline.id}`;

    if (!run)
        return { line: `${named} - ${pipelineLink} - list its runs with ${source === "builds" ? "ado_list_build_runs" : "ado_list_releases"}.`, link: pipelineLink };

    if (run === "new") {

        if (config.sources[source] !== "write")
            return { problem: `${source} is read only, so a new run cannot be started` };

        return {
            line: source === "builds"
                ? `Asked: start a new run of ${named}. Start it with ado_start_build_run once the branch and parameters are clear.`
                : `Asked: start a new release of ${named}. Start it with ado_start_release.`
        };
    }

    if (!/^\d+$/.test(run))
        return { problem: `${run} is not a run number` };

    if (source === "builds") {

        const found = (await buildRuns(context, project, pipeline.id, 200)).find(one => one.id === Number(run));

        if (!found)
            return { problem: `run ${run} is not a run of ${pipeline.name}` };

        return { line: `ADO build run ${found.id} (${found.buildNumber}) of "${pipeline.name}" ${where} - ${found.result ?? found.status} - branch ${found.sourceBranch?.replace(/^refs\/heads\//, "")} - ${web(project)}/_build/results?buildId=${found.id} - read it with ado_read_build_run.`, link: `${web(project)}/_build/results?buildId=${found.id}` };
    }

    const found = (await releases(context, project, pipeline.id, 200)).find(one => one.id === Number(run));

    if (!found)
        return { problem: `release ${run} is not a release of ${pipeline.name}` };

    return { line: `ADO release ${found.id} (${found.name}) of "${pipeline.name}" ${where} - ${stagesLine(found)} - ${web(project)}/_releaseProgress?_a=release-pipeline-progress&releaseId=${found.id} - read it with ado_read_release.`, link: `${web(project)}/_releaseProgress?_a=release-pipeline-progress&releaseId=${found.id}` };
}
