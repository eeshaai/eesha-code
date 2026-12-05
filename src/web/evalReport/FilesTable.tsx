import React from "react";

import { type EvalVariantReport } from "../../server/protocol";

/** The files table shows this many rows; the rest are counted. */
export const FILES_SHOWN = 200;

/** Every changed file as a row, one cell per variant: what that variant did to it. */
export function FilesTable({ rows, inGit }: { rows: readonly EvalVariantReport[]; inGit: boolean }): React.JSX.Element {

    if (!inGit)
        return <p className="evals__note">Not in git: no list of changed files.</p>;

    const paths = [...new Set(rows.flatMap(row => (row.files ?? []).map(file => file.path)))].sort((left, right) => left.localeCompare(right));
    const problems = rows.filter(row => row.filesProblem);

    return (
        <>
            {problems.map(row => <p className="evals__problem" key={row.name}>{row.name}: its changed files could not be read. {row.filesProblem}</p>)}

            {!paths.length
                ? <p className="evals__note">No copy differs from where it started.</p>
                : (
                    <div className="evals__table-wrap">
                        <table className="evals__table evals__table--files">
                            <thead>
                                <tr>
                                    <th scope="col">File</th>
                                    {rows.map(row => <th scope="col" key={row.name}>{row.name}</th>)}
                                </tr>
                            </thead>
                            <tbody>
                                {paths.slice(0, FILES_SHOWN).map(path => (
                                    <tr key={path}>
                                        <th scope="row" title={path}>{path}</th>
                                        {rows.map(row => {

                                            const status = row.files?.find(file => file.path === path)?.status;

                                            return <td key={row.name} className={status ? `evals__file evals__file--${status}` : "evals__file"}>{status === "modified" ? "changed" : status ?? ""}</td>;
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

            {paths.length > FILES_SHOWN ? <p className="evals__note">{paths.length - FILES_SHOWN} more files are not listed.</p> : null}
        </>
    );
}
