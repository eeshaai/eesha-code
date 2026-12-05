import { ModelSpend } from "../../../core/models/run";
import { sumCells, totalCells, usageCell, usageCells, usageColumns, type UsageColumn, type UsageLine } from "../../usageTable";
import { UsageSection, UsageTable } from "../../ui";
import { runtimeLabel } from "../aiPickers";
import { CREDITS, cellText, modelName, shownSpend } from "./shared";

/**
 * The spec's Totals: a row per phase in pipeline order - a phase that
 * has not run yet keeps its row, all dashes - with each of its chats
 * under it, and the Spec row last. A column per runtime and model,
 * grouped under the runtime, and a total column for a runtime with more
 * than one.
 *
 * There is no column adding the runtimes together: Copilot's credits
 * and Kiro's are different allowances, and their sum is no figure at all.
 */
export function PhaseTotals({ phases, showCost }: { phases: readonly UsageLine[]; showCost: boolean }) {

    const rows = phases.map(line => ({ line, cells: usageCells(line.cost, line.models) }));

    const columns = usageColumns(rows.map(row => row.cells));

    if (!columns.length)
        return null;

    // The Spec row adds the phases, not their chats - a chat is already
    // inside its phase's row.
    const spec = totalCells(rows.filter(row => !row.line.lane).map(row => row.cells));

    const groups: { runtime?: string; columns: UsageColumn[] }[] = [];

    for (const column of columns) {

        const group = groups[groups.length - 1];

        if (group && group.runtime === column.runtime)
            group.columns.push(column);
        else
            groups.push({ runtime: column.runtime, columns: [column] });
    }

    /** One row's cells, in column order, with each wide runtime's total after its models. */
    const cellsOf = (cells: readonly ModelSpend[]) => groups.flatMap(group => {

        const own = group.columns.map(column => cellText(usageCell(cells, column), showCost, true));

        if (group.columns.length < 2)
            return own.map(text => ({ text, total: false }));

        const mine = cells.filter(cell => cell.runtime === group.runtime);

        return [
            ...own.map(text => ({ text, total: false })),
            { text: mine.length ? cellText(sumCells(mine, "", group.runtime), showCost, true) : "—", total: true }
        ];
    });

    // The Spec row holds every figure in the table, so it says whether
    // any cell is a bare number of credits.
    const inCredits = spec.some(cell => shownSpend(cell.cost, showCost).some(spend => spend.unit === CREDITS));

    return (
        <UsageSection heading={inCredits ? `Totals (${CREDITS})` : "Totals"}>
            <UsageTable
                scroll
                head={[
                    [
                        { key: "name", rowSpan: 2 },
                        ...groups.map(group => ({
                            key: group.runtime ?? "",
                            kind: "group" as const,
                            colSpan: group.columns.length + (group.columns.length > 1 ? 1 : 0),
                            text: group.runtime ? runtimeLabel(group.runtime) : "unknown"
                        }))
                    ],
                    groups.flatMap(group => [
                        ...group.columns.map(column => ({
                            key: `${group.runtime ?? ""}|${column.model}`,
                            text: modelName(column.model),
                            ...(column.model ? {} : { title: "This runtime says what a turn charged, not which model it was for" })
                        })),
                        ...(group.columns.length > 1
                            ? [{ key: `${group.runtime ?? ""}|total`, kind: "total" as const, text: "total" }]
                            : [])
                    ])
                ]}
                rows={[
                    ...rows.map(({ line, cells }, index) => ({
                        key: `${index}|${line.label}`,
                        label: line.label,
                        ...(line.lane ? { kind: "sub" as const } : {}),
                        cells: cellsOf(cells)
                    })),
                    { key: "spec", label: "Spec", kind: "spec" as const, cells: cellsOf(spec).map(cell => ({ text: cell.text })) }
                ]} />
        </UsageSection>
    );
}
