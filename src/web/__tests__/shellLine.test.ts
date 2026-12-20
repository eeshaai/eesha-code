import { describe, expect, it } from "vitest";

import { shellLine, TYPED_PART } from "../shellTab/shellLine";

const settled = () => new Promise(resolve => setTimeout(resolve, 5));

describe("what goes from the terminal to the shell", () => {

    it("sends one request at a time, and what was typed meanwhile together in the next", async () => {

        const sent: string[] = [];
        const answers: (() => void)[] = [];

        const line = shellLine({
            type: text => { sent.push(text); return new Promise(resolve => answers.push(() => resolve({}))); },
            size: async () => ({}),
            problem: () => undefined
        });

        line.type("a");
        line.type("b");
        line.type("c");

        expect(sent).toEqual(["a"]);

        answers[0]!();
        await settled();

        expect(sent).toEqual(["a", "bc"]);
    });

    it("sends a long paste in parts, in order", async () => {

        const sent: string[] = [];
        const line = shellLine({ type: async text => { sent.push(text); return {}; }, size: async () => ({}), problem: () => undefined });
        const paste = "x".repeat(TYPED_PART) + "end";

        line.type(paste);
        await settled();

        expect(sent.length).toBe(2);
        expect(sent.join("")).toBe(paste);
    });

    it("drops what it could not send, and says so", async () => {

        const sent: string[] = [];
        const problems: string[] = [];
        let up = false;

        const line = shellLine({
            type: async text => { if (!up) throw new Error("gone"); sent.push(text); return {}; },
            size: async () => ({}),
            problem: text => problems.push(text)
        });

        line.type("rm old\r");
        await settled();

        up = true;
        line.type("ls\r");
        await settled();

        expect(sent).toEqual(["ls\r"]);
        expect(problems.length).toBe(1);
    });
});
