import type { SettingsView } from "../server/protocol";
import { runtimeName } from "../shared/runtimeNames";
import type { SettingsSection } from "./pageRoute";

/*
 * What the search box over the Settings menu can find, and how it
 * matches. Each setting has a key: the `data-setting` mark on its row in
 * the page, so opening a match can find the row and mark it.
 *
 * Fixed settings (Theme, Port, Add a runtime…) are always listed. The rest
 * come from the settings the server sent: one per runtime, per denied
 * tools box, per environment variable, per machine and per hook. Hooks
 * and Machines are in it only with the phase2 flag on, like their menu
 * entries. Features is never in it: that section is hidden.
 */

/** One setting the search can find. */
export interface SettingRow {

    /** The `data-setting` mark on its row. */
    key: string;

    section: SettingsSection;

    /** Its name, as the page shows it. */
    label: string;

    /** Where it is, said under its name in the matches. */
    where?: string;

    /** More words that find it, so "dark" finds Theme and "font" finds Text size. */
    words?: string;

    /** The name is drawn in code letters. */
    mono?: boolean;
}

/** A setting that matches what is typed. */
export interface SettingMatch extends SettingRow {

    /** The part of `label` that matched, as [start, end). None: the words matched were elsewhere. */
    match?: [number, number];

    /** The grey line under its name: where it is, and the word that matched when the name did not. */
    note?: string;
}

/** The settings that are always there, in the menu's order. */
const FIXED: readonly SettingRow[] = [
    { key: "theme", section: "general", label: "Theme", where: "Look", words: "dark light colour color system appearance" },
    { key: "textSize", section: "general", label: "Text size", where: "Look", words: "font size zoom bigger smaller" },
    { key: "windows", section: "general", label: "Open pages in", where: "Look", words: "window app tab browser chrome edge new address bar" },
    { key: "workingFolders", section: "general", label: "Working folders", words: "folder directory code repos" },
    { key: "port", section: "general", label: "Port", words: "server free start link" },
    { key: "settingsJson", section: "general", label: "settings.json", words: "file text json edit raw mcp servers" },
    { key: "connector:ado", section: "connectors", label: "Azure DevOps", words: "ado work items queries repos pull requests builds pipelines releases wiki test plans sign in" },
    { key: "connector:github", section: "connectors", label: "GitHub", words: "gh repos files history pull requests issues actions releases sign in" },
    { key: "memory:settings", section: "memory", label: "Memory access", words: "remember off read write save" },
    { key: "memory:add", section: "memory", label: "Add a memory", words: "remember new saved memories" }
];

const RUNTIME_ADD: SettingRow = { key: "runtime:add", section: "runtimes", label: "Add a runtime", words: "new agent program command acp" };
const HOOK_ADD: SettingRow = { key: "hooks:add", section: "hooks", label: "Add a hook", words: "hooks before after tool call turn ends asks command" };
const MACHINE_ADD: SettingRow = { key: "machines:add", section: "machines", label: "Add a machine", words: "machines computer remote ssh server" };

const STORAGE: readonly SettingRow[] = [
    { key: "storage:trash", section: "storage", label: "Empty trash", where: "Trash", words: "delete clean disk space undo files" },
    { key: "storage:scratch", section: "storage", label: "Scratch folders of deleted sessions", words: "delete clean disk space temp remove" }
];

/** When a hook runs, in words - the same as the Hooks section says it. */
const HOOK_WORDS: Record<string, string> = {
    beforeTool: "Before a tool call",
    afterTool: "After a tool call",
    turnEnd: "When a turn ends",
    asked: "When the agent asks you something"
};

/** Every setting the search can find now. No settings yet: the fixed ones only. */
export function settingRows(view: SettingsView | undefined, phase2: boolean): SettingRow[] {

    const rows: SettingRow[] = [...FIXED];

    for (const runtime of view?.runtimes ?? []) {

        const name = runtimeName(runtime.id);

        rows.push({
            key: `runtime:${runtime.id}`,
            section: "runtimes",
            label: name,
            ...(runtime.id === view?.defaultRuntime ? { where: "Default runtime" } : !runtime.found ? { where: "Not found on this computer" } : {}),
            words: `${runtime.id} ${runtime.program} agent`
        });

        // The same rule as the page: a runtime not on this machine has a tools box only when the file already denies some.
        if (runtime.found !== undefined || (view?.runtimeTools[runtime.id]?.toolsOff.length ?? 0) > 0)
            rows.push({ key: `tools:${runtime.id}`, section: "runtimes", label: "Denied tools", where: name, words: `${runtime.id} turn off tools block deny` });
    }

    rows.push(RUNTIME_ADD);

    if (phase2) {

        (view?.hooks ?? []).forEach((hook, index) => rows.push({
            key: `hook:${index}`,
            section: "hooks",
            label: hook.run,
            where: HOOK_WORDS[hook.on] ?? hook.on,
            words: "hook command",
            mono: true
        }));

        rows.push(HOOK_ADD);

        for (const machine of view?.machines ?? [])
            rows.push({ key: `machine:${machine.name}`, section: "machines", label: machine.name, where: "Machine", words: `${machine.command} computer remote` });

        rows.push(MACHINE_ADD);
    }

    for (const one of view?.env ?? [])
        rows.push({ key: `env:${one.name}`, section: "environment", label: one.name, where: one.allowed ? "Passed on" : "Kept back", words: "env environment variable", mono: true });

    rows.push(...STORAGE);

    return rows;
}

/**
 * The settings that match what is typed, in the menu's order of sections
 * (`order`), and in each section the ones whose name starts with it first,
 * then the ones whose name has it, then the ones found by other words.
 * Every word typed must be found, in any letter case. Nothing typed: none.
 */
export function findSettings(rows: readonly SettingRow[], typed: string, order: readonly SettingsSection[], sectionLabel: (section: SettingsSection) => string): SettingMatch[] {

    const text = typed.trim().toLowerCase();

    if (!text)
        return [];

    const terms = text.split(/\s+/);
    const found: { row: SettingMatch; rank: number; at: number }[] = [];

    rows.forEach((row, at) => {

        if (!order.includes(row.section))
            return;

        const label = row.label.toLowerCase();
        const other = `${row.where ?? ""} ${row.words ?? ""} ${sectionLabel(row.section)}`.toLowerCase();

        if (!terms.every(term => label.includes(term) || other.includes(term)))
            return;

        const start = label.indexOf(text);

        if (start >= 0) {

            found.push({ row: { ...row, match: [start, start + text.length], ...(row.where ? { note: row.where } : {}) }, rank: start === 0 ? 0 : 1, at });

            return;
        }

        // Found by its other words: say which one, so the match makes sense.
        const term = terms.find(one => !label.includes(one)) ?? terms[0]!;
        const word = `${row.words ?? ""} ${row.where ?? ""}`.split(/\s+/).find(one => one.toLowerCase().includes(term));
        const said = word ? `matches "${word.toLowerCase()}"` : undefined;
        const note = [row.where, said].filter(Boolean).join(" · ");

        found.push({ row: { ...row, ...(note ? { note } : {}) }, rank: 2, at });
    });

    return found
        .sort((a, b) => order.indexOf(a.row.section) - order.indexOf(b.row.section) || a.rank - b.rank || a.at - b.at)
        .map(one => one.row);
}
