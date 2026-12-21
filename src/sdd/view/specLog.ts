import type { LogLine } from "../../core/models/run";
import type { SpecStage } from "../../shared/runMessages";
import { entryFromLine, type LogEntry } from "../../view/templates/logEntry";

/*
 * The spec's own lines, for the Logs tab of the drawer: what a task
 * row's command printed, why a phase did not start, the git status after
 * a wave. They are written to the spec and to no chat.
 *
 * What an agent said is left out: a phase runs in a normal session, and
 * that session's log has it. Those lines have a `kind`, the spec's own
 * have none.
 */

/** Where the spec's failures land when the view gets them - a second copy of a line its phase has too, or the only one. */
const ERRORS = "error";

/** Two copies of one failure arrive one right after the other. */
const SAME_MS = 2000;

/** Every line the spec itself wrote, oldest first. Each is filed under the spec's name and its phase: "greeting · Design". */
export function specLogEntries(spec: string, stages: readonly SpecStage[], logs: Readonly<Record<string, { lines: readonly LogLine[] }>>): LogEntry[] {

    const phaseLines = Object.entries(logs).filter(([owner]) => owner !== ERRORS);

    const written = phaseLines.flatMap(([owner, { lines }]) => {

        const id = owner.split("@")[0];
        const category = `${spec} · ${stages.find(stage => stage.name === id)?.label ?? id}`;

        return lines.filter(line => line.kind === undefined).map(line => ({ line, category }));
    });

    const alone = (logs[ERRORS]?.lines ?? [])
        .filter(line => !written.some(one => one.line.text === line.text && Math.abs(one.line.at - line.at) < SAME_MS))
        .map(line => ({ line, category: spec }));

    return [...written, ...alone]
        .sort((left, right) => left.line.at - right.line.at)
        .map(({ line, category }, index) => {

            const entry = entryFromLine(line, index, category);

            return { ...entry, id: `spec-${entry.id}` };
        });
}
