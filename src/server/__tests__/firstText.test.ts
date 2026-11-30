// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { firstTextMessage, firstTextValue } from "../../web/firstText";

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
