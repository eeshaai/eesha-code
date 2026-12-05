/**
 * One wave of the plan and how far it has got: ticked count and
 * whether an agent is in it.
 */
export interface WaveRow {

    id: number;

    done: number;

    total: number;

    /** Done when every task is ticked, running while an agent works it, pending until then. */
    state: "done" | "running" | "pending";
}

/**
 * The wave a task sits in, when the plan declared a dependency graph,
 * and where that wave stands - ticked, being worked, or waiting.
 * Display only: the agent reads the same graph out of the file.
 */
export function WaveBadge({ row }: { row: WaveRow | undefined }) {

    if (row === undefined)
        return null;

    const title = row.state === "done"
        ? `Wave ${row.id} - every task ticked (${row.done}/${row.total})`
        : row.state === "running"
            ? `Wave ${row.id} - an agent is working it (${row.done}/${row.total} ticked); the next wave starts when every task here is ticked`
            : `Wave ${row.id} - starts once the waves it waits for are ticked (${row.done}/${row.total} ticked)`;

    return (
        // No mark of its own: the row's ▶ beside the checkbox already
        // shows done, working and waiting. The colour says the wave's.
        <span className={`sdd-task__wave sdd-task__wave--${row.state}`} title={title}>
            wave {row.id}
        </span>
    );
}
