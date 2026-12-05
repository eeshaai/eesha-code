import { useEffect, useMemo, useState } from "react";

import { type ChangePeekAction, type CodeDiffAction, type CodeDiffChange, codeDiffChanges, type EditorDiffText } from "../view/ui";
import { spaceOnlyLines } from "../view/diff/lineDiff";
import { diffStamp, type PickedLines } from "../view/diff/partApply";
import type { GitAction, GitDiffAsk } from "../server/protocol";
import { stepChange } from "./diffTabs";

export { LayoutSwitch } from "./diffParts/LayoutSwitch";
export { SpaceSwitch } from "./diffParts/SpaceSwitch";
export { ChangeArrows } from "./diffParts/ChangeArrows";
export { DiffNav } from "./diffParts/DiffNav";

/*
 * What every diff tab's head shares - the arrows to the previous and next
 * change with "1 of 3", the switch that hides changes that are only
 * spaces, Side by side / Inline - and the buttons on each change of a
 * diff: Stage block, Revert block, Unstage block, and the AI diff's
 * Revert block. The library draws them; this file says what each does.
 */

/** Why a button that changes files is off. */
export const AGENT_WORKS = "The agent is working: git steps wait until it stops.";
export const STEP_RUNS = "A git step is still running.";

/** The two texts of a diff, as the server or the chat sends them. */
export interface DiffSides {

    before?: string;

    after: string;

    binary?: boolean;

    tooLarge?: boolean;
}

/** A change picked by the arrows or a click. A new `at` scrolls to it; a click keeps the old `at`, so the diff stays where it is. */
export interface ChangeFocus {

    index: number;

    at: number;
}

/**
 * Which change of a diff is picked, and how the arrows and a click move
 * it. `reset`: a new value forgets the pick (the tab shows another diff).
 */
export function useChangeFocus(count: number, reset?: unknown): { focus?: ChangeFocus; step(by: 1 | -1): void; pick(index: number): void } {

    const [focus, setFocus] = useState<ChangeFocus | undefined>();

    useEffect(() => setFocus(undefined), [reset]);

    // A diff with fewer changes now (read again, or spaces hidden): its pick may be gone.
    const shown = focus && focus.index < count ? focus : undefined;

    return {
        focus: shown,
        step: by => setFocus(now => {

            const index = stepChange(now?.index, count, by);

            return index === undefined ? undefined : { index, at: Date.now() };
        }),
        pick: index => setFocus(now => ({ index, at: now?.at ?? 0 }))
    };
}

/** How many changes a diff shows - the "m" of "n of m". */
export function useChangeCount(diff: EditorDiffText | undefined): number {

    return useMemo(() => diff && !diff.binary && !diff.tooLarge ? codeDiffChanges(diff.sections).length : 0, [diff]);
}

/** How many lines differ only in spaces - worked out only while they are hidden. */
export function useSpaceOnly(sides: DiffSides | undefined, on: boolean): number {

    return useMemo(
        () => on && sides && !sides.binary && !sides.tooLarge ? spaceOnlyLines(sides.before ?? "", sides.after) : 0,
        [sides, on]);
}

/** What the change buttons need from their tab. */
export interface BlockHow {

    /** Why the buttons are off: the agent works, or a step runs. Nothing: they are on. */
    off?: string;

    /** Runs a git action in the tab's repository. */
    run(action: GitAction): void;

    /** Asks first, then runs `run` on yes. */
    confirm(text: string, action: string, run: () => void): void;
}

/**
 * Runs a tab's git actions, one at a time. `off` says why its buttons are
 * off: the agent works, or a step of this tab runs. `after`: called when a
 * step is done, whether it worked or not - to read the diff again.
 */
export function useGitRun(root: string | undefined, running: boolean, gitAction: (root: string, action: GitAction) => Promise<boolean>, after?: () => void): { off?: string; run(action: GitAction): Promise<boolean> } {

    const [busy, setBusy] = useState(false);

    return {
        off: running ? AGENT_WORKS : busy ? STEP_RUNS : undefined,
        run: async action => {

            if (!root)
                return false;

            setBusy(true);

            try {

                return await gitAction(root, action);

            } finally {

                setBusy(false);
                after?.();
            }
        }
    };
}

