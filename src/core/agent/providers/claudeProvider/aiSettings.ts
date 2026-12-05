import { ModelChoice } from "../../AgentProvider";

import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";

/*
 * Claude's models, modes and efforts, as the pickers show them.
 */

/**
 * The picker's rows from the CLI's model list, each saved under the
 * exact model it runs (`claude-sonnet-5-5`), never under a short name.
 *
 * The CLI lists short names (`default`, `opus`, `sonnet`) beside exact
 * ids. A short name moves to a newer model when one comes out, and the
 * list is only fetched again on the refresh button - so a saved row
 * named "Sonnet 5" would go on running Sonnet 5.5. Each row carries the
 * exact id it stands for (`resolvedModel`), and that id is what is
 * kept: what the picker shows is then what runs.
 *
 * Rows that run the same model become one, where the first of them
 * stood, so `default` and `opus` are a single "Opus 5.5" row at the
 * top. Its name is the model's, not "Default (recommended)". The short
 * names go in `aliases`, so a pick or setting that names one still
 * finds its row. A CLI too old to send `resolvedModel` gives the short
 * names as they are.
 */
export function claudeModelChoices(rows: ModelInfo[]): ModelChoice[] {

    const choices: ModelChoice[] = [];

    // The `default` row, by the exact id it runs - its name says
    // "Default", not which model, so the model's own row names it.
    const unnamed = new Set<string>();

    for (const row of rows) {

        const id = row.resolvedModel?.trim() || row.value;
        const alias = row.value !== id ? row.value : undefined;
        const kept = choices.find(choice => choice.id === id);

        if (kept) {

            if (alias && !kept.aliases?.includes(alias))
                kept.aliases = [...kept.aliases ?? [], alias];

            if (unnamed.has(id) && row.value !== "default") {

                kept.name = row.displayName;
                unnamed.delete(id);
            }

            continue;
        }

        if (row.value === "default")
            unnamed.add(id);

        choices.push({
            id,
            name: row.displayName,

            // The Effort picker's levels - only where the model takes one.
            ...(row.supportsEffort && row.supportedEffortLevels?.length
                ? { efforts: [...row.supportedEffortLevels] }
                : {}),

            ...(alias ? { aliases: [alias] } : {})
        });
    }

    return choices;
}

/**
 * The modes the claude runtime offers: Claude Code's `default` and
 * `plan` permission modes. The others (accept edits, auto, bypass, don't
 * ask) approve calls before our check sees them, so they are never
 * offered - see `guardMode`.
 */
export const CLAUDE_MODES: readonly { id: string; name: string; description: string }[] = [
    { id: "default", name: "Agent", description: "Works on the task." },
    { id: "plan", name: "Plan", description: "Reads and plans only, and asks before it starts changing files." }
];

/**
 * The mode a picked value means: one of {@link CLAUDE_MODES}, or the
 * default for anything else - said in the log when `log` is given.
 *
 * Exported for tests.
 */
export function claudeMode(mode: string | undefined, log?: (text: string, stream?: "stdout" | "stderr" | "system") => void): string {

    const wanted = mode?.trim();

    if (!wanted)
        return "default";

    if (CLAUDE_MODES.some(one => one.id === wanted))
        return wanted;

    log?.(`Mode '${wanted}' is not offered - only ${CLAUDE_MODES.map(one => one.name).join(" and ")}. Using Agent.`, "system");

    return "default";
}

/** The effort levels Claude takes, lowest first. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/**
 * A picked effort as Claude's own level, or undefined for none - and for
 * a level Claude does not know, which is said in the log when `log` is
 * given. A model without the level runs at the nearest it has (the SDK's
 * own rule for `max`).
 *
 * Exported for tests.
 */
export function claudeEffort(
    effort: string | undefined,
    log?: (text: string, stream?: "stdout" | "stderr" | "system") => void
): typeof CLAUDE_EFFORTS[number] | undefined {

    const wanted = effort?.trim();

    if (!wanted)
        return undefined;

    const level = CLAUDE_EFFORTS.find(one => one === wanted);

    if (!level)
        log?.(`Effort '${wanted}' is not one Claude takes (${CLAUDE_EFFORTS.join(", ")}) - the model's default is used.`, "system");

    return level;
}
