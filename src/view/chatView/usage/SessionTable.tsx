import { ModelSpend, Spend } from "../../../core/models/run";
import { usageCell, usageCells, usageColumns } from "../../usageTable";
import { UsageSection, UsageTable } from "../../ui";
import { cellText, modelName } from "./shared";

/**
 * A workflow step's or a plain chat's usage: Last turn and Session
 * columns, a Total row, and a row per model under it.
 *
 * The model rows are left out when the runtime named no model at all -
 * Kiro, whose one row would repeat the Total row word for word.
 */
export function SessionTable({ heading, last, session, lastModels, sessionModels, lastTotal, sessionTotal, showCost }: {
    heading: string;
    last?: readonly Spend[];
    session: readonly Spend[];
    lastModels?: readonly ModelSpend[];
    sessionModels: readonly ModelSpend[];
    lastTotal?: string;
    sessionTotal?: string;
    showCost: boolean;
}) {

    if (lastTotal === undefined && sessionTotal === undefined)
        return null;

    const lastCells = usageCells(last ?? [], lastModels ?? []);
    const sessionCells = usageCells(session, sessionModels);

    const columns = usageColumns([sessionCells, lastCells]);

    const named = columns.some(column => column.model !== "");

    return (
        <UsageSection heading={heading}>
            <UsageTable
                head={[[
                    { key: "name" },
                    { key: "last", text: "Last turn" },
                    { key: "session", text: "Session" }
                ]]}
                rows={[
                    { key: "total", label: "Total", kind: "total", cells: [{ text: lastTotal ?? "—" }, { text: sessionTotal ?? "—" }] },
                    ...(named
                        ? columns.map(column => ({
                            key: `${column.runtime ?? ""}|${column.model}`,
                            label: modelName(column.model),
                            kind: "sub" as const,
                            cells: [
                                { text: cellText(usageCell(lastCells, column), showCost) },
                                { text: cellText(usageCell(sessionCells, column), showCost) }
                            ]
                        }))
                        : [])
                ]} />
        </UsageSection>
    );
}
