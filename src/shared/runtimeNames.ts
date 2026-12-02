/*
 * What a runtime is called on screen, and one line on what it is. Only
 * the words on screen change: `ghcp` is still what settings.json, a
 * style and a stage's `ai:` say, and what every message carries.
 *
 * One name everywhere: the runtime picker, Settings > Runtimes, the
 * Add workspace window and every line that names a runtime.
 *
 * No Node imports: the page loads this file.
 */

/** The runtimes that run through their maker's SDK, and the fake one. */
const SDK_RUNTIMES: Readonly<Record<string, { name: string; note: string }>> = {
    ghcp: { name: "Copilot", note: "GitHub Copilot, through its SDK" },
    claude: { name: "Claude", note: "Claude Code, through its SDK" },
    fake: { name: "Fake", note: "No model. For tests." }
};

/**
 * The program each built-in ACP agent runs - the same commands as
 * BUILT_IN_ACP_AGENTS in core/settings/engineSettings.ts, which a test
 * checks. A settings.json entry may run another program under the same
 * id; the note then names the built-in one.
 */
export const BUILT_IN_AGENT_PROGRAMS: Readonly<Record<string, string>> = {
    "kiro-cli": "kiro-cli",
    "copilot-cli": "copilot",
    "claude-cli": "claude-agent-acp",
    "gemini-cli": "gemini",
    "codex-cli": "codex-acp",
    "cursor-cli": "cursor-agent",
    "opencode-cli": "opencode"
};

/** Built-in ACP agents whose name is not just their id's first part with a capital. */
const AGENT_NAMES: Readonly<Record<string, string>> = {
    "opencode-cli": "OpenCode CLI"
};

/**
 * What a runtime is called: `ghcp` is "Copilot", `kiro-cli` is "Kiro
 * CLI". Any other id shows as itself.
 */
export function runtimeName(id: string): string {

    const sdk = SDK_RUNTIMES[id];

    if (sdk)
        return sdk.name;

    if (BUILT_IN_AGENT_PROGRAMS[id] !== undefined)
        return AGENT_NAMES[id] ?? `${id.charAt(0).toUpperCase()}${id.slice(1, -"-cli".length)} CLI`;

    return id;
}

/**
 * One line on what a runtime is and how it runs, under its name in the
 * runtime picker: "Claude Code, through its SDK", "kiro-cli program,
 * over ACP". Nothing for an id this file does not know.
 */
export function runtimeNote(id: string): string | undefined {

    const sdk = SDK_RUNTIMES[id];

    if (sdk)
        return sdk.note;

    const program = BUILT_IN_AGENT_PROGRAMS[id];

    return program !== undefined ? `${program} program, over ACP` : undefined;
}
