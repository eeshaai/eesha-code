/*
 * How names are compared, and how one is written as a level of a `>` path.
 */

/** Names compared the way the services compare them: case does not matter. */
export function sameText(left: string, right: string): boolean {

    return left.localeCompare(right, undefined, { sensitivity: "accent" }) === 0;
}

/**
 * A name as a `>` path level: spaces and ">" turned into "-", so a
 * pipeline called "Web CI" is typed `Web-CI`. Compared with `pathKey`.
 */
export function pathName(name: string): string {

    return name.trim().replace(/[\s>]+/g, "-");
}

/** What two path levels are compared by: dashes, spaces and case do not matter. */
export function pathKey(name: string): string {

    return name.toLowerCase().replace(/[\s_-]+/g, "");
}

/** Whether a name holds what is typed, with dashes, spaces and case not counting. */
export function matches(name: string, query: string): boolean {

    return !query || pathKey(name).includes(pathKey(query));
}

/** "a", "a or b", "a, b or c" - and the same with another last word. */
export function joined(names: readonly string[], last: "or" | "and" = "or"): string {

    return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${last} ${names.at(-1)}`;
}
