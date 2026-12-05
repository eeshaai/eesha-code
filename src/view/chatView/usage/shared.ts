import { ModelSpend, Spend, isQuota } from "../../../core/models/run";
import { runtimeLabel } from "../aiPickers";

/*
 * Helpers that more than one part of usage.tsx uses.
 */

/**
 * Several charges as one line. When they come from more than one
 * runtime, each says which - `ghcp 1.25 credits · kiro-cli 0.78
 * credits` - since two runtimes' "credits" are different allowances.
 */
export function spendsText(spends: readonly Spend[]): string {

    const runtimes = new Set(spends.map(spend => spend.runtime ?? ""));

    return spends
        .map(spend => runtimes.size > 1 && spend.runtime ? `${runtimeLabel(spend.runtime)} ${spendText(spend)}` : spendText(spend))
        .join(" · ");
}

export function spendText(spend: Spend): string {

    const digits = spend.amount > 0 && spend.amount < 0.01 ? 4 : 2;

    const amount = Number.isInteger(spend.amount) && spend.unit !== "USD"
        ? String(spend.amount)
        : spend.amount.toFixed(digits);

    return spend.unit === "USD" ? `$${amount}` : `${amount} ${spend.unit}`;
}

/**
 * The part of a charge this reader has asked to see.
 *
 * `showCost` is the `sessionCost` feature flag. Off, money is dropped
 * and an allowance is kept: credits and premium requests say how much
 * of a seat's quota went, which is not the same as putting a price in
 * front of somebody who did not ask for one.
 */
export function shownSpend(spend: readonly Spend[] | undefined, showCost: boolean): Spend[] {

    return (spend ?? []).filter(one => showCost || isQuota(one));
}

/** `42k` - a token count as the meter prints it. */
export function tokenText(count: number): string {

    return count >= 1000 ? `${Math.round(count / 1000)}k` : String(count);
}

/** `12k in / 800 out`, or nothing when the runtime counted neither. */
export function flowText(input: number, output: number): string | undefined {

    const parts = [
        input > 0 ? `${tokenText(input)} in` : "",
        output > 0 ? `${tokenText(output)} out` : ""
    ].filter(Boolean);

    return parts.length ? parts.join(" / ") : undefined;
}

/** What a model (or a runtime's models together) read and wrote. */
export function tokenFlow(model: { inputTokens?: number; outputTokens?: number }): string | undefined {

    return flowText(model.inputTokens ?? 0, model.outputTokens ?? 0);
}

/**
 * What a cell says: the charge this reader may see, else the tokens,
 * else a dash.
 *
 * `bare` drops the word "credits" - the Totals table, whose heading
 * says the unit once instead, so its columns fit the dialog. Any other
 * unit (dollars, premium requests) keeps its name, so a figure in one
 * is never read as credits.
 */
export function cellText(cell: ModelSpend | undefined, showCost: boolean, bare = false): string {

    if (!cell)
        return "—";

    const shown = shownSpend(cell.cost, showCost);

    if (!shown.length)
        return tokenFlow(cell) ?? "—";

    return bare
        ? shown.map(spend => spend.unit === CREDITS ? spendText(spend).slice(0, -` ${CREDITS}`.length) : spendText(spend)).join(" · ")
        : spendsText(shown);
}

/** The unit the Totals table leaves out of its cells and names in its heading. */
export const CREDITS = "credits";

/** A model's name in a column or row head - Kiro's charges come with none. */
export function modelName(model: string): string {

    return model || "model not reported";
}
