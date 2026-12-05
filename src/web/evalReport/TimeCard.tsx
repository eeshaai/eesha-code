import React from "react";

import { type EvalTotals, timeText } from "../evalNumbers";

/** How many of the slowest calls a variant's card lists. */
export const SLOWEST = 5;

/** One variant's time by kind of tool call, and its slowest single calls. */
export function TimeCard({ name, totals }: { name: string; totals: EvalTotals }): React.JSX.Element {

    const rest = Math.max(0, totals.ms - totals.toolMs);

    const lines = [
        ...totals.tools.map(tool => ({
            label: tool.tool,
            ms: tool.ms,
            facts: `${tool.calls} ${tool.calls === 1 ? "call" : "calls"}${tool.failed ? `, ${tool.failed} failed` : ""}`,
            calls: totals.calls.filter(call => call.kind === tool.tool)
        })),
        { label: "Rest: model and runtime", ms: rest, facts: "", calls: [] }
    ];

    const longest = Math.max(1, ...lines.map(line => line.ms));
    const slowest = totals.calls.slice(0, SLOWEST);

    const row = (line: typeof lines[number]) => (
        <>
            <span className="evals__bar-label" title={line.label}>{line.label}</span>
            <span className="evals__bar-track"><span className="evals__bar-fill" style={{ width: `${Math.round(line.ms / longest * 100)}%` }} /></span>
            <span className="evals__bar-time">{timeText(line.ms)}</span>
            <span className="evals__bar-facts">{line.facts}</span>
        </>
    );

    return (
        <section className="evals__card" aria-label={`${name}: where the time went`}>
            <h3>{name}</h3>

            {!totals.turns
                ? <p className="evals__note">Nothing sent yet.</p>
                : (
                    <>
                        <ul className="evals__bars">
                            {lines.map(line => (
                                <li key={line.label}>
                                    {line.calls.length
                                        ? (
                                            <details className="evals__kind">
                                                <summary className="evals__bar-row">{row(line)}</summary>
                                                <ol className="evals__slowest">
                                                    {line.calls.map((call, index) => (
                                                        <li key={index}>
                                                            <span className="evals__bar-time">{timeText(call.ms)}</span>
                                                            <span className="evals__slowest-title" title={call.title}>{call.failed ? "failed · " : ""}{call.title}</span>
                                                        </li>
                                                    ))}
                                                </ol>
                                            </details>
                                        )
                                        : <div className="evals__bar-row">{row(line)}</div>}
                                </li>
                            ))}
                        </ul>

                        {slowest.length
                            ? (
                                <>
                                    <h4>Slowest calls</h4>
                                    <ol className="evals__slowest">
                                        {slowest.map((call, index) => (
                                            <li key={index}>
                                                <span className="evals__bar-time">{timeText(call.ms)}</span>
                                                <span className="evals__slowest-title" title={call.title}>{call.title}</span>
                                            </li>
                                        ))}
                                    </ol>
                                </>
                            )
                            : null}
                    </>
                )}
        </section>
    );
}
