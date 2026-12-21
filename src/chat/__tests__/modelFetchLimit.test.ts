import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentProvider } from "../../core/agent/AgentProvider";
import { type AiChoiceEnv, refreshModels } from "../aiChoice";

let provider: Partial<AgentProvider>;

vi.mock("../../core/agent", () => ({ coreProviders: () => ({ get: async () => provider }) }));
vi.mock("../../core/agent/modelListFile", () => ({ modelListPath: () => "models.json", readModelList: vi.fn(), writeModelList: async () => true }));

/*
 * A model list has 30 seconds. Getting the runtime ready first (Claude's
 * SDK download) is not counted in them.
 */

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function env(warned: string[]): AiChoiceEnv {

    return { workspaceFolder: () => undefined, warn: text => { warned.push(text); } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("the time limit on a model list", () => {

    it("does not count the time spent getting the runtime ready", async () => {

        const warned: string[] = [];

        provider = { prepareModels: () => wait(60_000), models: async () => [{ id: "sonnet" }] as never };

        const refreshed = refreshModels("claude", env(warned));

        await vi.advanceTimersByTimeAsync(60_000);

        expect(await refreshed).toBe(true);
        expect(warned).toEqual([]);
    });

    it("still ends a list that takes too long", async () => {

        const warned: string[] = [];

        provider = { models: async () => { await wait(60_000); return []; } };

        const refreshed = refreshModels("claude", env(warned));

        await vi.advanceTimersByTimeAsync(30_000);

        expect(await refreshed).toBe(false);
        expect(warned.join()).toContain("no answer within 30s");
    });
});
