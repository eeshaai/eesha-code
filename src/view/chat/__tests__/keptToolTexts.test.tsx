import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { toolText } from "../../../core/events/shortText";
import type { ToolArg } from "../../../core/models/run";
import { firstDrawn, turnsFrom, TURN_STEP } from "../../ChatView";
import type { LogEntry } from "../../templates/logEntry";
import { ToolBody, WatchedCommand } from "../toolKinds";

/**
 * An opened tool call shows a text of 10 lines or fewer whole. A longer
 * one shows its first 3 and last 3 lines, how many are left out, and a
 * button that opens all of it in the editor. And the thread draws only
 * the newest turns until asked for earlier ones.
 */

/** A text of `count` numbered lines: "line 1" to "line N". */
const numbered = (count: number): string => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");

const arg = (name: string, text: string): ToolArg => ({ name, text: toolText(text) });

const open = () => undefined;

/** The lines the code boxes of a drawn body show, in order, one string each. */
const codeLines = (html: string): string[] => [...html.matchAll(/<code class="ee-code-text">(.*?)<\/code>/g)].map(match => match[1]);

/** The line numbers the code boxes show, in order. */
const lineNumbers = (html: string): number[] => [...html.matchAll(/<span class="ee-code-lineno">(\d+)<\/span>/g)].map(match => Number(match[1]));

