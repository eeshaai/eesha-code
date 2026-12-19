import type { Connector } from "../connectors/base/connector";
import { SKILL_TOOL_NAME, type Skills } from "./Skills";

/*
 * Skills, as a connector: the list a session is told, and the one tool
 * that reads a skill. A session with no skill in its folders or in the
 * home folder gets neither.
 */

export function skillsConnector(skills: Skills): Connector {

    return {

        id: "skills",
        title: "Skills",
        about: "Folders of steps for one kind of task, from .agents/skills and .claude/skills.",
        onFromStart: true,

        fits: session => skills.any(session.place.folders),

        ownTools: {
            tools: () => skills.tools(),
            owns: name => name === SKILL_TOOL_NAME,
            call: (_name, args, { session }) => session
                ? skills.call(args, session.place.folders)
                : { text: "This session is not open in Eesha Code any more, so its skills cannot be read.", isError: true }
        },

        list: session => skills.instructions(session.place.folders)
    };
}
