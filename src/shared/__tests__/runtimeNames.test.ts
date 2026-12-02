import { describe, expect, it } from "vitest";

import { BUILT_IN_ACP_AGENTS } from "../../core/settings/engineSettings";
import { BUILT_IN_AGENT_PROGRAMS, runtimeName, runtimeNote } from "../runtimeNames";

describe("runtime names", () => {

    it("gives each runtime one plain name", () => {

        expect(runtimeName("ghcp")).toBe("Copilot");
        expect(runtimeName("claude")).toBe("Claude");
        expect(runtimeName("kiro-cli")).toBe("Kiro CLI");
        expect(runtimeName("copilot-cli")).toBe("Copilot CLI");
        expect(runtimeName("claude-cli")).toBe("Claude CLI");
        expect(runtimeName("opencode-cli")).toBe("OpenCode CLI");
        expect(runtimeName("my-agent")).toBe("my-agent");
    });

    it("says what each runtime is and how it runs", () => {

        expect(runtimeNote("ghcp")).toBe("GitHub Copilot, through its SDK");
        expect(runtimeNote("claude")).toBe("Claude Code, through its SDK");
        expect(runtimeNote("claude-cli")).toBe("claude-agent-acp program, over ACP");
        expect(runtimeNote("fake")).toBe("No model. For tests.");
        expect(runtimeNote("my-agent")).toBeUndefined();
    });

    it("names the same programs the built-in ACP agents run", () => {

        expect(BUILT_IN_AGENT_PROGRAMS).toEqual(Object.fromEntries(Object.entries(BUILT_IN_ACP_AGENTS).map(([id, agent]) => [id, agent.command])));
    });
});
