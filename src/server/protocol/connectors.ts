

/*
 * Connectors: what settings.json holds for them, and the Connect window and Connectors section.
 */

// -------------------------------------------------------------------
// Connectors - the shapes connectors/config.ts reads
// from settings.json, shared with the page.
// -------------------------------------------------------------------

export type ConnectorId = "ado" | "github";

/** Off, Read, or Read and write. */
export type ConnectorAccess = "off" | "read" | "write";

export interface AdoProject {

    org: string;

    project: string;
}

export interface AdoChoices {

    reach: AdoProject[];

    sources: Record<"workitems" | "queries" | "repos" | "pulls" | "builds" | "releases" | "wiki" | "testplans", ConnectorAccess>;
}

export interface GithubChoices {

    /** "owner" (every repo of that user or org) or "owner/repo". */
    reach: string[];

    sources: Record<"repos" | "files" | "pulls" | "issues" | "actions" | "releases" | "discussions" | "projects", ConnectorAccess>;
}

/** A GitHub owner or an ADO organization in the Connect window, with its repos or projects. */
export interface OfferedGroup {

    name: string;

    items: string[];
}

/** One card in the settings page's Connectors section. */
export interface ConnectorCard {

    id: ConnectorId;

    title: string;

    /** The CLI is on this machine. */
    cli: boolean;

    /** How to install the CLI, when it is not. */
    install?: string;

    /** Who the CLI is signed in as. */
    account?: string;

    /** The saved choices - absent when not connected. */
    config?: AdoChoices | GithubChoices;

    /** What the git remotes of the saved and recent folders point to: "org/project" or "owner/repo". */
    found: string[];

    /**
     * More offered in the Connect window under `found`, as groups with their
     * items. GitHub: the signed-in user and each of their organizations, with
     * its repos as "owner/repo" - the group itself is tickable, and an owner
     * covers all its repos. ADO: each organization the az sign-in belongs to,
     * with its projects as "org/project" - ticking the group ticks them all.
     */
    offered: OfferedGroup[];

    /** A sign-in is running now. */
    signingIn: boolean;
}
