

/*
 * The evaluation page's shapes: tasks, variants, views, reports and limits.
 */

/** One saved task of the Evaluator: a message kept under a name - see evalTasks.ts. */
export interface EvalTask {

    /** Its file's name without `.md`, or a built-in task's name. */
    name: string;

    title: string;

    /**
     * `find`: look and report, change nothing. `fix`: find and fix. Both
     * get closing lines added when sent, which ask for the findings in
     * one form. Absent: the text is sent as it is.
     */
    kind?: "find" | "fix";

    /** The message, without the closing lines. */
    text: string;

    /** One of the person's own files. */
    own: boolean;
}

/** One problem a variant listed in its answer to a `find` or `fix` task. */
export interface EvalFinding {

    /** The path from the variant's folder, with forward slashes, as the agent wrote it. */
    file: string;

    /** 0: the agent named no single line. */
    line: number;

    severity?: "high" | "medium" | "low";

    problem: string;
}

/** One variant as the page asks for it - on the form, when adding one, when changing one. */
export interface EvalVariantAsk {

    /** No name on a new one: the evaluation's name and a number. */
    name?: string;

    runtime: string;

    model?: string;

    /** The agent's own mode, for a runtime that has modes. */
    mode?: string;

    /** How hard the model thinks, for a model that takes it. */
    effort?: string;

    /** Text sent to this variant only, under the message to all. */
    extra?: string;
}

/** One evaluation in the list of them. */
export interface EvalRow {

    name: string;

    folder: string;

    createdAt: number;

    variants: number;
}

/** One variant as the Evaluator page shows it. */
export interface EvalVariantView {

    name: string;

    /** Its session - the page shows it in a frame at `/?chat=<chatId>&column=1`. */
    chatId: string;

    runtime: string;

    /** Absent: the runtime's own default model. */
    model?: string;

    mode?: string;

    effort?: string;

    /** Text sent to this variant only, under the message to all. */
    extra?: string;

    /** The runtime's version when its message was sent, when the runtime said. */
    version?: string;

    addedAt: number;

    /** A message was sent to it: its setup can no longer be changed. */
    started: boolean;

    /** A turn is running. */
    working: boolean;
}

/** The person's own pick: which variant, and why. The Evaluator never picks one itself. */
export interface EvalPick {

    /** Absent: a note with no variant picked. */
    variant?: string;

    note: string;

    at: number;
}

/** One evaluation as its page shows it. */
export interface EvalView {

    name: string;

    /** The folder every variant started from a copy of. */
    folder: string;

    createdAt: number;

    /** In git: the commit every copy started from, shortened. */
    commit?: string;

    variants: EvalVariantView[];

    /**
     * The message to all, as typed when the evaluation was made, its saved
     * task, and the task's closing lines as they were then ("" for a task
     * with no kind) - every variant gets exactly this, one added later too.
     */
    sent?: { text: string; task?: string; closing?: string; at: number };

    pick?: EvalPick;
}

/** One kind of tool call in a turn: how many, how long in all, how many failed. */
export interface EvalToolReport {

    tool: string;

    calls: number;

    ms: number;

    failed: number;
}

/** One turn of a variant: one message sent, and what the agent did until it stopped. */
export interface EvalTurnReport {

    /** When it started. */
    at: number;

    /** How long it took. For a turn still running: so far. */
    ms: number;

    /** The part of `ms` spent inside tool calls. */
    toolMs: number;

    toolCalls: number;

    /** Tool calls the runtime said failed. */
    failed: number;

    /** Tool calls refused: outside the copy, or a write to memory or a connector. */
    refused: number;

    /** Calls to the model. Absent: the runtime does not say. */
    modelCalls?: number;

    /** Everything the model read, cache included. Absent: the runtime does not say. */
    inputTokens?: number;

    /** The part of `inputTokens` read from the cache. */
    cachedTokens?: number;

    outputTokens?: number;

    /** The model ids the runtime said it used, as it named them. Absent: it did not say. */
    models?: string[];

    /** What it charged, one row per unit. Empty: the runtime does not say. */
    cost: { amount: number; unit: string }[];

    /** By kind of call, the longest first. */
    tools: EvalToolReport[];

    /** Every tool call that ended, in the order they ended. `kind` is the row of `tools` it is counted under. */
    calls: { title: string; kind: string; ms: number; failed?: boolean }[];

    /**
     * The findings the agent listed in this turn's answer. Absent: its
     * answer has no list - it was not asked for one, or did not write
     * it. Empty: it wrote the list and found nothing.
     */
    findings?: EvalFinding[];

    /** The runtime wrote an error in this turn. */
    error?: boolean;

    /** Not ended yet. */
    running?: boolean;

    /** It did not end by itself: the person pressed Stop, or the turn failed. Absent: it finished. */
    ended?: "stopped" | "failed";
}

/** One file a variant's copy differs in from where it started. */
export interface EvalFileChange {

    path: string;

    status: "added" | "modified" | "deleted";
}

/** One variant in the report. */
export interface EvalVariantReport {

    name: string;

    turns: EvalTurnReport[];

    /** Absent: the folder is not in git, so nothing says what changed. */
    files?: EvalFileChange[];

    /** Why `files` could not be read. */
    filesProblem?: string;

    /** The size of its copy on disk. */
    bytes: number;
}

/** The Evaluator's report: numbers only. It never says which variant did better. */
export interface EvalReport {

    name: string;

    variants: EvalVariantReport[];

    /** Everything the evaluation keeps on disk: the copies, the chats, the saved values. */
    bytes: number;

    /**
     * A variant works, so the changed files and sizes were not counted
     * now - counting would slow it. They are the last count, or none.
     */
    paused?: boolean;
}

/** The most variants one evaluation holds. Three columns fit the page's smallest width; with more, the columns scroll sideways. */
export const EVAL_VARIANTS_MAX = 6;

/** The longest a variant's extra text or the pick's note is. */
export const EVAL_TEXT_MAX = 4000;

/**
 * An evaluation's or a variant's name: letters, digits, `-` and `_`, up
 * to 60, starting with a letter or digit. Safe as a folder name, a git
 * ref part and an address part.
 */
export const EVAL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;
