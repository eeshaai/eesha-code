import { isPartName } from "../shared/design";
import { elementEnd, markedSource, readSource, type Tag } from "./designSource";

/*
 * A session's design system: the one file its pages share,
 * design-system.html beside them. It is a page of its own:
 *
 * 1. Its shared <style> has the named values, as variables on :root, and
 *    one class for each component. Eesha Code puts that style into every
 *    other page.
 * 2. Its body shows each component once, with data-part="<class name>".
 *    A page that has data-use="menu-bar" on an element gets that whole
 *    part in its place.
 *
 * So a change here shows on every page. This file reads and changes the
 * text of the shared style. Nothing else in the file is touched.
 */

/** The text of the shared style: the <style> with data-system on it, or else the first one. */
export function sharedStyle(source: string): { start: number; end: number } | undefined {

    const all = readSource(source);
    const styles = all.filter((one): one is Tag => one.kind === "tag" && one.name === "style");
    const style = styles.find(one => one.attributes["data-system"]) ?? styles[0];
    const end = style && all.find(one => one.kind === "end" && one.start >= style.end);

    return style && end && { start: style.end, end: end.start };
}

/** The components, by name: where each one is in the file. */
export function systemParts(source: string): Map<string, { start: number; end: number }> {

    const all = readSource(source);
    const parts = new Map<string, { start: number; end: number }>();

    for (const one of all) {

        const name = one.kind === "tag" ? one.attributes["data-part"]?.value : undefined;
        const end = isPartName(name) && !parts.has(name) ? elementEnd(all, one as Tag) : undefined;

        if (end !== undefined)
            parts.set(name!, { start: one.start, end });
    }

    return parts;
}

/** A page with the design system in it, marked for the frame. Marks with an "s" are places in the system's file. */
export function withSystem(page: string, system: string): string {

    const parts = systemParts(system);
    const style = sharedStyle(system);
    const fill = (name: string) => {

        const part = parts.get(name);

        return part && markedSource(system, { ...part, prefix: "s" });
    };

    // Right at the start of the head: the page's own styles come after it, so they win.
    const tags = readSource(page).filter(one => one.kind === "tag");
    const at = (tags.find(one => one.name === "head") ?? tags.find(one => one.name === "html"))?.end ?? /^\s*<!doctype[^>]*>/i.exec(page)?.[0].length ?? 0;

    return markedSource(page, { end: at, fill })
        + (style ? `<style data-eesha-system>${system.slice(style.start, style.end)}</style>` : "")
        + markedSource(page, { start: at, fill });
}

/** How often each component is used on a page, with those inside the parts that are put into it. */
export function partsUsed(page: string, system: string): Map<string, number> {

    const parts = systemParts(system);
    const used = new Map<string, number>();
    const inSystem = readSource(system);

    const count = (tag: Tag) => {

        for (const name of new Set(tag.attributes.class?.value.split(/\s+/)))
            if (parts.has(name))
                used.set(name, (used.get(name) ?? 0) + 1);
    };

    for (const one of readSource(page)) {

        if (one.kind !== "tag")
            continue;

        const name = one.attributes["data-use"]?.value;
        const part = name === undefined ? undefined : parts.get(name);

        if (!part) {

            count(one);
            continue;
        }

        const inside = inSystem.filter((tag): tag is Tag => tag.kind === "tag" && tag.start >= part.start && tag.end <= part.end);

        // A part with a class of its own name is counted by that class.
        if (!inside[0]?.attributes.class?.value.split(/\s+/).includes(name!))
            used.set(name!, (used.get(name!) ?? 0) + 1);

        inside.forEach(count);
    }

    return used;
}

/** The place after what starts at `at`: a comment, a string, a pair of brackets with all in it, or one letter. */
function past(css: string, at: number): number {

    const one = css[at]!;

    if (css.startsWith("/*", at)) {

        const end = css.indexOf("*/", at + 2);

        return end < 0 ? css.length : end + 2;
    }

    if (one === "\\")
        return Math.min(at + 2, css.length);

    if (one === "\"" || one === "'") {

        for (at++; at < css.length && css[at] !== one; at++)
            if (css[at] === "\\")
                at++;

        return Math.min(at + 1, css.length);
    }

    const close = one === "(" ? ")" : one === "[" ? "]" : one === "{" ? "}" : undefined;

    if (!close)
        return at + 1;

    for (at++; at < css.length && css[at] !== close;)
        at = past(css, at);

    return Math.min(at + 1, css.length);
}