const lineCount = (count: number) => count === 1 ? "1 line" : `${count} lines`;

const REVERT_QUESTION = "Put these lines back as they are in the staged copy? Your change to them is lost.";
const UNDO_AGENT_QUESTION = "Put these lines back as they were before the agent's turns?";

/** The `disabled` and `title` of a button that may be off. */
const offProps = (off: string | undefined) => off ? { disabled: true, title: off } : {};

/**
 * The buttons on each change of a git diff: Stage block and Revert block
 * (it asks first) on the Changes diff, Unstage block on the Staged diff.
 * None on any other diff, on a renamed file's Staged diff, or on a file
 * that is not text. `ignoreSpace`: as the diff was drawn, so the server
 * finds the same lines. `stamp` tells the server which texts were drawn.
 */
export function gitBlockActions(ask: GitDiffAsk, diff: DiffSides | undefined, ignoreSpace: boolean, how: BlockHow): ((change: CodeDiffChange) => readonly CodeDiffAction[]) | undefined {

    if (!diff || diff.binary || diff.tooLarge || (ask.side !== "changes" && ask.side !== "staged") || (ask.side === "staged" && ask.from))
        return undefined;

    const stamp = diffStamp(diff.before, diff.after);
    const part = (kind: "stagePart" | "unstagePart" | "revertPart", picked: PickedLines): GitAction =>
        ({ kind, path: ask.path, picked, ...(ignoreSpace ? { ignoreSpace: true } : {}), stamp });

    const actions: CodeDiffAction[] = ask.side === "changes"
        ? [
            {
                id: "stage", label: "Stage block", pickedLabel: count => `Stage ${lineCount(count)}`, icon: "add", tone: "primary", ...offProps(how.off),
                onSelect: picked => how.run(part("stagePart", picked))
            },
            {
                id: "revert", label: "Revert block", pickedLabel: count => `Revert ${lineCount(count)}`, icon: "undo", tone: "plain", ...offProps(how.off),
                onSelect: picked => how.confirm(REVERT_QUESTION, "Revert", () => how.run(part("revertPart", picked)))
            }
        ]
        : [
            {
                id: "unstage", label: "Unstage block", pickedLabel: count => `Unstage ${lineCount(count)}`, icon: "remove", tone: "plain", ...offProps(how.off),
                onSelect: picked => how.run(part("unstagePart", picked))
            }
        ];

    return () => actions;
}

/**
 * The AI diff's button on each change: Revert block, in the AI colour. It
 * asks first, then puts those lines back as they were before the agent's
 * turns. `undo` gets the lines and the stamp of the two texts drawn.
 */
export function agentBlockActions(diff: DiffSides | undefined, off: string | undefined, confirm: BlockHow["confirm"], undo: (picked: PickedLines, stamp: string) => void): ((change: CodeDiffChange) => readonly CodeDiffAction[]) | undefined {

    if (!diff || diff.binary || diff.tooLarge)
        return undefined;

    const stamp = diffStamp(diff.before, diff.after);
    const actions: CodeDiffAction[] = [{
        id: "undo", label: "Revert block", pickedLabel: count => `Revert ${lineCount(count)}`, icon: "undo", tone: "ai",
        ...off ? { disabled: true, title: off } : { title: "Revert this block: put back the lines from before the agent's turns" },
        onSelect: picked => confirm(UNDO_AGENT_QUESTION, "Revert", () => undo(picked, stamp))
    }];

    return () => actions;
}

/** The buttons of the small diff under a line, from the git diff's block buttons: each acts on the whole change. */
export function peekActions(blockActions: ((change: CodeDiffChange) => readonly CodeDiffAction[]) | undefined, change: CodeDiffChange): ChangePeekAction[] {

    return (blockActions?.(change) ?? []).map(action => ({
        label: action.label,
        icon: action.icon,
        tone: action.tone === "primary" ? "primary" : "plain",
        ...(action.disabled ? { disabled: true } : {}),
        ...(action.title ? { title: action.title } : {}),
        onSelect: () => action.onSelect({ removed: [...change.removed], added: [...change.added] })
    }));
}
