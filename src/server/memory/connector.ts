import type { Connector } from "../connectors/base/connector";
import { type Memory, MEMORY_PATH, MEMORY_TOOL_PREFIX } from "./Memory";

/*
 * Memory, as a connector. It runs its own tools, because it asks before
 * a save only when the person chose that, and says each save in a notice.
 */

const refused = (text: string) => ({ text: `Refused: ${text}`, isError: true });

export function memoryConnector(memory: Memory): Connector {

    return {

        id: MEMORY_PATH,
        title: "Memory",
        about: "Short facts kept between sessions, for every runtime.",
        onFromStart: true,

        // Its choices are older than the on/off switch: access "off" was how it was turned off.
        settings: {
            name: "memory",
            isOn: block => block.access !== "off",
            turnOn: block => {

                const { access, ...rest } = block;

                return access === "off" ? rest : block;
            }
        },

        ownTools: {
            tools: session => memory.tools(session?.runtimeMemory),
            owns: name => name.startsWith(MEMORY_TOOL_PREFIX),
            call: async (name, args, caller) => {

                const { session } = caller;

                if (!session)
                    return { text: "This session is not open in Eesha Code any more, so its memory cannot be reached.", isError: true };

                // A Claude variant that runs on Claude's own memory has none of ours.
                if (session.without?.includes(MEMORY_PATH))
                    return refused("Eesha Code's memory is off for this variant. It runs with Claude's own memory.");

                if (session.readOnly && memory.writes(name))
                    return refused("a side chat can read the memory but not change it.");

                // Without this a save would go through when the person chose not to be asked.
                if (session.unattended && memory.writes(name))
                    return refused("this session is a variant of an evaluation. It can read the memory but not change it.");

                return memory.call(name, args, session.place, { ask: caller.ask, note: caller.note });
            }
        },

        paths: {
            ofSession: true,
            detail: "Saved memories",
            rows: ({ session }, path, query) => memory.search(path, query, session!.place),
            item: ({ session }, path) => memory.reference(path, session!.place)
        },

        list: session => memory.instructions(session.place, {
            ...(session.runtimeMemory ? { runtimeMemory: session.runtimeMemory } : {}),
            ...(session.readOnly || session.unattended ? { readOnly: true } : {})
        })
    };
}
