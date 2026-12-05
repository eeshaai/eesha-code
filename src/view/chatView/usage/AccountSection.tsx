import { AccountUsage } from "../../../core/models/run";
import { UsageRow, UsageSection } from "../../ui";
import { runtimeLabel } from "../aiPickers";

/**
 * The whole account's usage this billing period, as the runtime last
 * reported it - not this session's, which is the section at the top.
 *
 * The runtime's own rows, as they come: this knows no vendor's fields.
 * A row marked as money shows only when money is switched on - the same
 * rule `shownSpend` applies to every other figure on this card. The
 * heading says which runtime reported it and when, since a copy kept
 * from an earlier session is shown until a fresh one arrives.
 */
export function AccountSection({ account, showCost }: { account: AccountUsage; showCost: boolean }) {

    const rows = account.rows.filter(row => showCost || !row.money);

    const when = typeof account.at === "number" && Number.isFinite(account.at)
        ? new Date(account.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
        : undefined;

    return (
        <UsageSection heading={`Account${account.runtime ? ` · ${runtimeLabel(account.runtime)}` : ""}`}>

            {rows.map(row => (
                <UsageRow key={row.key} label={row.key} value={row.value} />
            ))}

            {when && <UsageRow label="As of" value={when} muted />}
        </UsageSection>
    );
}
