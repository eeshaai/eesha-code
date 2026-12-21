import { describe, expect, it } from "vitest";

import type { LogLine } from "../../../core/models/run";
import type { SpecStage } from "../../../shared/runMessages";
import { specLogEntries } from "../specLog";

/*
 * The spec's own lines, as the drawer's Logs tab shows them.
 */

const STAGES = [{ name: "design", label: "Design" }, { name: "implement", label: "Implementation" }] as SpecStage[];

function line(at: number, text: string, more: Partial<LogLine> = {}): LogLine {

    return { ownerId: "x", at, text, stream: "stdout", ...more } as LogLine;
}

describe("specLogEntries", () => {

    it("lists the lines of every phase and wave by time, under the spec's name and the phase", () => {

        const entries = specLogEntries("greeting", STAGES, {
            "implement@wave:2": { lines: [line(30, "npm test ok")] },
            design: { lines: [line(10, "Not started")] }
        });

        expect(entries.map(one => [one.category, one.message])).toEqual([
            ["greeting · Design", "Not started"],
            ["greeting · Implementation", "npm test ok"]
        ]);
    });

    it("leaves out what an agent said: the phase chat's own log has it", () => {

        expect(specLogEntries("greeting", STAGES, { design: { lines: [line(10, "Hello", { kind: "message" })] } })).toEqual([]);
    });

    it("shows a failure once when its phase has the same line, and still shows one no phase has", () => {

        const entries = specLogEntries("greeting", STAGES, {
            design: { lines: [line(10, "No model\n", { stream: "stderr" })] },
            error: { lines: [line(11, "No model\n", { stream: "stderr" }), line(20, "No spec folder\n", { stream: "stderr" })] }
        });

        expect(entries.map(one => [one.category, one.message, one.level])).toEqual([
            ["greeting · Design", "No model\n", "error"],
            ["greeting", "No spec folder\n", "error"]
        ]);
    });
});
