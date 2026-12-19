/*
 * A design: one HTML page the AI made, in the session's artifacts folder
 * (server/artifacts.ts). The page shows it as a tab, in a frame of its
 * own (web/editorArea/DesignTab.tsx). This is what both sides and the
 * script in the frame (server/designScript.ts) agree on.
 */

/** The end of an artifacts folder's name: `<session id>-artifacts`. */
export const ARTIFACTS_END = "-artifacts";

/** The name of the tab with a session's designs. */
export const DESIGN_TITLE = "Design";

/** Whether a file name is a design's: an HTML page. */
export function isHtmlName(name: string): boolean {

    return /\.html?$/i.test(name);
}

/** Whether a full path is a design in some session's artifacts folder. */
export function isDesignPath(file: string): boolean {

    return /[\\/]sessions[\\/][^\\/]+-artifacts[\\/][^\\/]+\.html?$/i.test(file);
}

/** The file with the design system of a session: what its pages share (server/designSystem.ts). It is a page in the same tab. */
export const SYSTEM_FILE = "design-system.html";

/** Whether a full path is a session's design system. */
export function isSystemPath(file: string): boolean {

    return pageFile(file).toLowerCase() === SYSTEM_FILE;
}

/** Whether a text can name a component of a design system: `quiet-button`, its class. */
export function isPartName(name: unknown): name is string {

    return typeof name === "string" && /^[a-z][a-z0-9_-]{0,40}$/i.test(name);
}

/** Whether a text can name a value of a design system: `--color-primary`. */
export function isTokenName(name: unknown): name is string {

    return typeof name === "string" && /^--[a-z0-9_-]{1,60}$/i.test(name);
}

const TOKEN_KINDS = ["color", "text", "space", "corner"] as const;

/** What a named value is for. */
export type TokenKind = typeof TOKEN_KINDS[number];

/** A named value of the design system: a colour as `#rrggbb`, or a size such as `12px`. */
export interface DesignToken {
    name: string;
    kind: TokenKind;
    value: string;
}

/** A named value's name for a person: `--color-primary` is "Primary". */
export function tokenName(name: string): string {

    const bare = name.replace(/^--/, "");

    return designName(bare.replace(/^(colou?r|font-size|font|text|size|spacing|space|gap|corner|radius|rounded)-(?=.)/i, ""));
}

/** How often a component of the design system is used, over all pages. */
export interface PartUse {
    name: string;
    times: number;
    pages: number;
}

/** A colour or a size in a page that is not a value of the design system, and a part that has it. */
export interface LooseValue {
    selector: string;
    tag: string;
    kind: TokenKind;
    value: string;
}

/** A design's name for a person: `login-page.html` is "Login page". */
export function designName(file: string): string {

    const name = (file.split(/[\\/]/).pop() ?? file).replace(/\.html?$/i, "").replace(/[-_]+/g, " ").trim();

    return name ? name.charAt(0).toUpperCase() + name.slice(1) : "Design";
}

const PART_NAMES: readonly (readonly [RegExp, string])[] = [
    [/^body$/, "Whole design"],
    [/^h[1-6]$/, "Heading"],
    [/^(p|span|strong|b|em|i|small|label|blockquote|time)$/, "Text"],
    [/^button$/, "Button"],
    [/^a$/, "Link"],
    [/^(img|svg|picture|canvas|video|path|g|circle|rect|line|polyline|polygon|ellipse|use)$/, "Picture"],
    [/^(input|textarea|select)$/, "Field"],
    [/^(ul|ol)$/, "List"],
    [/^li$/, "List item"],
    [/^(table|thead|tbody|tr)$/, "Table"],
    [/^(td|th)$/, "Table cell"],
    [/^nav$/, "Menu"],
    [/^header$/, "Header"],
    [/^footer$/, "Footer"],
    [/^form$/, "Form"]
];

