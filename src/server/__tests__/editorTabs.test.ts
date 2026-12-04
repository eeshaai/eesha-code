// First: stops this file if the home folder is the real one - see homeGuard.ts.
import "./homeGuard";

import { describe, expect, it } from "vitest";

import { closeTab, keepTab, NO_TABS, openTab, showTab, tabId, TabsState, TabWhat, toolTabTitle } from "../../web/editorTabs";

/*
 * The tabs Files, Git and Changed files share: the preview tab, keeping,
 * closing, and what is kept per chat.
 */

const file = (path: string) => ({ title: path, tip: path, what: { kind: "file", path } as TabWhat });

const ids = (state: TabsState) => state.tabs.map(tab => `${tab.title}${tab.preview ? "*" : ""}`);

describe("opening tabs", () => {

    it("puts a one-click open in the preview tab, and the next one-click open replaces it there", () => {

        let state = openTab(NO_TABS, file("a.ts"), false);

        expect(ids(state)).toEqual(["a.ts*"]);

        state = openTab(state, file("b.ts"), false);

        expect(ids(state)).toEqual(["b.ts*"]);
        expect(state.active).toBe("file:b.ts");
    });

    it("keeps a tab on a double-click or a keep, so the next preview goes after it", () => {

        let state = openTab(NO_TABS, file("a.ts"), false);

        state = keepTab(state, "file:a.ts");
        state = openTab(state, file("b.ts"), false);

        expect(ids(state)).toEqual(["a.ts", "b.ts*"]);

        // Opened kept straight away: a new ordinary tab, the preview stays.
        state = openTab(showTab(state, "file:a.ts"), file("c.ts"), true);

        expect(ids(state)).toEqual(["a.ts", "c.ts", "b.ts*"]);
    });

    it("shows a tab already open instead of opening it twice, keeping it when asked", () => {

        let state = openTab(NO_TABS, file("a.ts"), true);

        state = openTab(state, file("b.ts"), false);
        state = openTab(state, file("a.ts"), false);

        expect(ids(state)).toEqual(["a.ts", "b.ts*"]);
        expect(state.active).toBe("file:a.ts");

        state = openTab(state, file("b.ts"), true);

        expect(ids(state)).toEqual(["a.ts", "b.ts"]);
    });

    it("gives a git diff one tab per side, and a turn's diff its new text", () => {

        const staged = { title: "a.ts", tip: "", what: { kind: "git", root: "/r", ask: { side: "staged", path: "a.ts" } } as TabWhat };
        const changes = { title: "a.ts", tip: "", what: { kind: "git", root: "/r", ask: { side: "changes", path: "a.ts" } } as TabWhat };

        let state = openTab(openTab(NO_TABS, staged, true), changes, true);

        expect(state.tabs).toHaveLength(2);

        const turn = (after: string) => ({ title: "x.ts", tip: "", what: { kind: "turn", diff: { path: "x.ts", after, turn: true } } as TabWhat });

        state = openTab(openTab(NO_TABS, turn("one"), true), turn("two"), false);

        expect(state.tabs).toHaveLength(1);
        expect(state.tabs[0].what).toMatchObject({ diff: { after: "two" } });
    });
});

describe("closing tabs", () => {

    const three = [file("a.ts"), file("b.ts"), file("c.ts")].reduce<TabsState>((state, one) => openTab(state, one, true), NO_TABS);

    it("shows the tab to the right of the one closed, or the one to its left at the end", () => {

        expect(closeTab(showTab(three, "file:b.ts"), "file:b.ts").active).toBe("file:c.ts");
        expect(closeTab(three, "file:c.ts").active).toBe("file:b.ts");
    });

    it("leaves the tab that shows when another closes, and none when the last closes", () => {

        expect(closeTab(three, "file:a.ts").active).toBe("file:c.ts");
        expect(closeTab(openTab(NO_TABS, file("a.ts"), true), "file:a.ts")).toEqual({ tabs: [] });
    });
});

describe("a tool call's text as a tab", () => {

    const tool = (ask: Extract<TabWhat, { kind: "tool" }>["ask"]): TabWhat => ({ kind: "tool", chatId: "chat-1", callId: "c1", ask, subject: "Run npm test" });

    it("is one tab per text of one call: its output, each argument, its diff", () => {

        const ids = [
            tabId(tool({ part: "output" })),
            tabId(tool({ part: "input", arg: "command" })),
            tabId(tool({ part: "input", arg: "content" })),
            tabId(tool({ part: "diff", before: "old_string", after: "new_string" }))
        ];

        expect(new Set(ids).size).toBe(4);
        expect(tabId(tool({ part: "output" }))).not.toBe(tabId({ ...tool({ part: "output" }), callId: "c2" } as TabWhat));
    });

    it("is named by what it shows, then the call", () => {

        expect(toolTabTitle({ part: "output" }, "Run npm test")).toBe("Output: Run npm test");
        expect(toolTabTitle({ part: "input", arg: "content" }, "Write app.js")).toBe("content: Write app.js");
        expect(toolTabTitle({ part: "diff", before: "old_string", after: "new_string" }, "Edit app.js")).toBe("Diff: Edit app.js");
    });

    it("names only the file of a call on a file, and keeps the whole path for the hover text", () => {

        const edit = { part: "diff", before: "old_string", after: "new_string" } as const;

        expect(toolTabTitle(edit, "Edit C:\\work\\src\\app.js")).toBe("Diff: Edit app.js");
        expect(toolTabTitle(edit, "Edit /home/me/src/app.js")).toBe("Diff: Edit app.js");
        expect(toolTabTitle(edit, "Edit C:\\work\\src\\app.js", true)).toBe("Diff: Edit C:\\work\\src\\app.js");
        expect(toolTabTitle({ part: "output" }, "Run ls src/x")).toBe("Output: Run ls src/x");
    });
});
