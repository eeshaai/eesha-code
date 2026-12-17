import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { COMPACTED_KIND } from "../../../shared/chatMessages";
import ChatView, { contextPanel } from "../../ChatView";
import type { LogEntry } from "../../templates/logEntry";

/**
 * A compact that could not make room without a model call leaves a line
 * with a "Summarise instead" button. The button is there only while it
 * still fits: the line is the thread's last row and nothing runs.
 */

const BUTTON = "Summarise instead (costs credits)";

const entry = (category: string, message: string, more: Partial<LogEntry> = {}): LogEntry =>
    ({ id: `${category}-${message}`, timestamp: new Date(0).toISOString(), level: "info", category, message, ...more }) as LogEntry;

const tooLittle = entry(COMPACTED_KIND, "Not compacted. Too little.", { ok: false, offerSummary: true });

const draw = (entries: LogEntry[], more: Partial<React.ComponentProps<typeof ChatView>> = {}): string =>
    renderToStaticMarkup(<ChatView entries={entries} onCompact={() => undefined} {...more} />);

describe("Summarise instead", () => {

    it("is under a compact that freed too little", () => {

        expect(draw([tooLittle])).toContain(BUTTON);
    });

    it("is not there once something follows the line, while a turn or a compact runs, or on a compact that worked", () => {

        expect(draw([tooLittle, entry("prompt", "go on")])).not.toContain(BUTTON);
        expect(draw([tooLittle], { running: true })).not.toContain(BUTTON);
        expect(draw([tooLittle], { compacting: true })).not.toContain(BUTTON);
        expect(draw([tooLittle], { onCompact: undefined })).not.toContain(BUTTON);
        expect(draw([entry(COMPACTED_KIND, "Freed 38% of the context.", { ok: true })])).not.toContain(BUTTON);
    });
});

describe("the Compact button's tooltip", () => {

    const panel = (more: object) => renderToStaticMarkup(
        <>{contextPanel({ used: 60, size: 100, percentOnly: true, compactable: true, ...more }, { onCompact: () => undefined, busy: false })}</>);

    it("says what the runtime does: a cut that costs nothing, or a summary that costs credits", () => {

        expect(panel({ compactCutsFirst: true })).toContain("Cuts the output of old tool calls.");
        expect(panel({})).toContain("Uses a model call, so it costs credits.");
    });
});
