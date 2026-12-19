import * as crypto from "crypto";

import { GO_WAYS, type GoWay, isPageName, isPartName, isTokenName } from "../shared/design";
import type { SystemChange } from "./designSystem";

/*
 * Changing a design by hand: the person retypes a text or picks a colour
 * in the design's tab, and the same change is made in its HTML file, with
 * nothing else in the file touched.
 *
 * To find the place in the file again, the page that goes to the frame
 * carries marks (`markedSource`): each start tag says where it is in the
 * file, and a comment before each text says where the text is. The file
 * itself never has them. What the design's own scripts make has no mark,
 * so it cannot be changed by hand.
 */

/** The attributes a change by hand writes: the style, where a click leads, and how the next page comes in. */
const OURS = ["style", "data-go", "data-go-with"] as const;

type Our = typeof OURS[number];

/** The attributes that are read: ours, and those that say what comes from the design system (designSystem.ts). */
const READ = [...OURS, "class", "data-part", "data-use", "data-system"] as const;

/** A start tag: where it starts, where its name and the tag end, and those attributes it has. */
export interface Tag {
    kind: "tag";
    name: string;
    start: number;
    nameEnd: number;
    end: number;
    attributes: Partial<Record<typeof READ[number], { start: number; end: number; value: string }>>;
}

/** An end tag. */
interface End {
    kind: "end";
    name: string;
    start: number;
    end: number;
}

/** A text with something in it, from one tag to the next. */
interface Text {
    kind: "text";
    start: number;
    end: number;
}

/** What is inside these is not HTML, so nothing in them is marked. */
const RAW = new Set(["script", "style", "textarea", "title", "iframe", "noscript", "noembed", "noframes", "xmp"]);

const isSpace = (one: string | undefined) => one !== undefined && /[ \t\r\n\f]/.test(one);

/** The tags and texts of an HTML file, in order. Reading stops at a tag that never ends. */
export function readSource(source: string): (Tag | Text | End)[] {

    const found: (Tag | Text | End)[] = [];

    let at = 0;
    let textFrom = 0;

    const endText = (to: number) => {

        if (/[^ \t\r\n\f]/.test(source.slice(textFrom, to)))
            found.push({ kind: "text", start: textFrom, end: to });
    };

    while (at < source.length) {

        const open = source.indexOf("<", at);

        if (open < 0)
            break;

        const next = source[open + 1] ?? "";

        // A "<" that starts no tag is text.
        if (!/[a-zA-Z/!?]/.test(next)) {

            at = open + 1;
            continue;
        }

        endText(open);

        if (next === "!" || next === "?" || next === "/") {

            const comment = source.startsWith("<!--", open);
            const end = source.indexOf(comment ? "-->" : ">", open + (comment ? 4 : 2));

            if (end < 0)
                return found;

            at = textFrom = end + (comment ? 3 : 1);

            if (next === "/")
                found.push({ kind: "end", name: /^[^\s/>]*/.exec(source.slice(open + 2, end))![0].toLowerCase(), start: open, end: at });

            continue;
        }

        const tag = readTag(source, open);

        if (!tag)
            return found;

        found.push(tag);
        at = textFrom = tag.end;

        if (RAW.has(tag.name)) {

            const close = new RegExp(`</${tag.name}(?=[\\s/>])`, "gi");

            close.lastIndex = at;

            const shut = close.exec(source);

            if (!shut)
                return found;

            at = textFrom = shut.index;
        }
    }

    endText(source.length);

    return found;
}

function readTag(source: string, start: number): Tag | undefined {

    let at = start + 1;

    while (at < source.length && !isSpace(source[at]) && source[at] !== "/" && source[at] !== ">")
        at++;

    const nameEnd = at;
    const tagName = source.slice(start + 1, nameEnd).toLowerCase();
    const attributes: Tag["attributes"] = {};

    while (at < source.length) {

        if (source[at] === ">")
            return { kind: "tag", name: tagName, start, nameEnd, end: at + 1, attributes };

        if (isSpace(source[at]) || source[at] === "/") {

            at++;
            continue;
        }

        const from = at++;

        while (at < source.length && !isSpace(source[at]) && !/[/>=]/.test(source[at]!))
            at++;

        const name = source.slice(from, at).toLowerCase();
        const read = READ.find(one => one === name);
        let valueAt = at;

        while (isSpace(source[valueAt]))
            valueAt++;

        if (source[valueAt] !== "=") {

            if (read)
                attributes[read] ??= { start: from, end: at, value: "" };

            continue;
        }

        valueAt++;

        while (isSpace(source[valueAt]))
            valueAt++;

        const quote = source[valueAt];
        let value: string;

        if (quote === "\"" || quote === "'") {

            const shut = source.indexOf(quote, valueAt + 1);

            if (shut < 0)
                return undefined;

            value = source.slice(valueAt + 1, shut);
            at = shut + 1;

        } else {

            at = valueAt;

            while (at < source.length && !isSpace(source[at]) && source[at] !== ">")
                at++;

            value = source.slice(valueAt, at);
        }

        // The first one counts, as in a browser.
        if (read)
            attributes[read] ??= { start: from, end: at, value };
    }

    return undefined;
}

