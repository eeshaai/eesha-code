/*
 * A ````steps fence: things the person must do by hand, one after the
 * other. The AI writes it like this (four backticks, so a command block
 * inside a step does not close it):
 *
 *     ````steps Set up the box
 *     Some words before the first step (optional).
 *     ## Install Vagrant
 *     Any markdown: text, lists, command blocks.
 *     ## Start the box
 *     ...
 *     ````
 *
 * The text after `steps` on the fence line is the card's title. Each
 * `## ` line starts a step and is its title. A `## ` line inside a
 * code block in a step is code, not a new step.
 */

export interface Step {

    title: string;

    /** The step's markdown, without its `## ` line. */
    body: string;
}

export interface StepList {

    title: string;

    /** Markdown before the first step. Empty when there is none. */
    intro: string;

    steps: Step[];
}

/** The fence language that makes a steps card. */
export const STEPS_FENCE = "steps";

const STEP_LINE = /^##[ \t]+(.+?)[ \t#]*$/;

/** An opening or closing code fence line: its marker (three or more ` or ~). */
const FENCE_LINE = /^[ \t]{0,3}(`{3,}|~{3,})/;

/** The steps a steps fence holds, from the fence's text and the text after `steps` on its first line. */
export function parseSteps(text: string, meta?: string): StepList {

    const intro: string[] = [];
    const steps: { title: string; lines: string[] }[] = [];

    // The marker of the code block a line is inside, if it is inside one.
    let openFence: string | undefined;

    for (const line of text.split(/\r?\n/)) {

        const fence = FENCE_LINE.exec(line)?.[1];

        if (fence) {

            // A closing fence uses the same character, at least as many times.
            if (!openFence)
                openFence = fence;
            else if (fence[0] === openFence[0] && fence.length >= openFence.length)
                openFence = undefined;
        }

        const step = openFence || fence ? undefined : STEP_LINE.exec(line);

        if (step)
            steps.push({ title: step[1].trim(), lines: [] });
        else
            (steps.length ? steps[steps.length - 1].lines : intro).push(line);
    }

    return {
        title: meta?.trim() || "Steps",
        intro: intro.join("\n").trim(),
        steps: steps.map(step => ({ title: step.title, body: step.lines.join("\n").trim() }))
    };
}

/**
 * A short, stable name for a steps fence's text - the key its ticks are
 * saved under. The same text gives the same name on every load.
 */
export function stepsHash(text: string): string {

    // FNV-1a, 32 bits: enough to tell one chat's step lists apart.
    let hash = 0x811c9dc5;

    for (let index = 0; index < text.length; index++) {

        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }

    return (hash >>> 0).toString(36);
}