const clean = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").trim();

/** The rules of a style, with where the inside of each one is. Those inside an @media are not read. */
function readRules(css: string): { selector: string; start: number; end: number }[] {

    const rules: { selector: string; start: number; end: number }[] = [];

    for (let at = 0, from = 0; at < css.length;) {

        const end = past(css, at);

        if (css[at] === "{") {

            if (css[end - 1] !== "}" || end - 1 === at)
                break;

            rules.push({ selector: clean(css.slice(from, at)), start: at + 1, end: end - 1 });
            from = end;

        } else if (css[at] === ";")
            from = end;

        at = end;
    }

    return rules;
}

interface Declaration {
    name: string;

    /** From its name to after its ";". */
    start: number;
    end: number;

    valueStart: number;
    valueEnd: number;
}

/** The styles one rule sets, with their places. Rules inside it are skipped. */
function readDeclarations(css: string, start: number, end: number): Declaration[] {

    const found: Declaration[] = [];

    let from: number | undefined;
    let colon: number | undefined;

    const add = (to: number, after: number) => {

        if (from !== undefined && colon !== undefined) {

            const value = css.slice(colon + 1, to);

            found.push({
                name: clean(css.slice(from, colon)), start: from, end: after,
                valueStart: colon + 1 + (value.length - value.trimStart().length), valueEnd: colon + 1 + value.trimEnd().length
            });
        }

        from = colon = undefined;
    };

    for (let at = start; at < end;) {

        const one = css[at]!;
        const next = past(css, at);

        if (one === ";")
            add(at, next);
        else if (one === "{")
            // A rule inside this one: what was read is its selector.
            from = colon = undefined;
        else if (from === undefined) {

            if (!/\s/.test(one) && !css.startsWith("/*", at))
                from = at;

        } else if (one === ":" && colon === undefined)
            colon = at;

        at = next;
    }

    add(end, end);

    return found;
}

/** A change to the design system: a component's styles, or one named value. */
export type SystemChange = { part: string; set: Record<string, string> } | { token: string; value: string };

/** The system's file with one change made. Everything after `after` moved by `by`. Nothing: that component or value is not in it. */
export function changedSystem(source: string, change: SystemChange): { source: string; after: number; by: number } | undefined {

    const style = sharedStyle(source);

    if (!style)
        return undefined;

    const css = source.slice(style.start, style.end);

    const put = (start: number, end: number, text: string) => {

        const changed = css.slice(0, start) + text + css.slice(end);

        return { source: source.slice(0, style.start) + changed + source.slice(style.end), after: style.start, by: changed.length - css.length };
    };

    if ("token" in change) {

        const there = readRules(css).filter(rule => rule.selector === ":root")
            .flatMap(rule => readDeclarations(css, rule.start, rule.end)).filter(one => one.name === change.token).pop();

        return there && put(there.valueStart, there.valueEnd, change.value);
    }

    if (!systemParts(source).has(change.part))
        return undefined;

    const rule = readRules(css).filter(one => one.selector === `.${change.part}`).pop();
    const lines = Object.entries(change.set).map(([name, value]) => `${name}: ${value};`);

    if (!rule)
        return put(css.trimEnd().length, css.length, `\n.${change.part} {\n  ${lines.join("\n  ")}\n}\n`);

    const body = css.slice(rule.start, rule.end);

    // The old ones go, and the new ones go last, so they win over a short form such as "padding".
    const kept = readDeclarations(css, rule.start, rule.end).filter(one => Object.hasOwn(change.set, one.name.toLowerCase())).reverse().reduce((text, one) => {

        const before = text.slice(0, one.start - rule.start);

        return before.trimEnd() + text.slice(one.end - rule.start);

    }, body).trimEnd();

    const indent = /\n([ \t]*)\S/.exec(body)?.[1];
    const space = indent === undefined ? " " : `\n${indent}`;
    const tail = /\s*$/.exec(body)![0];

    return put(rule.start, rule.end, kept + (kept && !/[;}]$/.test(kept) ? ";" : "") + lines.map(line => space + line).join("") + (tail || " "));
}
