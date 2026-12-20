import type { MemoryChoices, MemoryPick, MemoryRuntime } from "../protocol";

/*
 * Some runtimes keep a memory of their own. The person picks, once for
 * each such runtime, which memory its sessions use:
 *
 * - Eesha Code's: the runtime's own is off in our sessions.
 * - The runtime's own: it is on, and ours stays too. The agent is told to
 *   save everything in both, so the other runtimes know it as well.
 *
 * Only our sessions are changed, never the runtime in a terminal. While
 * Eesha Code's memory is off, nothing is asked and nothing is changed.
 */

interface RuntimeMemory {

    id: MemoryRuntime;

    /** As the question and the agent's instructions name it. */
    name: string;

    /** The runtimes, by id, that share this memory. */
    runtimes: readonly string[];

    /** One more thing to know before picking its own. */
    warning?: string;
}

const RUNTIME_MEMORIES: readonly RuntimeMemory[] = [
    { id: "claude", name: "Claude", runtimes: ["claude", "claude-cli"] },
    { id: "kiro", name: "Kiro", runtimes: ["kiro-cli"] },
    {
        id: "copilot", name: "Copilot", runtimes: ["ghcp", "copilot-cli"],
        warning: "Copilot keeps what it saves about a repository on GitHub, where others who use Copilot in that repository get it too."
    }
];

function runtimeMemoryOf(provider: string): RuntimeMemory | undefined {

    return RUNTIME_MEMORIES.find(one => one.runtimes.includes(provider));
}

/** What the person picked for this runtime. Nothing: not asked yet, or the runtime has no memory of its own we can switch. */
export function pickedMemory(provider: string, choices: MemoryChoices): MemoryPick | undefined {

    const runtime = runtimeMemoryOf(provider);

    return runtime && choices.use[runtime.id];
}

/** Whether the person still has to pick a memory for this runtime. */
export function memoryWaits(provider: string, choices: MemoryChoices): boolean {

    return choices.access !== "off" && !!runtimeMemoryOf(provider) && !pickedMemory(provider, choices);
}

/** The runtime's name ("Claude") when its sessions use its own memory beside ours. */
export function ownMemoryName(provider: string, choices: MemoryChoices): string | undefined {

    return choices.access !== "off" && pickedMemory(provider, choices) === "own" ? runtimeMemoryOf(provider)!.name : undefined;
}

/**
 * What a runtime may do with its own memory in a session - see
 * `ProviderDeps.runtimeMemory`. Nothing: it is left as it is.
 *
 * `mayWrite` false: a side chat or a variant of an evaluation, which only read.
 */
export function runtimeMemoryUse(provider: string, choices: MemoryChoices, mayWrite = true): "off" | "read" | "write" | undefined {

    if (choices.access === "off" || !runtimeMemoryOf(provider))
        return undefined;

    if (pickedMemory(provider, choices) !== "own")
        return "off";

    return mayWrite ? "write" : "read";
}

/**
 * The choices a spec's phase runs with: a runtime's own memory counts as
 * not picked for it. A phase gets no instructions about memory, so it
 * would save to the runtime's own alone and nobody would be told.
 */
export function oursOnly(choices: MemoryChoices): MemoryChoices {

    return { ...choices, use: Object.fromEntries(Object.keys(choices.use).map(runtime => [runtime, "eesha"])) };
}

/** The question before the first message to a runtime. The recommended answer is last: the page draws the last one as the main button. */
export function memoryQuestion(provider: string): { kind: "choose"; text: string; detail: string; choices: string[] } {

    const { name, warning } = runtimeMemoryOf(provider)!;

    return {
        kind: "choose",
        text: `${name} has a memory of its own. Which memory should ${name} use in Eesha Code's sessions?`,
        detail: [
            `Eesha Code's (recommended): every runtime shares it. ${name}'s own is off here.`,
            `${name}'s own: ${name} uses its own, and is told to save the same in Eesha Code's, so other runtimes know it too.${warning ? ` ${warning}` : ""}`,
            `You are asked once. Change it in Settings, under Connectors, Memory. ${name} outside Eesha Code is not changed.`
        ].join("\n"),
        choices: [`${name}'s own`, "Eesha Code's"]
    };
}

/** The change an answer to {@link memoryQuestion} makes. Nothing: the person backed out, or nobody was there. */
export function pickFrom(provider: string, answer: string | undefined): Partial<MemoryChoices> | undefined {

    const [own, ours] = memoryQuestion(provider).choices;
    const pick: MemoryPick | undefined = answer === own ? "own" : answer === ours ? "eesha" : undefined;

    return pick && { use: { [runtimeMemoryOf(provider)!.id]: pick } };
}

/** Why a message was not sent: the question was not answered. */
export function memoryHeld(provider: string): string {

    const { name } = runtimeMemoryOf(provider)!;

    return `Nothing was sent: ${name} has a memory of its own, and you have not picked which memory ${name} should use. `
        + "Send again to be asked, or pick it in Settings, under Connectors, Memory.";
}

/** The message Save here too sends: the person's own words, shown in the chat. */
export const SAVE_HERE_TOO = "Save here too";

export const SAVE_HERE_MESSAGE = "You saved to your own memory, but not to Eesha Code's. Save the same there too, with memory_save.";

export function savedOnlyThere(name: string): string {

    return `${name} saved this only in its own memory. Other runtimes will not know it.`;
}