/** What a person calls a part, by its tag: `h1` is "Heading". Anything that only holds others is a "Box". */
export function partName(tag: string): string {

    return PART_NAMES.find(([tags]) => tags.test(tag))?.[1] ?? "Box";
}

/** A design's screen sizes. */
export type DesignScreen = "desktop" | "tablet" | "phone";

/** One page of a session's design. `screen`: the size the AI made it for, when it said so. */
export interface DesignPage {
    path: string;
    screen?: DesignScreen;
}

/** All pages as they were after a change (server/designVersions.ts). The last one is what they are now. */
export interface DesignVersion {
    n: number;

    /** Who made it: they were there before versions were kept, the AI, the person by hand, or an older version was brought back. */
    kind: "start" | "ai" | "hand" | "back";

    /** When, in ms. */
    at: number;

    /** The start of the message the AI worked on. */
    text?: string;

    /** The version that was brought back. */
    of?: number;

    pages: DesignPage[];
}

/** A version's name for a person, after its number. */
export function versionName(version: DesignVersion): string {

    switch (version.kind) {

        case "start":
            return "As it was";

        case "hand":
            return "Your changes";

        case "back":
            return `Back to version ${version.of}`;

        default:
            return version.text ?? "The AI's change";
    }
}

/** The file's own name, as a link in a design has it. */
export function pageFile(path: string): string {

    return path.split(/[\\/]/).pop() ?? path;
}

/** How the next page comes in when a link of the prototype is clicked. The first is used when the design does not say. */
export const GO_WAYS = ["dissolve", "instant", "from-right", "from-left", "from-bottom"] as const;

export type GoWay = typeof GO_WAYS[number];

/** Where a click on a part leads in the prototype: a page's file name, or "back". */
export interface DesignLink {
    to: string;
    how: GoWay;
}