/** These have no end tag. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** Where the element of a start tag ends. Nothing: it has no end tag. */
export function elementEnd(all: readonly (Tag | Text | End)[], tag: Tag): number | undefined {

    if (VOID.has(tag.name))
        return tag.end;

    let open = 1;

    for (const one of all)
        if (one.start >= tag.end && one.kind !== "text" && one.name === tag.name) {

            open += one.kind === "tag" ? 1 : -1;

            if (!open)
                return one.end;
        }

    return undefined;
}

/**
 * The file's text with the marks in it, for the frame. `start`, `end`:
 * only this piece of it. `prefix`: put before the places in the marks.
 * `fill`: what comes in the place of an element with that data-use.
 */
export function markedSource(source: string, { start = 0, end = source.length, prefix = "", fill }: {
    start?: number;
    end?: number;
    prefix?: string;
    fill?(name: string): string | undefined;
} = {}): string {

    const all = readSource(source);
    let marked = "";
    let done = start;

    for (const one of all) {

        if (one.kind === "end" || one.start < done || one.end > end)
            continue;

        const use = one.kind === "tag" ? one.attributes["data-use"]?.value : undefined;
        const filled = use === undefined ? undefined : fill?.(use);
        const after = filled === undefined ? undefined : elementEnd(all, one as Tag);

        if (after !== undefined) {

            marked += source.slice(done, one.start) + filled;
            done = after;
            continue;
        }

        // A browser drops a line break right after <pre>: the mark goes after it, so it still does.
        const place = one.kind === "tag" ? one.nameEnd : one.start + (/^\r?\n/.exec(source.slice(one.start, one.start + 2))?.[0].length ?? 0);

        marked += source.slice(done, place) + (one.kind === "tag" ? ` data-eesha-at="${prefix}${one.start}"` : `<!--eesha:${prefix}${one.start}-->`);
        done = place;
    }

    return marked + source.slice(done, end);
}

/** Short and different for every text: a change made to an older text is refused. */
export function stampOf(source: string): string {

    return crypto.createHash("sha256").update(source).digest("hex").slice(0, 24);
}

