// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { writeStyleMessage } from "../../sdd/panel/writeStyle";
import { styleChanges, styleChatFrom, styleFolderLabel } from "../../web/widgets/styleChat";

describe("the style a chat writes, as the page keeps it", () => {

    it("reads back what was kept", () => {

        const style = { id: "team-flow", folder: "D:\\repo\\.eesha\\styles\\team-flow", workspace: "w1" };

        expect(styleChatFrom(JSON.stringify(style))).toEqual(style);
    });

    it("is nothing when nothing, or something broken, was kept", () => {

        expect(styleChatFrom(null)).toBeUndefined();
        expect(styleChatFrom("{not json")).toBeUndefined();
        expect(styleChatFrom(JSON.stringify({ id: "a", folder: "", workspace: "w1" }))).toBeUndefined();
        expect(styleChatFrom(JSON.stringify({ id: "a", folder: "f" }))).toBeUndefined();
    });
});

describe("the style's folder as the line over the chat shows it", () => {

    it("starts at the last .eesha folder, with forward slashes", () => {

        expect(styleFolderLabel("D:\\repo\\.eesha\\styles\\team-flow")).toBe(".eesha/styles/team-flow");
        expect(styleFolderLabel("C:/Users/sj/.eesha/styles/my-flow/")).toBe(".eesha/styles/my-flow");
    });

    it("is the whole path when there is no .eesha folder", () => {

        expect(styleFolderLabel("D:\\styles\\team-flow")).toBe("D:/styles/team-flow");
    });
});

describe("what a chat's turns changed in the style's folder", () => {

    const folder = "D:\\repo\\.eesha\\styles\\team-flow";

    it("counts only files inside the folder, whatever the slashes and case", () => {

        const files = [
            { path: "D:/repo/.eesha/styles/team-flow/style.yml", after: "s2" },
            { path: "D:/Repo/.eesha/styles/team-flow/instructions/risk.md", after: "s2" },
            { path: "D:/repo/.eesha/styles/team-flow-2/style.yml", after: "s2" },
            { path: "D:/repo/src/app.ts", after: "s2" }
        ];

        expect(styleChanges(files, folder).split("\n")).toEqual([
            "D:/Repo/.eesha/styles/team-flow/instructions/risk.md|s2",
            "D:/repo/.eesha/styles/team-flow/style.yml|s2"
        ]);
    });

    it("changes when a later turn changes the same file again, and is empty with nothing changed", () => {

        const first = styleChanges([{ path: "D:/repo/.eesha/styles/team-flow/style.yml", after: "s1" }], folder);
        const second = styleChanges([{ path: "D:/repo/.eesha/styles/team-flow/style.yml", after: "s2" }], folder);

        expect(first).not.toBe(second);
        expect(styleChanges([{ path: "D:/repo/src/app.ts", after: "s1" }], folder)).toBe("");
    });
});

describe("the message a style chat starts with", () => {

    it("names the folder, the ask, what to read, and to ask before writing", () => {

        expect(writeStyleMessage(".eesha/styles/team-flow/", "  Add a threat model.  ", true)).toBe([
            "Change the SDD style in .eesha/styles/team-flow/ so it does this:",
            "",
            "Add a threat model.",
            "",
            "Read these first: style.yml in that folder, the style rules in sdd-style.schema.json, grammar.md, and every file under instructions/ and prompts/ in that folder.",
            "",
            "Ask me your questions first, as a numbered list. Write nothing until I answer.",
            "Write only inside .eesha/styles/team-flow/. Keep the folder's name and the id: line in style.yml the same."
        ].join("\n"));
    });

    it("leaves the rules file out when it was not copied", () => {

        expect(writeStyleMessage("a/", "x", false)).not.toContain("sdd-style.schema.json");
    });
});
