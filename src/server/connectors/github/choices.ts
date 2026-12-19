import type { ConnectorAccess } from "../../protocol";
import type { Source } from "../base/connector";

/*
 * What the person chooses for GitHub, as settings.json keeps it.
 */

/**
 * What it can reach. Code is changed with git, not through the
 * connector; discussions and projects have no tool that changes them.
 */
export const GITHUB_SOURCES = [
    { id: "repos", label: "Repos", note: "the agent clones with git", readOnly: true },
    { id: "files", label: "Files and history", readOnly: true },
    { id: "pulls", label: "Pull requests" },
    { id: "issues", label: "Issues" },
    { id: "actions", label: "Actions" },
    { id: "releases", label: "Releases" },
    { id: "discussions", label: "Discussions", readOnly: true },
    { id: "projects", label: "Projects", note: "needs gh auth refresh -s read:project", readOnly: true, startsOff: true }
] as const satisfies readonly Source[];

export type GithubSource = typeof GITHUB_SOURCES[number]["id"];

export const SOURCE_LABEL = Object.fromEntries(GITHUB_SOURCES.map(one => [one.id, one.label])) as Record<GithubSource, string>;

export interface GithubConfig {

    enabled?: boolean;

    /** "owner" (every repo of that user or org) or "owner/repo". */
    reach: string[];

    sources: Record<GithubSource, ConnectorAccess>;
}