/** A number of px with at most 4 digits, such as `12px`. `-` too where `signed`. */
const px = (signed = false) => signed ? /^-?\d{1,4}(\.\d{1,2})?px$/ : /^\d{1,4}(\.\d{1,2})?px$/;
const COLOUR = /^(#[0-9a-f]{6}|transparent)$/;

/** A named value of the design system, which any style below may have. */
const NAMED = /^var\((--[a-z0-9_-]{1,60})\)$/i;

/** The styles a person can set by hand, and what each may be. Anything else is refused. */
const STYLES: Readonly<Record<string, RegExp>> = {
    "color": COLOUR,
    "background-color": COLOUR,
    "background-image": /^none$/,
    "font-size": px(),
    "font-weight": /^[1-9]00$/,
    "text-align": /^(left|center|right)$/,
    "padding-top": px(),
    "padding-right": px(),
    "padding-bottom": px(),
    "padding-left": px(),
    "margin-top": px(true),
    "margin-bottom": px(true),
    "gap": px(),
    "border-radius": px()
};

/** What Reset takes out of a part's own style: those styles, and the short forms that set them. */
const OWN_LOOK = new Set([...Object.keys(STYLES), "padding", "margin", "background", "font"]);

/** Styles the page sent. */
const isSet = (value: unknown): value is Record<string, string> => {

    const set = value && typeof value === "object" ? Object.entries(value as Record<string, unknown>) : [];

    return set.length > 0 && set.every(([name, one]) => Object.hasOwn(STYLES, name) && typeof one === "string" && (STYLES[name]!.test(one) || NAMED.test(one)));
};

/**
 * One change by hand: a new text at a text's mark, or styles or a link at
 * a tag's mark, or a tag's own look taken away. An empty `to` takes the
 * link away. The last ones are for the design system's file alone.
 */
export type DesignChange = SystemChange | { at: number; clear: true } | { at: number; text: string } | { at: number; set: Record<string, string> } | { at: number; link: { to: string; how: string } };

/** A change the page sent, checked. */
export function checkChange(value: unknown): DesignChange | undefined {

    const sent = value as { at?: unknown; text?: unknown; set?: unknown; link?: unknown; clear?: unknown; part?: unknown; token?: unknown; value?: unknown } | null | undefined;

    if (!sent || typeof sent !== "object")
        return undefined;

    if (sent.part !== undefined)
        return isPartName(sent.part) && isSet(sent.set) ? { part: sent.part, set: { ...sent.set } } : undefined;

    if (sent.token !== undefined)
        return isTokenName(sent.token) && typeof sent.value === "string" && (/^#[0-9a-f]{6}$/.test(sent.value) || px().test(sent.value))
            ? { token: sent.token, value: sent.value }
            : undefined;

    if (typeof sent.at !== "number" || !Number.isInteger(sent.at) || sent.at < 0)
        return undefined;

    if (sent.clear === true)
        return { at: sent.at, clear: true };

    if (typeof sent.text === "string")
        return sent.text.trim() && sent.text.length <= 20_000 ? { at: sent.at, text: sent.text.trim() } : undefined;

    if (sent.link && typeof sent.link === "object") {

        const { to, how } = sent.link as { to?: unknown; how?: unknown };

        return (to === "" || to === "back" || to === "none" || isPageName(to)) && GO_WAYS.includes(how as GoWay)
            ? { at: sent.at, link: { to, how: how as string } }
            : undefined;
    }

    return isSet(sent.set) ? { at: sent.at, set: { ...sent.set } } : undefined;
}

/**
 * The file's text with one change made. `by`: how far everything after
 * the mark moved, so the frame moves its marks too. Nothing: no tag or
 * text starts there.
 */
export function changedSource(source: string, change: Exclude<DesignChange, SystemChange>): { source: string; after: number; by: number } | undefined {

    const isText = "text" in change;
    const one = readSource(source).find(found => found.start === change.at && found.kind === (isText ? "text" : "tag"));

    if (!one || one.kind === "end")
        return undefined;

    if (one.kind === "text") {

        const whole = source.slice(one.start, one.end);

        // The spaces around a text stay: they keep it apart from what is beside it.
        const from = one.start + /^[ \t\r\n\f]*/.exec(whole)![0].length;
        const to = one.end - /[ \t\r\n\f]*$/.exec(whole)![0].length;
        const put = (change as { text: string }).text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

        return { source: source.slice(0, from) + put + source.slice(to), after: change.at, by: put.length - (to - from) };
    }

    const set: Partial<Record<Our, string | undefined>> = "link" in change
        ? {
            "data-go": change.link.to.replaceAll("&", "&amp;") || undefined,
            // Nothing to say for the way a page comes in by itself.
            "data-go-with": isLinked(change.link.to) && change.link.how !== GO_WAYS[0] ? change.link.how : undefined
        }
        : "clear" in change
            ? { style: withStyles(one.attributes.style?.value ?? "", {}, OWN_LOOK) || undefined }
            : { style: withStyles(one.attributes.style?.value ?? "", (change as { set: Record<string, string> }).set) };

    const changed = withAttributes(source, one, set);

    return { source: changed, after: change.at, by: changed.length - source.length };
}

const isLinked = (to: string) => to !== "" && to !== "none";

/** The file's text with some attributes of one tag set, or taken away where the value is nothing. */
function withAttributes(source: string, tag: Tag, set: Partial<Record<Our, string | undefined>>): string {

    const edits = (Object.keys(set) as Our[]).flatMap(name => {

        const there = tag.attributes[name];
        const value = set[name];

        if (value === undefined)
            // With the space before it.
            return there ? [{ from: isSpace(source[there.start - 1]) ? there.start - 1 : there.start, to: there.end, put: "" }] : [];

        return [there ? { from: there.start, to: there.end, put: `${name}="${value}"` } : { from: tag.nameEnd, to: tag.nameEnd, put: ` ${name}="${value}"` }];
    });

    // From the last to the first, so the places before stay right. Reversed: two new ones at one place keep their order.
    return edits.reverse().sort((a, b) => b.from - a.from).reduce((text, one) => text.slice(0, one.from) + one.put + text.slice(one.to), source);
}

/** A style attribute's text with some styles set, and those in `drop` gone: the rest stays as written, and the new ones go last, so they win. */
function withStyles(written: string, set: Readonly<Record<string, string>>, drop: ReadonlySet<string> = new Set(Object.keys(set))): string {

    // Cut at each ";" outside quotes and brackets: a data: address has one inside. "&quot;" has one too.
    const parts = written.match(/(?:&[a-z0-9#]+;|"[^"]*"|'[^']*'|\([^)]*\)|[^;])+/gi) ?? [];
    const kept = parts.map(part => part.trim()).filter(part => part && !drop.has(part.split(":")[0]!.trim().toLowerCase()));

    return [...kept, ...Object.entries(set).map(([name, value]) => `${name}: ${value}`)].join("; ").replaceAll("\"", "&quot;");
}
