import React, { useState } from "react";

import { Input, Toggle } from "../view/ui";

/*
 * Settings > Environment: one row per environment variable of the
 * server - its name, "Passed on" or "Kept back", and a switch on the
 * right; a click on the name flips the switch too. The search box above
 * keeps only the rows whose name has the typed text anywhere in it, in
 * any letter case. Switching one off writes the name into `env.denied`
 * in settings.json; switching it on takes it out. Only names are shown,
 * never values. Each row carries a `data-setting` mark, `env:<name>`,
 * for the settings search. Drawn with the UI library's own rows, Toggle
 * and Input - nothing here adds a look of its own.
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
        <section className="ee-settings__group" aria-label="Environment">
            <p className="ee-settings__quiet">
                A variable switched on reaches the agents, their MCP servers, and every command Eesha Code runs: Run on a command,
                hooks, background jobs, worktree setup and plan commands. Switch one off to keep it away from all of them.
                PATH, TEMP and the home folders always pass, so they are not listed.
            </p>
            <p className="ee-settings__quiet">
                A change holds for whatever starts next; an agent or command already running keeps what it started with.
                The list is read when Eesha Code starts, so a variable set after that shows after a restart.
            </p>
            <Input
                size="sm"
                aria-label="Search environment variables"
                placeholder="Search by any part of the name"
                value={query}
                onChange={event => setQuery(event.target.value)} />
            {shown.length === 0 && env.length > 0
                ? <p className="ee-settings__quiet">No variable has &quot;{query.trim()}&quot; in its name.</p>
                : null}
            <h2 className="ee-settings__heading">Variables of the server</h2>
            <ul>
                {shown.map(one => (
                    <li key={one.name} className="ee-settings__row" data-setting={`env:${one.name}`}>
                        <label className="ee-settings__row-text" htmlFor={`ee-env-${one.name}`}>
                            <code className="ee-settings__row-name">{one.name}</code>
                        </label>
                        <div className="ee-settings__row-control">
                            <span className="ee-settings__quiet">{one.allowed ? "Passed on" : "Kept back"}</span>
                            <Toggle
                                size="sm"
                                id={`ee-env-${one.name}`}
                                aria-label={`Pass ${one.name} on`}
                                checked={one.allowed}
                                disabled={locked}
                                onChange={on => onChange(one.name, on)} />
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    );
}
