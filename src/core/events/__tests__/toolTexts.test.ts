import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";

import type { LogLine } from "../../models/run";
import { EventWriter } from "../EventWriter";
import { parseEvents } from "../runEvents";
import { keptLines } from "../shortText";
import { copyToolTexts, keepToolTexts, readToolText, removeToolTexts, toolText, toolTextFile, toolTextsFolder } from "../toolTexts";

/**
 * A tool call's whole texts: the chat's file keeps a short text whole and
 * only the first and last 3 lines of a long one; the long one is written
 * whole to a file beside the chat's file, and read back from there.
 */

const made: string[] = [];

function chatFile(): string {

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eesha-tooltexts-"));

    made.push(dir);

    return path.join(dir, "chats", "chat-1.jsonl");
}

afterEach(() => {

    for (const dir of made.splice(0))
        fs.rmSync(dir, { recursive: true, force: true });
});

/** A text of `count` numbered lines: "line 1" to "line N". */
const numbered = (count: number): string => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");

const start = (meta: Partial<LogLine>): LogLine => ({ ownerId: "chat", at: 1, stream: "system", text: "Run npm test", kind: "tool.start", ...meta });

describe("the short form of a text", () => {

    it("keeps a text of 10 lines or fewer whole", () => {

        expect(toolText(numbered(10))).toEqual({ head: numbered(10), lines: 10 });
        expect(toolText("")).toEqual({ head: "", lines: 0 });
    });

    it("keeps the first 3 and last 3 lines of a longer one, and how many lines it had", () => {

        expect(toolText(numbered(11))).toEqual({ head: "line 1\nline 2\nline 3", tail: "line 9\nline 10\nline 11", lines: 11 });
        expect(keptLines(toolText(numbered(40)))).toBe(6);
    });

    it("does not count one line ending at the very end as a line, and reads Windows line endings", () => {

        expect(toolText("a\r\nb\r\n")).toEqual({ head: "a\nb", lines: 2 });
    });
});

describe("keeping a tool call's texts", () => {

    it("leaves a line with no whole texts as it is", () => {

        const line = start({ callId: "c1", detail: "command=npm test" });

        expect(keepToolTexts(line, chatFile())).toBe(line);
    });

    it("keeps short texts in the line only, and writes no file", () => {

        const file = chatFile();
        const kept = keepToolTexts(start({ callId: "c1", wholeInput: { command: "npm test", timeout: 5 } }), file);

        expect(kept).not.toHaveProperty("wholeInput");
        expect(kept.args).toEqual([
            { name: "command", text: { head: "npm test", lines: 1 } },
            { name: "timeout", text: { head: "5", lines: 1 } }
        ]);
        expect(fs.existsSync(toolTextsFolder(file))).toBe(false);
    });

    it("writes a long output whole to its own file, and keeps its first and last lines in the line", () => {

        const file = chatFile();
        const kept = keepToolTexts({ ...start({ callId: "c1" }), kind: "tool.end", wholeOutput: numbered(40) }, file);

        expect(kept).not.toHaveProperty("wholeOutput");
        expect(kept.returned).toEqual({ head: "line 1\nline 2\nline 3", tail: "line 38\nline 39\nline 40", lines: 40 });
        expect(readToolText(file, "c1", "output")).toBe(numbered(40));
    });

    it("writes the whole input when one argument is long, and reads back one argument of it", () => {

        const file = chatFile();
        const kept = keepToolTexts(start({ callId: "c2", wholeInput: { file_path: "/a/app.js", content: numbered(30) } }), file);

        expect(kept.args?.find(arg => arg.name === "content")?.text.lines).toBe(30);
        expect(readToolText(file, "c2", "input", "content")).toBe(numbered(30));
        expect(readToolText(file, "c2", "input", "file_path")).toBe("/a/app.js");
        expect(readToolText(file, "c2", "input", "nothing")).toBeUndefined();
    });

    it("keeps an input that is not a set of named arguments as one argument named input", () => {

        const file = chatFile();
        const kept = keepToolTexts(start({ callId: "c3", wholeInput: numbered(12) }), file);

        expect(kept.args?.map(arg => arg.name)).toEqual(["input"]);
        expect(readToolText(file, "c3", "input", "input")).toBe(numbered(12));
    });

    it("writes nothing for a call with no id: there is no name for its file", () => {

        const file = chatFile();
        const kept = keepToolTexts({ ...start({}), kind: "tool.end", wholeOutput: numbered(40) }, file);

        expect(kept.returned?.lines).toBe(40);
        expect(fs.existsSync(toolTextsFolder(file))).toBe(false);
    });

    it("keeps the line when its file cannot be written, and says why", () => {

        const file = chatFile();
        const heard: unknown[] = [];

        // A file where the folder must go: the folder cannot be made.
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(toolTextsFolder(file), "in the way");

        const kept = keepToolTexts({ ...start({ callId: "c1" }), kind: "tool.end", wholeOutput: numbered(40) }, file, error => heard.push(error));

        expect(kept.returned?.lines).toBe(40);
        expect(heard).toHaveLength(1);
    });

    it("makes a call id safe as a file name", () => {

        const file = chatFile();

        expect(path.dirname(toolTextFile(file, "../../etc/passwd", "output"))).toBe(toolTextsFolder(file));
    });

    it("says nothing for a text that was never written", () => {

        expect(readToolText(chatFile(), "missing", "output")).toBeUndefined();
    });

    it("copies a chat's texts to another chat, and removes them with the chat", () => {

        const file = chatFile();
        const copy = path.join(path.dirname(file), "chat-2.jsonl");

        keepToolTexts({ ...start({ callId: "c1" }), kind: "tool.end", wholeOutput: numbered(40) }, file);
        copyToolTexts(file, copy);

        expect(readToolText(copy, "c1", "output")).toBe(numbered(40));

        removeToolTexts(file);

        expect(fs.existsSync(toolTextsFolder(file))).toBe(false);
        expect(readToolText(copy, "c1", "output")).toBe(numbered(40));
    });
});

describe("the events file and a tool call's texts", () => {

    it("saves the short form and hands it back, so the page draws what a reopen draws", () => {

        const file = chatFile();
        const writer = new EventWriter(file, "chat-1");

        const kept = writer.log({ ...start({ callId: "c1" }), kind: "tool.end", wholeOutput: numbered(40) });

        const saved = parseEvents(fs.readFileSync(file, "utf8")).find(event => event.kind === "tool.end");

        expect(kept.returned?.lines).toBe(40);
        expect(saved).not.toHaveProperty("wholeOutput");
        expect(saved).toMatchObject({ returned: kept.returned });
        expect(writer.file).toBe(file);
    });
});
