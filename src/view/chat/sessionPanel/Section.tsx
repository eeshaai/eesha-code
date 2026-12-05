import React from "react";

/** One section: a heading that opens and closes it, and a short summary beside it while it is closed. */
export function Section({ title, summary, children, open = true }: { title: string; summary?: string; children: React.ReactNode; open?: boolean }) {

    return (
        <details className="session-panel__section" open={open}>
            <summary className="session-panel__head">
                <span className="session-panel__title">{title}</span>
                {summary ? <span className="session-panel__summary">{summary}</span> : null}
            </summary>
            <div className="session-panel__body">{children}</div>
        </details>
    );
}
