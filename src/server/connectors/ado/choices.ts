import type { ConnectorAccess } from "../../protocol";
import type { Source } from "../base/connector";

/*
 * What the person chooses for Azure DevOps, as settings.json keeps it.
 */

/**
 * What it can reach. Code is changed with git, not through the
 * connector; queries, the wiki and test plans have no tool that changes them.
 */
export const ADO_SOURCES = [
    { id: "workitems", label: "Work items" },
    { id: "queries", label: "Saved queries", readOnly: true },
    { id: "repos", label: "Repos", note: "the agent changes code with git", readOnly: true },
    { id: "pulls", label: "Pull requests" },
    { id: "builds", label: "Build pipelines" },
    { id: "releases", label: "Release pipelines" },
    { id: "wiki", label: "Wiki", readOnly: true },
    { id: "testplans", label: "Test plans", readOnly: true }
] as const satisfies readonly Source[];

export type AdoSource = typeof ADO_SOURCES[number]["id"];

export const SOURCE_LABEL = Object.fromEntries(ADO_SOURCES.map(one => [one.id, one.label])) as Record<AdoSource, string>;

export interface AdoProject {

    org: string;

    project: string;
}

export interface AdoConfig {

    enabled?: boolean;

    reach: AdoProject[];

    sources: Record<AdoSource, ConnectorAccess>;
}
