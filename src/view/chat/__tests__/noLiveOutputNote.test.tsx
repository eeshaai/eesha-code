import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { describeEvent } from "../../../core/agent/AgentSession";
import { NO_LIVE_OUTPUT_NOTE, ToolBody } from "../toolKinds";

/* The small note on a running command whose runtime sends no output until it ends. */

describe("The 'live output is not supported' note", () => {

    const command = "Executing 'npm test'";

    it("shows on a running command when the runtime sends no live output", () => {

        expect(renderToStaticMarkup(<ToolBody name={command} detail="npm test" noLiveOutput />)).toContain(NO_LIVE_OUTPUT_NOTE);
    });

    it("does not show once there is output to show", () => {

        expect(renderToStaticMarkup(<ToolBody name={command} detail="npm test" noLiveOutput live="building" />)).not.toContain(NO_LIVE_OUTPUT_NOTE);
        expect(renderToStaticMarkup(<ToolBody name={command} detail="npm test" output="done" />)).not.toContain(NO_LIVE_OUTPUT_NOTE);
    });

    it("does not show on a runtime that sends live output, or on a call that is not a command", () => {

        expect(renderToStaticMarkup(<ToolBody name={command} detail="npm test" />)).not.toContain(NO_LIVE_OUTPUT_NOTE);
        expect(renderToStaticMarkup(<ToolBody name="Reading app.js" detail="path=app.js" noLiveOutput />)).not.toContain(NO_LIVE_OUTPUT_NOTE);
    });

    it("is carried on the tool start's log line only when the runtime says no", () => {

        const start = { name: "tool_call", raw: undefined, kind: "tool.start" as const, tool: command };

        expect(describeEvent({ ...start, liveOutput: false })).toMatchObject({ liveOutput: false });
        expect(describeEvent({ ...start, liveOutput: true })).not.toHaveProperty("liveOutput");
        expect(describeEvent(start)).not.toHaveProperty("liveOutput");
    });
});
