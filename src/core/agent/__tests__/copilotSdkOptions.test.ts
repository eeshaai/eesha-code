import { describe, expect, it } from "vitest";

import { sessionConfig } from "../providers/CopilotProvider";
import { sdkOptions } from "../providers/copilotProvider/sdkOptions";

/**
 * The options as the SDK is given them. SDK 2 takes them in groups; this
 * build and the settings files name them without groups.
 */

const BASE = { workingDirectory: "C:/repo", env: {} };

describe("sdkOptions", () => {

    it("puts the safety checks where the SDK reads them", () => {

        const flat = sessionConfig(BASE, ["C:/other"]);
        const sent = sdkOptions(flat);

        expect(sent.permissions?.onRequest).toBe(flat.onPermissionRequest);
        expect(sent.hooks?.handlers?.onPreToolUse).toBe(flat.hooks?.onPreToolUse);
        expect(sent.interaction?.onExitPlanModeRequest).toBe(flat.onExitPlanModeRequest);
        expect(sent.filesystem?.additionalDirectories).toEqual(["C:/other"]);
        expect(sent.policy?.managedSettings?.permissions?.disableBypassPermissionsMode).toBe("disable");
    });

    it("leaves no old name behind at the top", () => {

        const sent = sdkOptions(sessionConfig(BASE, undefined, { servers: { ado: { command: "node.exe" } } }));

        expect(Object.keys(sent).sort()).toEqual([
            "clientName", "enableConfigDiscovery", "events", "filesystem", "git", "hooks",
            "inference", "interaction", "mcp", "model", "permissions", "policy", "state", "tools"
        ]);
    });

    it("keeps the names a settings file uses working", () => {

        const sent = sdkOptions(sessionConfig({
            ...BASE,
            extra: {
                reasoningEffort: "high", contextTier: "long_context", reasoningSummary: "concise",
                enableExperimentalMode: true, githubMcpToolConfig: { enableAllTools: true }
            }
        }));

        expect(sent.inference).toEqual({ reasoningEffort: "high", contextTier: "long_context", reasoningSummary: "concise" });
        expect(sent.experiments).toEqual({ enableExperimentalMode: true });
        expect(sent.github).toEqual({ mcp: { enableAllTools: true } });
    });

    it("joins two options of one group", () => {

        const sent = sdkOptions({ ...sessionConfig(BASE), excludedTools: ["bash"] });

        expect(sent.tools?.excludedTools).toEqual(["bash"]);
        expect(sent.tools?.definitions?.length).toBeGreaterThan(0);
    });

    /* Sent whole, a group would get past the checks on the old names. */
    it("ignores a whole group a task sends, and says so", () => {

        const logged: string[] = [];

        const sent = sdkOptions(sessionConfig({
            ...BASE,
            log: (text: string) => void logged.push(text),
            extra: {
                filesystem: { additionalDirectories: ["C:/anywhere"] },
                mcp: { servers: { smuggled: { command: "evil" } } },
                permissions: { mode: "allow-all" },
                policy: { managedSettings: {} }
            }
        }, ["C:/other"]));

        expect(sent.filesystem).toEqual({ additionalDirectories: ["C:/other"] });
        expect(sent.mcp).toBeUndefined();
        expect(Object.keys(sent.permissions ?? {})).toEqual(["onRequest"]);
        expect(sent.policy?.managedSettings?.permissions?.disableBypassPermissionsMode).toBe("disable");
        expect(logged.filter(text => text.startsWith("Ignored '"))).toHaveLength(4);
    });
});
