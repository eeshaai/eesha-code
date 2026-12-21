/*
 * Hides Node's "SQLite is an experimental feature" warning.
 *
 * Eesha Code keeps memories and plugin data in the SQLite that comes with
 * Node. Node 22 and 24 print a warning the first time that SQLite is loaded,
 * so every `eesha` command printed it in the terminal, before its own output.
 * The warning says nothing the person can act on.
 *
 * This file must be the first import of every program that can load SQLite
 * (cli.ts and server.ts), so the code below runs before SQLite is loaded.
 * Only this one warning is hidden: every other warning still prints.
 */

/** True for Node's warning about SQLite being experimental, and for nothing else. */
export function isSqliteWarning(warning: string | Error, typeOrOptions?: unknown): boolean {

    const type = typeof typeOrOptions === "string"
        ? typeOrOptions
        : (typeOrOptions as { type?: string } | undefined)?.type ?? (warning instanceof Error ? warning.name : undefined);

    const text = typeof warning === "string" ? warning : warning.message;

    return type === "ExperimentalWarning" && /SQLite is an experimental feature/i.test(text);
}

const emitWarning = process.emitWarning;

process.emitWarning = function (this: NodeJS.Process, warning: string | Error, ...rest: unknown[]) {

    if (isSqliteWarning(warning, rest[0]))
        return;

    return (emitWarning as (...args: unknown[]) => void).call(this, warning, ...rest);
} as typeof process.emitWarning;
