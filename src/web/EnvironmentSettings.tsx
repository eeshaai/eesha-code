import React, { useState } from "react";

import { Checkbox, Input } from "../view/ui";

/*
 * Settings > Environment: one row per environment variable of the
 * server, with a box ticked when it is allowed; a click anywhere on the
 * row ticks or unticks it. The search box above keeps only the rows
 * whose name has the typed text anywhere in it, in any letter case.
 * Unticking writes the name
 * into `env.denied` in settings.json; ticking takes it out. Only names
 * are shown, never values. Drawn with the UI library's own table,
 * Checkbox and Input - nothing here adds a look of its own.
 */

export default function EnvironmentSettings({ env, locked, onChange }: {

    /** The variables, sorted - see `SettingsView.env`. */
    env: readonly { name: string; allowed: boolean }[];

    /** The file cannot be read, or a save is running: the boxes are off. */
    locked: boolean;

    onChange: (name: string, allowed: boolean) => void;
}) {

    /** The search box's text. Only rows whose name has it, in any letter case, are shown. */
    const [query, setQuery] = useState("");

    const wanted = query.trim().toLowerCase();
    const shown = wanted ? env.filter(one => one.name.toLowerCase().includes(wanted)) : env;

    return (
        <section aria-label="Environment">
            <p className="ee-settings__quiet">
                A ticked variable reaches the agents, their MCP servers, and every command Eesha Code runs: Run on a command,
                hooks, background jobs, worktree setup and plan commands. Untick one to keep it away from all of them.
                PATH, TEMP and the home folders always pass, so they are not listed.
            </p>
            <p className="ee-settings__quiet">
                A change holds for whatever starts next; an agent or command already running keeps what it started with.
                The list is read when Eesha Code starts, so a variable set after that shows after a restart.
            </p>
            {/* One cell per row, holding the Checkbox with the name as its
                label: the library draws that label the full width of the
                row, so a click on it ticks or unticks the box. A click on
                the cell's own space above and below the label does the
                same; a click on the label is left to the label, so it
                counts once. */}
            <Input
                size="sm"
                aria-label="Search environment variables"
                placeholder="Search by any part of the name"
                value={query}
                onChange={event => setQuery(event.target.value)} />
            {shown.length === 0 && env.length > 0
                ? <p className="ee-settings__quiet">No variable has &quot;{query.trim()}&quot; in its name.</p>
                : null}
            <table className="ee-settings-sections__table">
                <tbody>
                    {shown.map(one => (
                        <tr key={one.name}>
                            <td onClick={event => { if (event.target === event.currentTarget && !locked) onChange(one.name, !one.allowed); }}>
                                <Checkbox
                                    size="sm"
                                    label={one.name}
                                    checked={one.allowed}
                                    disabled={locked}
                                    onChange={event => onChange(one.name, event.target.checked)} />
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </section>
    );
}
