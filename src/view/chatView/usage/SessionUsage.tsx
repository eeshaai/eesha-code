import { AccountUsage, ModelSpend, Spend } from "../../../core/models/run";
import { type UsageLine } from "../../usageTable";
import { UsageCard, UsageRow, UsageSection } from "../../ui";
import { flowText, shownSpend, spendsText } from "./shared";
import { PhaseTotals } from "./PhaseTotals";
import { SessionTable } from "./SessionTable";
import { AccountSection } from "./AccountSection";

/**
 * What a set of models read and wrote between them.
 *
 * This is what fills the card when the money is hidden. Tokens are not
 * a price, so the `sessionCost` flag has no business hiding them - and
 * without them a Claude session, whose every charge is in dollars, lost
 * the last-turn and per-session rows altogether rather than losing the
 * figures in them.
 */
export function modelFlow(models: readonly ModelSpend[] | undefined): string | undefined {

    let input = 0;
    let output = 0;

    for (const model of models ?? []) {

        input += model.inputTokens ?? 0;
        output += model.outputTokens ?? 0;
    }

    return flowText(input, output);
}

/**
 * What the Usage button opens: what the conversation used, a table of
 * where the spend went, and each runtime's account.
 *
 * In a spec (`phases` given): Last turn and This session total, then a
 * Totals table - a row per phase, with its chats under it, and the
 * Spec row; a column per runtime and model. Anywhere else (a workflow
 * step, a plain chat): one table, Last turn and Session, a Total row
 * and a row per model. A session runs on one runtime, so there is no
 * runtime to split by there.
 *
 * Every figure here is one the runtime reported. A runtime that sent
 * nothing for a section leaves that section out rather than showing a
 * zero, because a zero reads as "this was free" and it is not.
 */
export function SessionUsage({ session, last, sessionModels, lastModels, phases, accounts, showCost }: {
    session: readonly Spend[];
    last?: readonly Spend[];
    sessionModels: readonly ModelSpend[];
    lastModels?: readonly ModelSpend[];
    phases?: readonly UsageLine[];
    accounts: readonly AccountUsage[];
    showCost: boolean;
}) {

    // Credits or requests - an allowance, not money and not tokens -
    // when money is off but a charge still shows.
    const allowance = [last, session].some(spend => shownSpend(spend, showCost).length > 0);

    const heading = showCost ? "Cost" : allowance ? "Usage" : "Tokens";

    /**
     * One total as this reader may see it: the money when they asked
     * for money, the tokens when they did not. Nothing only when the
     * runtime reported neither.
     */
    const total = (spend: readonly Spend[] | undefined, ran: readonly ModelSpend[] | undefined): string | undefined => {

        const shown = shownSpend(spend, showCost);

        return shown.length ? spendsText(shown) : modelFlow(ran);
    };

    const lastTotal = total(last, lastModels);
    const sessionTotal = total(session, sessionModels);

    return (
        <UsageCard>

            {phases
                ? (
                    <>
                        {(lastTotal ?? sessionTotal) !== undefined && (
                            <UsageSection heading={heading}>

                                {lastTotal !== undefined && (
                                    <UsageRow label="Last turn" value={lastTotal} />
                                )}

                                {sessionTotal !== undefined && (
                                    <UsageRow
                                        label="This session total"
                                        value={sessionTotal}
                                        hint="What the conversation on screen has run up, from its first turn to its last."
                                        strong />
                                )}
                            </UsageSection>
                        )}

                        <PhaseTotals phases={phases} showCost={showCost} />
                    </>
                )
                : (
                    <SessionTable
                        heading={heading}
                        last={last}
                        session={session}
                        lastModels={lastModels}
                        sessionModels={sessionModels}
                        lastTotal={lastTotal}
                        sessionTotal={sessionTotal}
                        showCost={showCost} />
                )}

            {accounts.map(account => (
                <AccountSection key={account.runtime ?? ""} account={account} showCost={showCost} />
            ))}
        </UsageCard>
    );
}
