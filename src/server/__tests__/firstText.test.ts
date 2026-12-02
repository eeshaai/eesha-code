// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { firstTextFiles, firstTextMessage, firstTextValue } from "../../web/firstText";

describe("first message of a new session", () => {

    it("is sent when the start box's Send made the session", () => {

        expect(firstTextMessage(firstTextValue("c1", "hello", true), "c1")).toEqual({ type: "sendText", text: "hello" });
    });

    it("only goes in the message box otherwise", () => {

        expect(firstTextMessage(firstTextValue("c1", "hello", false), "c1")).toEqual({ type: "addText", text: "hello" });
    });

    it("goes in the message box when kept by an older page, with no send mark", () => {

        expect(firstTextMessage(JSON.stringify({ chatId: "c1", text: "hello" }), "c1")).toEqual({ type: "addText", text: "hello" });
    });

    it("is left alone on another session's page", () => {

        expect(firstTextMessage(firstTextValue("c1", "hello", true), "c2")).toBeUndefined();
    });

    it("is nothing when storage holds nothing or something broken", () => {

        expect(firstTextMessage(null, "c1")).toBeUndefined();
        expect(firstTextMessage("{not json", "c1")).toBeUndefined();
        expect(firstTextMessage(JSON.stringify({ chatId: "c1", text: 5, send: true }), "c1")).toBeUndefined();
    });
});

describe("files with the first message", () => {

    it("are kept with the text, for that session only", () => {

        const kept = firstTextValue("c1", "hello", false, ["D:/repo/.eesha/styles/a/style.yml", "D:/repo/.eesha/styles/grammar.md"]);

        expect(firstTextFiles(kept, "c1")).toEqual(["D:/repo/.eesha/styles/a/style.yml", "D:/repo/.eesha/styles/grammar.md"]);
        expect(firstTextFiles(kept, "c2")).toEqual([]);
        expect(firstTextMessage(kept, "c1")).toEqual({ type: "addText", text: "hello" });
    });

    it("are none when none were given, or storage holds something broken", () => {

        expect(firstTextFiles(firstTextValue("c1", "hello", false), "c1")).toEqual([]);
        expect(JSON.parse(firstTextValue("c1", "hello", false))).not.toHaveProperty("files");
        expect(firstTextFiles("{not json", "c1")).toEqual([]);
        expect(firstTextFiles(JSON.stringify({ chatId: "c1", text: "a", files: ["x", 5, ""] }), "c1")).toEqual(["x"]);
    });
});