/** A linked part that shows in its page, in the page's px, for the arrows between pages. */
export interface LinkSpot {
    to: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A page's file name, as a link may have it: no folder in it, and nothing that ends an HTML attribute. */
export function isPageName(name: unknown): name is string {

    return typeof name === "string" && name.length <= 120 && /^[^\\/:*?"<>|\u0000-\u001f]+\.html?$/i.test(name);
}

/** The styles that are a number of px, or a weight. */
const NUMBERS = [
    "font-size", "font-weight", "padding-top", "padding-left", "margin-top", "margin-bottom", "border-radius"
] as const;

/** What a part looks like now, by style name: what the controls beside the design show. */
export type DesignLook = Record<typeof NUMBERS[number], number> & {

    /** `#rrggbb`, or "transparent". */
    "color": string;
    "background-color": string;

    "text-align": "left" | "center" | "right";

    /** The space between the things in it. Nothing: it does not lay them out in a row or a grid. */
    "gap": number | null;
};

/** The part of a design the person clicked. */
export interface DesignPart {

    /** Where it is in the page, as a CSS selector. */
    selector: string;

    /** Its HTML tag, such as `button`. */
    tag: string;

    /** The start of the text it shows. May be empty. */
    text: string;

    /** Its size in the design, in px. */
    width: number;
    height: number;

    /** It is written in the file, so it can be changed by hand. Not so: the design's own script made it. */
    editable: boolean;

    look: DesignLook;

    /** Where a click on it leads in the prototype. Nothing: nowhere. */
    link?: DesignLink;

    /** The component of the design system it is, by its class. */
    component?: string;

    /** It lies in this part of the design system's file, which is put into every page that uses it. */
    shared?: string;

    /** It has a look of its own, written on it, which Reset takes away. */
    own?: boolean;

    /** It is one of the named values the design system's page shows. */
    token?: string;

    /** The named values it has, by style. */
    named?: Readonly<Record<string, string>>;
}

/** A change made by hand, for the file: see `checkChange` in server/designSource.ts, which checks it. */
export interface DesignEdit {

    /** Names the file's text the change was made on. */
    stamp: string;

    /** It is for the design system's file, not for the page's own. The stamp is then that file's. */
    system?: true;

    /** The place in the file. Not there for a component or a named value. */
    at?: number;
    text?: string;
    set?: Record<string, string>;

    /** The component whose styles are set, everywhere. */
    part?: string;

    /** The named value that gets a new `value`. */
    token?: string;
    value?: string;

    /** The part's own look is taken away. */
    clear?: true;

    /** Where a click leads. An empty `to`: the part's own link is taken away. */
    link?: { to: string; how: string };
}

/** What the script in the frame tells the page. */
export type FromDesign =

    /**
     * The design is drawn and the script listens. `undo`: the number of
     * the last change by hand that can be taken back, larger for a later
     * one; 0 when there is none. `system`: the same for the design system.
     */
    | { eesha: "design.ready"; undo: number; system: number }

    /** The named values of the design system, when there is one. */
    | { eesha: "design.system"; tokens: DesignToken[] }

    /** What in the page is not in the design system, when the page asked for it. */
    | { eesha: "design.loose"; loose: LooseValue[] }

    /** A change for everywhere would not show on the picked part. `own`: because of its own look; otherwise the page has a stronger style for it. */
    | { eesha: "design.stuck"; own: boolean }

    /** The design was scrolled. */
    | { eesha: "design.scroll"; x: number; y: number }

    /** A part was clicked (`clicked`), or the picked part changed. */
    | ({ eesha: "design.picked"; clicked: boolean } & DesignPart)

    /** The part that was picked before the design was drawn again is not in it any more. */
    | { eesha: "design.gone" }

    /** A text was double-clicked, and is being retyped in the frame. */
    | { eesha: "design.typing" }

    /** A text was double-clicked that cannot be retyped: the design's own script made it. */
    | { eesha: "design.fixed" }

    /** The linked parts that show, when the page asked for them. */
    | { eesha: "design.links"; links: LinkSpot[] }

    /** In the prototype, a link was clicked. */
    | ({ eesha: "design.go" } & DesignLink)

    /** Ctrl and the wheel over the design: the canvas zooms. */
    | { eesha: "design.wheel"; by: number }

    /** A change by hand, to be saved. The script sends the next one after `design.saved`. */
    | ({ eesha: "design.edit" } & DesignEdit);

/** What the page tells the script in the frame. */
export type ToDesign =

    | {
        eesha: "design.state";

        /** It is played as a prototype: clicks work, links go to other pages, and nothing can be picked. */
        playing: boolean;

        /** Drawn as on a phone or a tablet: with no scrollbars. */
        touch: boolean;

        /** Tell the page which linked parts show. */
        links: boolean;

        /** Nothing may be changed by hand now: the AI works. */
        locked: boolean;

        /** It is an older version: it can be looked at and scrolled, and nothing in it can be picked. */
        still: boolean;

        /** Tell the page what is not in the design system. */
        check: boolean;

        /** How large the design is drawn: 1 is its own size. The mark's line stays as thick at every size. */
        zoom: number;

        /** Scroll here: where the design was before it was drawn again. */
        scroll?: { x: number; y: number };

        /** Pick this part again. */
        select?: string;
    }

    /** Set styles on the picked part. `everywhere`: on its component. */
    | { eesha: "design.style"; set: Record<string, string>; everywhere: boolean }

    /** Give the picked named value this value. */
    | { eesha: "design.value"; value: string }

    /** Take away the picked part's own look. */
    | { eesha: "design.reset" }

    /** Pick this part and scroll to it, as if it was clicked. */
    | { eesha: "design.pick"; selector: string }

    /** Nothing is picked any more. */
    | { eesha: "design.drop" }

    /** Link the picked part to a page. An empty `to`: no link. */
    | { eesha: "design.link"; to: string; how: GoWay }

    /** Pick the part around the picked one. */
    | { eesha: "design.up" }

    /** A change is in the file: everything after `after` moved by `by`. With no stamp: it was not saved. */
    | { eesha: "design.saved"; stamp?: string; after?: number; by?: number };

const SELECTOR_MAX = 400;
const TEXT_MAX = 120;

/** On one line, with no backtick, and not longer than `most`. */
function oneLine(value: unknown, most: number): string {

    const text = typeof value === "string" ? value.replace(/[\s\u0000-\u001f`]+/g, " ").trim() : "";

    return text.length > most ? `${text.slice(0, most - 1)}…` : text;
}

const isWay = (value: unknown): value is GoWay => GO_WAYS.includes(value as GoWay);

/** A link, checked. Nothing: it leads nowhere. */
function readLink(value: unknown): DesignLink | undefined {

    const link = (value ?? {}) as Record<string, unknown>;

    return link.to === "back" || isPageName(link.to) ? { to: link.to, how: isWay(link.how) ? link.how : GO_WAYS[0] } : undefined;
}

const LINKS_MAX = 60;
const TOKENS_MAX = 200;
const LOOSE_MAX = 100;

const isKind = (value: unknown): value is TokenKind => TOKEN_KINDS.includes(value as TokenKind);

const isTag = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9-]{0,40}$/i.test(value);

/** The objects of a list, at most so many. */
const rows = (value: unknown, most: number): Record<string, unknown>[] =>
    (Array.isArray(value) ? value as Record<string, unknown>[] : []).slice(0, most).filter(one => one && typeof one === "object");

/** What a part has from the design system, checked. */
function readSystemPart(said: Record<string, unknown>): Pick<DesignPart, "component" | "shared" | "own" | "token" | "named"> {

    const named = said.named && typeof said.named === "object" ? Object.entries(said.named).filter(([, name]) => isTokenName(name)).slice(0, 20) : [];

    return {
        ...(isPartName(said.component) ? { component: said.component } : {}),
        ...(isPartName(said.shared) ? { shared: said.shared } : {}),
        ...(said.own === true ? { own: true } : {}),
        ...(isTokenName(said.token) ? { token: said.token } : {}),
        ...(named.length ? { named: Object.fromEntries(named) as Record<string, string> } : {})
    };
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const isColour = (value: unknown): value is string => typeof value === "string" && /^(#[0-9a-f]{6}|transparent)$/.test(value);

function readLook(value: unknown): DesignLook | undefined {

    const look = (value ?? {}) as Record<string, unknown>;
    const align = look["text-align"];
    const gap = look["gap"];

    if (!isColour(look["color"]) || !isColour(look["background-color"]) || !NUMBERS.every(name => isNumber(look[name]))
        || (align !== "left" && align !== "center" && align !== "right") || (gap !== null && !isNumber(gap)))
        return undefined;

    return {
        ...Object.fromEntries(NUMBERS.map(name => [name, look[name]])) as Record<typeof NUMBERS[number], number>,
        "color": look["color"], "background-color": look["background-color"], "text-align": align, "gap": gap
    };
}

/**
 * A message from the frame, checked. The design's own scripts can send
 * any message too, so nothing in it is trusted: wrong shapes are dropped,
 * and texts are cut and put on one line. A change by hand is checked by
 * the server, which makes it.
 */
export function readFromDesign(value: unknown): FromDesign | undefined {

    if (!value || typeof value !== "object")
        return undefined;

    const said = value as Record<string, unknown>;

    switch (said.eesha) {

        case "design.ready":
            return { eesha: said.eesha, undo: isNumber(said.undo) ? said.undo : 0, system: isNumber(said.system) ? said.system : 0 };

        case "design.system":
            return {
                eesha: said.eesha,
                tokens: rows(said.tokens, TOKENS_MAX).flatMap(({ name, kind, value }) =>
                    isTokenName(name) && isKind(kind) && typeof value === "string" && (kind === "color" ? isColour(value) : /^\d{1,4}(\.\d{1,2})?px$/.test(value)) ? [{ name, kind, value }] : [])
            };

        case "design.loose":
            return {
                eesha: said.eesha,
                loose: rows(said.loose, LOOSE_MAX).flatMap(one => {

                    const selector = oneLine(one.selector, SELECTOR_MAX);
                    const value = oneLine(one.value, 40);

                    return selector && value && isKind(one.kind) ? [{ selector, tag: isTag(one.tag) ? one.tag.toLowerCase() : "div", kind: one.kind, value }] : [];
                })
            };

        case "design.stuck":
            return { eesha: said.eesha, own: said.own === true };

        case "design.gone":
        case "design.typing":
        case "design.fixed":
            return { eesha: said.eesha };

        case "design.scroll":
            return isNumber(said.x) && isNumber(said.y) ? { eesha: said.eesha, x: said.x, y: said.y } : undefined;

        case "design.wheel":
            return isNumber(said.by) ? { eesha: said.eesha, by: said.by } : undefined;

        case "design.go": {

            const link = readLink(said);

            return link && { eesha: said.eesha, ...link };
        }

        case "design.links":
            return {
                eesha: said.eesha,
                links: (Array.isArray(said.links) ? said.links as Record<string, unknown>[] : []).slice(0, LINKS_MAX).flatMap(one =>
                    one && isPageName(one.to) && isNumber(one.x) && isNumber(one.y) && isNumber(one.width) && isNumber(one.height)
                        ? [{ to: one.to, x: one.x, y: one.y, width: one.width, height: one.height }]
                        : [])
            };

        case "design.edit":
            return typeof said.stamp === "string" && (isNumber(said.at) || isPartName(said.part) || isTokenName(said.token))
                ? {
                    eesha: said.eesha, stamp: said.stamp,
                    ...(said.system === true ? { system: true as const } : {}),
                    ...(isNumber(said.at) ? { at: said.at } : {}),
                    ...(isPartName(said.part) ? { part: said.part } : {}),
                    ...(isTokenName(said.token) ? { token: said.token } : {}),
                    ...(typeof said.value === "string" ? { value: said.value } : {}),
                    ...(said.clear === true ? { clear: true as const } : {}),
                    ...(typeof said.text === "string" ? { text: said.text } : {}),
                    ...(said.set && typeof said.set === "object" ? { set: said.set as Record<string, string> } : {}),
                    ...(said.link && typeof said.link === "object" ? { link: said.link as { to: string; how: string } } : {})
                }
                : undefined;

        case "design.picked": {

            const selector = oneLine(said.selector, SELECTOR_MAX);
            const look = readLook(said.look);
            const link = readLink(said.link);
            const tag = isTag(said.tag) ? said.tag.toLowerCase() : "div";

            return selector && look && isNumber(said.width) && isNumber(said.height)
                ? { eesha: said.eesha, clicked: said.clicked === true, selector, tag, text: oneLine(said.text, TEXT_MAX), width: said.width, height: said.height, editable: said.editable === true, look, ...(link ? { link } : {}), ...readSystemPart(said) }
                : undefined;
        }

        default:
            return undefined;
    }
}

/** A comment as the message the session's AI gets: which design, which part, how wide it was shown, and the person's words. */
export function designComment(file: string, part: Pick<DesignPart, "selector" | "text" | "component" | "shared" | "token">, comment: string, width: number): string {

    if (part.token)
        return `Comment on the design \`${file}\`, on its value \`${part.token}\`:\n\n${comment.trim()}`;

    const shows = part.text ? `, which shows "${part.text}"` : "";

    const from = [
        ...(part.component ? [`is the component \`${part.component}\``] : []),
        ...(part.shared ? [`comes from the part \`${part.shared}\` in ${SYSTEM_FILE}`] : [])
    ].join(" and ");

    return `Comment on the design \`${file}\`, on the part \`${part.selector}\`${shows}${from ? `, which ${from}` : ""}, seen at ${width} px wide:\n\n${comment.trim()}`;
}
