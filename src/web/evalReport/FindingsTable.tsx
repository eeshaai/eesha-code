import React from "react";

import { type EvalTotals, findingRows } from "../evalNumbers";

/** The findings table shows this many rows; the rest are counted. */
export const FINDINGS_SHOWN = 200;

/**
 * What the variants listed, side by side: one row per place in the code,
 * one cell per variant. It shows who listed what. It does not say which
 * finding is right - a place only one variant listed can be the real one.
 */
export function FindingsTable({ names, all }: { names: readonly string[]; all: readonly (EvalTotals["findings"])[] }): React.JSX.Element {

    const rows = findingRows(all);
    const silent = names.filter((_name, index) => all[index] === undefined);

    return (
        <>
            {silent.length
                ? <p className="evals__note" title="It was not asked for one, has not finished, or did not write it in the form asked.">No list from: {silent.join(", ")}.</p>
                : null}

            {!rows.length
                ? <p className="evals__note">Every variant that wrote a list said it found nothing.</p>
                : (
                    <div className="evals__table-wrap">
                        <table className="evals__table evals__table--findings">
                            <thead>
                                <tr>
                                    <th scope="col">File and line</th>
                                    <th scope="col">Listed by</th>
                                    {names.map(name => <th scope="col" key={name}>{name}</th>)}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.slice(0, FINDINGS_SHOWN).map(row => (
                                    <tr key={`${row.file}:${row.line}`}>
                                        <th scope="row" title={row.file}>{row.file}{row.line ? `:${row.line}` : ""}</th>
                                        <td>{row.found} of {names.length}</td>
                                        {row.cells.map((cell, index) => (
                                            <td key={names[index]}>
                                                {cell
                                                    ? <>{cell.severity ? <span className={`evals__severity evals__severity--${cell.severity}`}>{cell.severity}</span> : null} {cell.problem}</>
                                                    : null}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

            {rows.length > FINDINGS_SHOWN ? <p className="evals__note">{rows.length - FINDINGS_SHOWN} more rows are not listed.</p> : null}
        </>
    );
}