/** Lines `from` to `to` of a longer text: "line 101" to "line 150". */
const part = (from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`).join("\n");

describe("an opened call's output", () => {

    it("shows a short output whole, with no button", () => {

        const html = renderToStaticMarkup(<ToolBody name="Reading /a/app.js" args={[arg("file_path", "/a/app.js")]} returned={toolText(numbered(10))} onOpen={open} />);

        expect(html).toContain("line 10");
        expect(html).not.toContain("Open full output");
        expect(html).not.toContain("not shown here");
    });

    it("shows a long output's first and last 3 lines, how many are left out, and Open full output", () => {

        const html = renderToStaticMarkup(<ToolBody name="Reading /a/app.js" args={[arg("file_path", "/a/app.js")]} returned={toolText(numbered(40))} onOpen={open} />);

        expect(codeLines(html)).toEqual(["line 1", "line 2", "line 3", "line 38", "line 39", "line 40"]);
        expect(lineNumbers(html)).toEqual([1, 2, 3, 38, 39, 40]);
        expect(html).toContain("34 lines not shown here");
        expect(html).toContain("6 of 40 lines");
        expect(html).toContain("Open full output");
    });

    it("says only these lines were kept when there is nothing to open", () => {

        const html = renderToStaticMarkup(<ToolBody name="Reading /a/app.js" args={[arg("file_path", "/a/app.js")]} returned={toolText(numbered(40))} />);

        expect(html).toContain("only these were kept");
        expect(html).not.toContain("Open full output");
    });

    it("puts a finished command's output under its `$ command` line", () => {

        const html = renderToStaticMarkup(<ToolBody name="Executing 'npm test'" args={[arg("command", "npm test")]} returned={toolText(numbered(40))} onOpen={open} />);

        expect(codeLines(html).slice(0, 2)).toEqual(["$ npm test", "line 1"]);
        expect(html).toContain("Open full output");
    });

    it("gives a long output's `$ command` line a box of its own, so its lines keep their own numbers", () => {

        const html = renderToStaticMarkup(<ToolBody name="Executing 'npm test'" args={[arg("command", "npm test")]} returned={toolText(numbered(40))} onOpen={open} />);

        expect(codeLines(html)).toEqual(["$ npm test", "line 1", "line 2", "line 3", "line 38", "line 39", "line 40"]);
        expect(lineNumbers(html)).toEqual([1, 2, 3, 38, 39, 40]);
    });
});

describe("an opened call's input", () => {

    it("shows a long argument's first and last lines and Open full input, and a short one whole", () => {

        const html = renderToStaticMarkup(
            <ToolBody name="Writing /a/app.js" args={[arg("file_path", "/a/app.js"), arg("content", numbered(30))]} onOpen={open} />);

        expect(html).toContain("/a/app.js");
        expect(html).toContain("24 lines not shown here");
        expect(html).toContain("Open full input");
    });

    it("draws a long edit as a shortened diff with Open full diff", () => {

        const html = renderToStaticMarkup(
            <ToolBody
                name="Editing /a/app.js"
                args={[arg("file_path", "/a/app.js"), arg("old_string", "a"), arg("new_string", numbered(20))]}
                returned={toolText("ok")}
                onOpen={open} />);

        expect(html).toContain("Shortened - the old text has 1 lines, the new text 20.");
        expect(html).toContain("Open full diff");
    });

    it("draws a short edit with no note and no button", () => {

        const html = renderToStaticMarkup(
            <ToolBody name="Editing /a/app.js" args={[arg("file_path", "/a/app.js"), arg("old_string", "a"), arg("new_string", "b")]} onOpen={open} />);

        expect(html).not.toContain("Shortened");
        expect(html).not.toContain("Open full diff");
    });
});

describe("a running command", () => {

    it("shows only the last 3 lines of a long output, and Watch in drawer", () => {

        const html = renderToStaticMarkup(
            <ToolBody name="Executing 'npm run build'" args={[arg("command", "npm run build")]} running live={numbered(50)} onWatch={open} />);

        expect(codeLines(html)).toEqual(["$ npm run build", "line 48", "line 49", "line 50"]);
        expect(html).toContain("Earlier lines are not shown here");
        expect(html).toContain("Watch in drawer");
    });

    it("shows a short output whole", () => {

        const html = renderToStaticMarkup(
            <ToolBody name="Executing 'npm test'" args={[arg("command", "npm test")]} running live={numbered(4)} onWatch={open} />);

        expect(codeLines(html)).toEqual(["$ npm test", "line 1", "line 2", "line 3", "line 4"]);
        expect(html).not.toContain("not shown here");
    });

    it("numbers the last lines by where they sit in all it printed, when the front was cut", () => {

        const long = renderToStaticMarkup(
            <ToolBody name="Executing 'npm run build'" args={[arg("command", "npm run build")]} running live={part(101, 150)} liveCut={100} onWatch={open} />);

        expect(codeLines(long)).toEqual(["$ npm run build", "line 148", "line 149", "line 150"]);
        expect(lineNumbers(long)).toEqual([148, 149, 150]);

        // A few long lines are all that is left: still only the last ones, numbered.
        const few = renderToStaticMarkup(
            <ToolBody name="Executing 'npm run build'" args={[arg("command", "npm run build")]} running live={part(96, 100)} liveCut={95} onWatch={open} />);

        expect(codeLines(few)).toEqual(["$ npm run build", "line 98", "line 99", "line 100"]);
        expect(lineNumbers(few)).toEqual([98, 99, 100]);
        expect(few).toContain("Earlier lines are not shown here");
    });

    it("in the drawer: numbers a cut output by where it sits in all it printed", () => {

        const html = renderToStaticMarkup(<WatchedCommand subject="Run npm run build" running printed={part(101, 150)} printedCut={100} />);

        expect(lineNumbers(html).slice(0, 2)).toEqual([101, 102]);
        expect(lineNumbers(html).at(-1)).toBe(150);
    });

    it("in the drawer: all it printed while it runs, and Open full output once a long one ends", () => {

        const running = renderToStaticMarkup(<WatchedCommand subject="Run npm run build" running printed={numbered(50)} onStop={open} />);

        expect(codeLines(running)).toHaveLength(50);
        expect(running).toContain("Stop");

        const ended = renderToStaticMarkup(<WatchedCommand subject="Run npm run build" running={false} printed={numbered(50)} returned={toolText(numbered(900))} onOpen={open} />);

        expect(ended).toContain("Finished");
        expect(ended).toContain("Open full output");
        expect(ended).toContain("all 900 lines");
    });
});

describe("an older chat, saved before texts were kept like this", () => {

    it("still shows the call's one-line arguments and output", () => {

        const html = renderToStaticMarkup(<ToolBody name="Reading /a/app.js" detail="file_path=/a/app.js" output="first part..." />);

        expect(html).toContain("file_path");
        expect(html).toContain("first part...");
        expect(html).not.toContain("Open full");
    });
});

function entry(overrides: Partial<LogEntry> & { category: string; message: string }, index: number): LogEntry {

    return { id: `${index}`, at: index, level: "info", ...overrides };
}

describe("the thread's rows", () => {

    it("carry a call's kept arguments and what it returned", () => {

        const args = [arg("command", "npm test")];
        const returned = toolText(numbered(40));

        const turns = turnsFrom([
            entry({ category: "tool.start", message: "", tool: "Executing 'npm test'", callId: "c1", args }, 0),
            entry({ category: "tool.end", message: "", tool: "Executing 'npm test'", callId: "c1", ok: true, returned }, 1)
        ]);

        expect(turns[0]).toMatchObject({ shape: "tools", calls: [{ callId: "c1", args, outcome: { ok: true, returned } }] });
    });

    it("carry a running call's output and how many lines were cut from its front", () => {

        const turns = turnsFrom([
            entry({ category: "tool.start", message: "", tool: "Executing 'npm test'", callId: "c1" }, 0),
            entry({ category: "tool.output", message: part(101, 150), callId: "c1", linesCut: 100 }, 1)
        ]);

        expect(turns[0]).toMatchObject({ shape: "tools", calls: [{ callId: "c1", output: part(101, 150), outputCut: 100 }] });
    });

    /** A thread of `count` turns: each a message of yours and an answer. */
    const thread = (count: number) => turnsFrom(Array.from({ length: count }, (_, index) => [
        entry({ category: "prompt", message: `ask ${index + 1}` }, index * 2),
        entry({ category: "message", message: `answer ${index + 1}` }, index * 2 + 1)
    ]).flat());

    it("draw only the newest turns of a long chat, from one of your messages", () => {

        const turns = thread(30);
        const from = firstDrawn(turns, TURN_STEP);

        expect(turns.slice(from).filter(turn => turn.shape === "user")).toHaveLength(TURN_STEP);
        expect(turns[from]).toMatchObject({ shape: "user", text: "ask 11" });
    });

    it("draw all of a short chat", () => {

        expect(firstDrawn(thread(TURN_STEP), TURN_STEP)).toBe(0);
        expect(firstDrawn(thread(3), TURN_STEP)).toBe(0);
    });

    it("draw 20 more with each Show earlier turns", () => {

        const turns = thread(50);

        expect(turns[firstDrawn(turns, TURN_STEP * 2)]).toMatchObject({ text: "ask 11" });
        expect(firstDrawn(turns, TURN_STEP * 3)).toBe(0);
    });
});
