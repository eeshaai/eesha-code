import type { Background } from "../background/Background";
import { jobsConnector } from "../background/connector";
import { designConnector, type DesignDeps } from "../design/connector";
import { memoryConnector } from "../memory/connector";
import type { Memory } from "../memory/Memory";
import { skillsConnector } from "../skills/connector";
import type { Skills } from "../skills/Skills";
import { ado } from "./ado";
import type { Connector } from "./base/connector";
import { github } from "./github";

/*
 * The connectors Eesha Code has, in the order they are shown. To add one:
 * write its description (base/connector.ts says what it can have) in a
 * folder of its own, and add one line here.
 *
 * One whose window on the Connectors page has a form of its own needs
 * one line more, in src/web/connectors/forms.ts.
 */
export function connectorList({ memory, background, skills, design }: { memory: Memory; background: Background; skills: Skills; design: DesignDeps }): readonly Connector[] {

    return [
        ado,
        github,
        memoryConnector(memory),
        jobsConnector(background),
        skillsConnector(skills),
        designConnector(design)
    ];
}

/** The ones the person connects with a sign-in. `eesha connect` works with these, with no server running. */
export const SIGN_IN_CONNECTORS: readonly Connector[] = [ado, github];
