import { describe, expect, it } from "vitest";
import { closeOpenFence } from "../markdown/liveText";

describe("closeOpenFence", () => {

    it("leaves text with no fence alone", () => {
        expect(closeOpenFence("Hello **there**")).toBe("Hello **there**");
    });

    it("leaves a closed fence alone", () => {
        const text = "```ts\nconst a = 1;\n```\nafter";
        expect(closeOpenFence(text)).toBe(text);
    });

    it("closes a fence that is still open", () => {
        expect(closeOpenFence("Look:\n```ts\nconst a")).toBe("Look:\n```ts\nconst a\n```");
    });

    it("uses the opener's mark and size", () => {
        expect(closeOpenFence("~~~~\ncode\n")).toBe("~~~~\ncode\n~~~~");
    });

    it("does not take a shorter run as the closer", () => {
        expect(closeOpenFence("````\n```\nstill code")).toBe("````\n```\nstill code\n````");
    });

    it("closes the second fence when the first is closed", () => {
        expect(closeOpenFence("```\na\n```\n```py\nb")).toBe("```\na\n```\n```py\nb\n```");
    });
});
