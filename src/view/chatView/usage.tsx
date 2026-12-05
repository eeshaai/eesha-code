import { AccountUsage, ContextUsage, ModelSpend, Spend, addModelSpend, addSpend } from "../../core/models/run";

export { modelFlow, SessionUsage } from "./usage/SessionUsage";
export { UsageDialog } from "./usage/UsageDialog";
export { SessionTable } from "./usage/SessionTable";
export { PhaseTotals } from "./usage/PhaseTotals";
export { AccountSection } from "./usage/AccountSection";
export { spendsText, spendText, shownSpend, tokenText, flowText, tokenFlow, cellText, CREDITS, modelName } from "./usage/shared";

/*
 * The usage dialog: what a session and its last turn spent, per model, per phase and per account.
 */

/**
 * The box at the foot of the thread for adding a new message to the
 * turn in flight - plain text only.
 *
 * Kept apart from the question card ({@link AskCard}): that one settles
 * the pending questions and locks once sent, while this can be used again and again
 * as the conversation goes on.
 */
/**
 * `$0.87` for dollars, `1.25 credits`, `3 premium requests`, `0.87 EUR`
 * for anything else. Two decimals, or four when the figure would
 * otherwise read as nothing.
 */
/**
 * Account usage in the shape the card draws - rows of text. Anything
 * else a stored log carries (a hand-edited file, say) is left out
 * rather than drawn. Exported for tests.
 */
export function isAccountUsage(value: unknown): value is AccountUsage {

    const rows = (value as { rows?: unknown } | undefined)?.rows;

    return Array.isArray(rows)
        && rows.every(row => typeof (row as { key?: unknown } | null)?.key === "string"
            && typeof (row as { value?: unknown }).value === "string");
}

/**
 * What a conversation's lines add up to, for the Usage dialog and the
 * meters: this session's charges and per-model figures, the phase's (with
 * `spentBefore` / `modelsBefore` - earlier runs of it), the last turn's,
 * the newest context window, and each runtime's account.
 *
 * Reads saved lines as well as live ones - see the saved-record test in
 * `__tests__/savedUsage.test.ts`, which holds a saved run to
 * check this so a change to the saved format cannot quietly break saved records.
 */
export function usageFrom(
    entries: readonly { cost?: Spend[]; models?: ModelSpend[]; context?: ContextUsage; account?: unknown }[],
    spentBefore?: readonly Spend[],
    modelsBefore?: readonly ModelSpend[]
) {

    // Two totals, not one. `session` is this conversation and only
    // this conversation; `phase` adds what the runs before it
    // charged, which are the drafts a re-run or New Session took
    // off the screen. They differ whenever a phase has been run
    // more than once, and a single figure could only ever be
    // honest about one of them.
    let session = [] as Spend[];
    let sessionModels = [] as ModelSpend[];
    let last: Spend[] | undefined;
    let lastModels: ModelSpend[] | undefined;
    let context: ContextUsage | undefined;
    const accounts = new Map<string, AccountUsage>();

    for (const entry of entries) {

        if (entry.cost?.length) {

            session = addSpend(session, entry.cost);

            // The newest bill, not added to anything: one turn's own
            // charge, which is what "last turn" means.
            last = entry.cost;
        }

        if (entry.models?.length) {

            sessionModels = addModelSpend(sessionModels, entry.models);
            lastModels = entry.models;
        }

        // A state rather than a charge, so the newest wins outright.
        if (entry.context)
            context = entry.context;

        // Account-wide, and a state too. Only the rows shape is drawn:
        // a log keeps whatever it was given, and any other shape, read
        // as-is, would crash the panel.
        if (isAccountUsage(entry.account))
            accounts.set(entry.account.runtime ?? "", entry.account);
    }

    const phase = spentBefore?.length ? addSpend(addSpend([], spentBefore), session) : session;

    const models = modelsBefore?.length
        ? addModelSpend(addModelSpend([], modelsBefore), sessionModels)
        : sessionModels;

    return { session, sessionModels, phase, models, last, lastModels, context, accounts: [...accounts.values()] };
}
