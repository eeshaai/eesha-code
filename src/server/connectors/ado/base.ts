import type { PathMatch } from "../../../shared/composeFiles";
import { pathKey, pathName, sameText } from "../base/names";
import type { AdoConfig, AdoProject, AdoSource } from "./choices";
import type { Api } from "../base/webApi";
import type { ItemReference as Reference, ToolDef } from "../base/connector";
import { ToolError } from "../base/toolInput";

export { matches } from "../base/names";

/*
 * What every Azure DevOps source shares: the web addresses, which project
 * a tool means, and the shape of one source (`AdoSourceModule`) - its
 * `>ado>...` levels, its reference line and its tools. The sources are in
 * the files beside this one.
 */

/** A work item, as a workspace's link is made from it. `project`: its name as a `>` level. */
export interface WorkItemSubject { number: number; title: string; project: string }

/** What a `>ado>` path points at. */
export type ItemReference = Reference<WorkItemSubject>;

export interface AdoContext {

    config: AdoConfig;

    api: Api;
}

export const API_VERSION = "api-version=7.1";

export const enc = encodeURIComponent;

export const projectApi = (p: AdoProject) => `https://dev.azure.com/${enc(p.org)}/${enc(p.project)}/_apis`;

export const orgApi = (p: AdoProject) => `https://dev.azure.com/${enc(p.org)}/_apis`;

export const releaseApi = (p: AdoProject) => `https://vsrm.dev.azure.com/${enc(p.org)}/${enc(p.project)}/_apis`;

/** Code and wiki search - only when the organization has the search extension. */
export const searchApi = (p: AdoProject) => `https://almsearch.dev.azure.com/${enc(p.org)}/${enc(p.project)}/_apis`;

export const web = (p: AdoProject) => `https://dev.azure.com/${enc(p.org)}/${enc(p.project)}`;

/** "contoso/Web" - how a project is named to the AI and in a tool's input. */
export function projectLabel(p: AdoProject): string {

    return `${p.org}/${p.project}`;
}

/**
 * The project a tool means: `project` as "org/project", or the only one
 * in reach when it is left out.
 */
export function projectFor(config: AdoConfig, given: unknown): AdoProject {

    if (given === undefined || given === null || given === "") {

        if (config.reach.length === 1)
            return config.reach[0];

        if (!config.reach.length)
            throw new ToolError("No ADO project is in reach. The person adds one on the Connectors page.");

        throw new ToolError(`Say which project: ${config.reach.map(projectLabel).join(", ")}.`);
    }

    if (typeof given !== "string")
        throw new ToolError("project must be text, like contoso/Web.");

    const found = config.reach.find(p =>
        sameText(projectLabel(p), given.trim()) || pathKey(pathName(projectLabel(p))) === pathKey(given));

    if (!found)
        throw new ToolError(`${given} is not in reach. In reach: ${config.reach.map(projectLabel).join(", ") || "nothing"}.`);

    return found;
}

/**
 * The project a write's question names, worked out by the same check the
 * write uses. A project out of reach is refused here, before the person
 * is asked.
 */
export function projectNamed(config: AdoConfig, given: unknown): string {

    return projectLabel(projectFor(config, given));
}

export const PROJECT = { type: "string", description: "The ADO project as org/project. Leave it out when only one project is in reach." };

export type AdoTool = ToolDef<AdoContext>;

export function adoTool(source: AdoSource, write: boolean, def: Omit<AdoTool, "source" | "write">): AdoTool {

    return { ...def, source, write };
}

/** A branch as ADO wants it: `refs/heads/main` for `main`. */
export function branchRef(branch: string): string {

    return branch.startsWith("refs/") ? branch : `refs/heads/${branch}`;
}

/** One ADO source beside the built-in ones: its levels below `>ado>source>`, its reference line, its tools. */
export interface AdoSourceModule {

    source: AdoSource;

    levels(context: AdoContext, project: AdoProject, below: readonly string[], query: string): Promise<PathMatch[]>;

    reference(context: AdoContext, project: AdoProject, below: readonly string[]): Promise<ItemReference>;

    tools: readonly AdoTool[];
}
