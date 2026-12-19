import { ADO_SOURCES as ADO, type AdoConfig } from "../connectors/ado/choices";
import * as base from "../connectors/base/connector";
import type { Connector, MadeOutcome } from "../connectors/base/connector";
import { checkChoices } from "../connectors/base/settings";
import { GITHUB_SOURCES as GITHUB, type GithubConfig } from "../connectors/github/choices";
import { SIGN_IN_CONNECTORS } from "../connectors/list";
import type { ConnectorAccess } from "../protocol";

/*
 * What the connector tests share: Azure DevOps and GitHub by name, and
 * what the tests ask about one of their sources or tools.
 */

/** The choices a test gives. */
export type ConnectorsConfig = { ado?: AdoConfig; github?: GithubConfig };

export const ADO_SOURCES = ADO.map(one => one.id);

export const GITHUB_SOURCES = GITHUB.map(one => one.id);

export function connector(id: "ado" | "github"): Connector {

    return SIGN_IN_CONNECTORS.find(one => one.id === id)!;
}

export function accessAllowed(id: "ado" | "github", source: string, access: ConnectorAccess): boolean {

    return base.accessAllowed(connector(id).sources!.find(one => one.id === source)!, access);
}

/** The tools one connector gives with these sources. */
export function toolsOf(id: "ado" | "github", sources: Record<string, ConnectorAccess>) {

    return base.toolsFor(connector(id).tools!, sources);
}

export function checkConnector(id: "ado" | "github", value: unknown) {

    return checkChoices(connector(id), value);
}

/** What a tool's answer says it made, as the session's list keeps it. */
export function madeBy(name: string, input: Record<string, unknown>, result: unknown): MadeOutcome | undefined {

    const tool = SIGN_IN_CONNECTORS.flatMap(one => [...one.tools ?? []]).find(one => one.name === name);

    if (!tool)
        throw new Error(`There is no tool ${name}.`);

    return base.madeBy(tool, input, result);
}
