import { describe, expect, it, vi } from "vitest";

import type { GitAction } from "../../server/protocol";
import { diffStamp } from "../../view/diff/partApply";
import { AGENT_WORKS, agentBlockActions, gitBlockActions, peekActions } from "../diffParts";

/*
 * The buttons on each change of a diff: which ones a diff gets, what they
 * send to git, and that the ones that lose work ask first.
 */

const change = { index: 0, removed: [2], added: [2, 3] };
const picked = { removed: [2], added: [3] };
const diff = { before: "a\nb\n", after: "a\nB\nC\n" };

/** A tab's run and confirm, as spies. `confirm` says yes at once. */
function tab(off?: string) {

    const run = vi.fn<(action: GitAction) => void>();
    const confirm = vi.fn((_text: string, _action: string, yes: () => void) => yes());

    return { how: { ...(off ? { off } : {}), run, confirm }, run, confirm };
}

describe("a git diff's block buttons", () => {

    it("are Stage block and Revert block on the Changes diff", () => {

        const { how, run, confirm } = tab();
        const actions = gitBlockActions({ side: "changes", path: "src/a.ts" }, diff, true, how)!(change);

        expect(actions.map(action => [action.id, action.label, action.tone])).toEqual([["stage", "Stage block", "primary"], ["revert", "Revert block", "plain"]]);
        expect(actions[0].pickedLabel?.(1)).toBe("Stage 1 line");
        expect(actions[1].pickedLabel?.(3)).toBe("Revert 3 lines");

        actions[0].onSelect(picked);

        expect(run).toHaveBeenLastCalledWith({ kind: "stagePart", path: "src/a.ts", picked, ignoreSpace: true, stamp: diffStamp(diff.before, diff.after) });
        expect(confirm).not.toHaveBeenCalled();

        // Revert asks first.
        actions[1].onSelect(picked);

        expect(confirm).toHaveBeenCalledWith("Put these lines back as they are in the staged copy? Your change to them is lost.", "Revert", expect.any(Function));
        expect(run).toHaveBeenLastCalledWith({ kind: "revertPart", path: "src/a.ts", picked, ignoreSpace: true, stamp: diffStamp(diff.before, diff.after) });
    });

    it("are Unstage block on the Staged diff, with no ignoreSpace when spaces show", () => {

        const { how, run } = tab();
        const actions = gitBlockActions({ side: "staged", path: "a.ts" }, diff, false, how)!(change);

        expect(actions.map(action => action.label)).toEqual(["Unstage block"]);

        actions[0].onSelect(picked);

        expect(run).toHaveBeenLastCalledWith({ kind: "unstagePart", path: "a.ts", picked, stamp: diffStamp(diff.before, diff.after) });
    });

    it("are none on a commit, a conflict, a renamed staged file, or a file that is not text", () => {

        const { how } = tab();

        expect(gitBlockActions({ side: "commit", path: "a.ts", commit: "abc" }, diff, false, how)).toBeUndefined();
        expect(gitBlockActions({ side: "conflict", path: "a.ts" }, diff, false, how)).toBeUndefined();
        expect(gitBlockActions({ side: "staged", path: "b.ts", from: "a.ts" }, diff, false, how)).toBeUndefined();
        expect(gitBlockActions({ side: "changes", path: "a.png" }, { after: "", binary: true }, false, how)).toBeUndefined();
        expect(gitBlockActions({ side: "changes", path: "a.ts" }, undefined, false, how)).toBeUndefined();
    });

    it("are off, with the reason, while the agent works", () => {

        const { how } = tab(AGENT_WORKS);
        const actions = gitBlockActions({ side: "changes", path: "a.ts" }, diff, false, how)!(change);

        expect(actions.every(action => action.disabled && action.title === AGENT_WORKS)).toBe(true);
    });
});

describe("the AI diff's block button", () => {

    it("is a purple Revert block that asks first, then sends the lines and the stamp", () => {

        const undo = vi.fn();
        const confirm = vi.fn((_text: string, _action: string, yes: () => void) => yes());
        const actions = agentBlockActions(diff, undefined, confirm, undo)!(change);

        expect(actions.map(action => [action.label, action.tone, action.disabled])).toEqual([["Revert block", "ai", undefined]]);

        actions[0].onSelect(picked);

        expect(confirm).toHaveBeenCalledWith("Put these lines back as they were before the agent's turns?", "Revert", expect.any(Function));
        expect(undo).toHaveBeenCalledWith(picked, diffStamp(diff.before, diff.after));
    });

    it("is off while the agent works, and missing for a file that is not text", () => {

        const actions = agentBlockActions(diff, "busy", vi.fn(), vi.fn())!(change);

        expect(actions[0]).toMatchObject({ disabled: true, title: "busy" });
        expect(agentBlockActions({ after: "", tooLarge: true }, undefined, vi.fn(), vi.fn())).toBeUndefined();
    });
});

describe("the small diff's buttons", () => {

    it("act on the whole change", () => {

        const { how, run } = tab();
        const actions = peekActions(gitBlockActions({ side: "changes", path: "a.ts" }, diff, false, how), change);

        expect(actions.map(action => [action.label, action.tone])).toEqual([["Stage block", "primary"], ["Revert block", "plain"]]);

        actions[0].onSelect();

        expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "stagePart", picked: { removed: [2], added: [2, 3] } }));
    });

    it("are none when the diff has no block buttons", () => {

        expect(peekActions(undefined, change)).toEqual([]);
    });
});
