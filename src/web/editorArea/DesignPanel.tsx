import { type ReactNode, useState } from "react";

import { Button, CommentBox, EditorIconButton, Input, SegmentSwitch, Select } from "../../view/ui";
import {
    type DesignLink, type DesignLook, designName, type DesignPage, type DesignPart, type DesignToken, GO_WAYS, type GoWay, type LooseValue, pageFile, partName, type PartUse,
    type TokenKind, tokenName
} from "../../shared/design";

const WEIGHTS = [
    { name: "Light", weight: 300 }, { name: "Normal", weight: 400 }, { name: "Medium", weight: 500 },
    { name: "Semibold", weight: 600 }, { name: "Bold", weight: 700 }, { name: "Extra bold", weight: 800 }
];

const WAYS: Readonly<Record<GoWay, string>> = {
    "dissolve": "Fade in",
    "instant": "At once",
    "from-right": "From the right",
    "from-left": "From the left",
    "from-bottom": "From below"
};

/** The choice for a part with no link. */
const NOWHERE = "-";

export const FIXED = "The design's own script makes this part, so you cannot change it by hand. Ask for it in a comment.";

/** A colour or a size of a page that is not in the design system. */
export interface LooseOnPage extends LooseValue {
    path: string;
}

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

/** Beside the canvas: the picked part, a comment on it, where a click on it leads, and the controls for its look. */
export function DesignPanel({ part, pages, uses, tokens, loose, onSystem, everywhere, onEverywhere, onReset, onValue, onLoose, locked, text, onText, onSend, onClose, onUp, onStyle, onLink }: {
    part: DesignPart | undefined;

    /** How often each component is used. */
    uses: readonly PartUse[];

    /** The named values of the design system. None: there is no system. */
    tokens: readonly DesignToken[];

    /** On the design system's page: what the pages have that is not in it. Nothing: not on that page, or not looked at yet. */
    loose: readonly LooseOnPage[] | undefined;

    /** The design system's own page shows: what is changed there is changed everywhere. */
    onSystem: boolean;

    /** A change to a component's look goes to all of them. */
    everywhere: boolean;
    onEverywhere(everywhere: boolean): void;
    onReset(): void;
    onValue(value: string): void;
    onLoose(one: LooseOnPage): void;

    /** The other pages a click on the part may lead to. */
    pages: readonly DesignPage[];
    locked: boolean;
    text: string;
    onText(text: string): void;
    onSend(): void;
    onClose(): void;
    onUp(): void;
    onStyle(look: Partial<DesignLook>, set: Record<string, string>): void;
    onLink(to: string, how: GoWay): void;
}) {

    if (!part && loose)
        return (
            <>
                <p className="eesha-design__note">Click a colour, a size or a component to change it on every page, or to comment on it.</p>
                <div className="eesha-design__loose">
                    <h3>Not in the system</h3>
                    {loose.length
                        ? loose.map(one => (
                            <button key={`${one.path}|${one.selector}|${one.kind}|${one.value}`} type="button" title="Go to this part" onClick={() => onLoose(one)}>
                                {one.kind === "color" ? <i style={{ background: one.value }} /> : null}
                                <span>{one.value}</span>
                                <small>{`${designName(one.path)} · ${partName(one.tag)}`}</small>
                            </button>
                        ))
                        : <p className="eesha-design__note">Nothing. Every colour and size is one of the values here.</p>}
                </div>
            </>
        );

    if (!part)
        return (
            <p className="eesha-design__note">
                Click a part to comment on it or change how it looks.
                <br />
                Double-click a text to retype it.
            </p>
        );

    const use = uses.find(one => one.name === (part.component ?? part.shared));
    const token = tokens.find(one => one.name === part.token);

    // A whole shared part is the same on every page: there is no "only here".
    const choice = part.component !== undefined && !onSystem && part.component !== part.shared;

    return (
        <>
            <div className="eesha-design__part">
                <strong>{token ? tokenName(token.name) : part.component ? designName(part.component) : partName(part.tag)}</strong>
                <span>{token ? token.value : `${Math.round(part.width)} × ${Math.round(part.height)}`}</span>
                {part.tag === "body" || token ? null : <EditorIconButton icon="arrow-up" label="Pick the part around this one" onClick={onUp} />}
            </div>
            {use ? <p className="eesha-design__note eesha-design__use">{use.times ? `Used ${count(use.times, "time")} on ${count(use.pages, "page")}` : "Not used on any page"}</p> : null}
            <CommentBox
                {...(part.text ? { quote: part.text } : {})}
                value={text}
                onChange={onText}
                onSubmit={onSend}
                onCancel={onClose}
                submitLabel="Send"
                placeholder="What should change here?" />
            {token
                ? (
                    <fieldset key={token.name} className="eesha-design__controls" disabled={locked}>
                        <p className="eesha-design__note">{locked ? "The AI is working. You can change the value when it is done." : "A change shows on every page."}</p>
                        {token.kind === "color"
                            ? <Row label="Colour"><Input type="color" size="sm" aria-label="Value" value={token.value === "transparent" ? "#ffffff" : token.value} onChange={event => onValue(event.target.value)} /></Row>
                            : <NumberRow label="Size" value={parseFloat(token.value)} least={0} onSet={value => onValue(`${value}px`)} />}
                    </fieldset>
                )
                : part.editable
                ? (
                    <fieldset key={part.selector} className="eesha-design__controls" disabled={locked}>
                        {locked ? <p className="eesha-design__note">The AI is working. You can change the part when it is done.</p> : null}
                        {pages.length || part.link ? <Link link={part.link} pages={pages} locked={locked} onLink={onLink} /> : null}
                        {choice
                            ? (
                                <>
                                    <h3>Change the look</h3>
                                    <SegmentSwitch
                                        label="Change the look"
                                        value={everywhere ? "all" : "one"}
                                        options={[{ value: "all", text: "Everywhere" }, { value: "one", text: "Only here" }]}
                                        onChange={next => onEverywhere(next === "all")} />
                                </>
                            )
                            : null}
                        {part.shared && part.component !== part.shared
                            ? <p className="eesha-design__note">{`This is in ${designName(part.shared)}, which is the same on every page. ${choice ? "\"Only here\" changes this one in it." : "A change shows on all of them."}`}</p>
                            : null}
                        {part.component && part.own
                            ? <Row label="Has a look of its own"><Button type="button" size="sm" fill="ghost" variant="secondary" onClick={onReset}>Reset</Button></Row>
                            : null}
                        <Controls look={part.look} named={part.named ?? {}} tokens={tokens} locked={locked} onSet={onStyle} />
                    </fieldset>
                )
                : <p className="eesha-design__note">{FIXED}</p>}
        </>
    );
}

/** Where a click on the part leads when the prototype plays. */
function Link({ link, pages, locked, onLink }: { link: DesignLink | undefined; pages: readonly DesignPage[]; locked: boolean; onLink(to: string, how: GoWay): void }) {

    const items = [
        { name: "Nowhere", to: NOWHERE },
        { name: "The page before", to: "back" },
        ...pages.map(page => ({ name: designName(page.path), to: pageFile(page.path) }))
    ];

    // A link to a page that is not there yet, or to this page itself.
    if (link && !items.some(item => item.to === link.to))
        items.push({ name: designName(link.to), to: link.to });

    return (
        <>
            <h3>Click</h3>
            <Row label="Opens">
                <Select
                    items={items}
                    labelKey="name"
                    valueKey="to"
                    value={link?.to ?? NOWHERE}
                    hideSearch
                    sort={false}
                    size="sm"
                    disabled={locked}
                    aria-label="Click opens"
                    onChange={to => onLink(to === NOWHERE ? "" : String(to), link?.how ?? GO_WAYS[0])} />
            </Row>
            {link && link.to !== "back"
                ? (
                    <Row label="Comes in">
                        <Select
                            items={GO_WAYS.map(way => ({ name: WAYS[way], way }))}
                            labelKey="name"
                            valueKey="way"
                            value={link.how}
                            hideSearch
                            sort={false}
                            size="sm"
                            disabled={locked}
                            aria-label="Comes in"
                            onChange={way => onLink(link.to, way as GoWay)} />
                    </Row>
                )
                : null}
        </>
    );
}

/** The controls that change a part by hand. */
function Controls({ look, named, tokens, locked, onSet }: {
    look: DesignLook;

    /** The named value each style has. */
    named: Readonly<Record<string, string>>;
    tokens: readonly DesignToken[];
    locked: boolean;
    onSet(look: Partial<DesignLook>, set: Record<string, string>): void;
}) {

    /** Under a control: the named values to pick from, for a style that has any. */
    const system = (label: string, kind: TokenKind, style: keyof DesignLook, also?: string) => {

        const items = tokens.filter(one => one.kind === kind);
        const value = look[style];

        return items.length
            ? (
                <div className="eesha-design__named">
                    <Select
                        items={items.map(one => ({ name: `${tokenName(one.name)} · ${one.value}`, token: one.name }))}
                        labelKey="name"
                        valueKey="token"
                        value={named[style]}
                        placeholder={value === 0 || value === "transparent" ? "None" : "Not in the system"}
                        hideSearch
                        sort={false}
                        size="sm"
                        disabled={locked}
                        aria-label={`${label} from the system`}
                        onChange={picked => {

                            const token = items.find(one => one.name === picked);

                            if (token)
                                onSet({ [style]: kind === "color" ? token.value : parseFloat(token.value) }, { [style]: `var(${token.name})`, ...(also ? { [also]: `var(${token.name})` } : {}) });
                        }} />
                </div>
            )
            : null;
    };

    /** One number for one style, or for two that go together, such as left and right. */
    const px = (label: string, style: "font-size" | "padding-top" | "padding-left" | "margin-top" | "margin-bottom" | "gap" | "border-radius", also?: string, least = 0) => (
        <>
            <NumberRow
                label={label}
                value={look[style] ?? 0}
                least={least}
                onSet={value => onSet({ [style]: value }, { [style]: `${value}px`, ...(also ? { [also]: `${value}px` } : {}) })} />
            {system(label, style === "font-size" ? "text" : style === "border-radius" ? "corner" : "space", style, also)}
        </>
    );

    return (
        <>
            <h3>Text</h3>
            <Row label="Colour">
                <Input type="color" size="sm" aria-label="Text colour" value={look.color === "transparent" ? "#000000" : look.color} onChange={event => onSet({ color: event.target.value }, { color: event.target.value })} />
            </Row>
            {system("Text colour", "color", "color")}
            {px("Size", "font-size", undefined, 1)}
            <Row label="Weight">
                <Select
                    items={WEIGHTS}
                    labelKey="name"
                    valueKey="weight"
                    value={look["font-weight"]}
                    placeholder={String(look["font-weight"])}
                    hideSearch
                    sort={false}
                    size="sm"
                    disabled={locked}
                    aria-label="Weight"
                    onChange={weight => onSet({ "font-weight": Number(weight) }, { "font-weight": String(weight) })} />
            </Row>
            <Row label="Align">
                <SegmentSwitch
                    label="Align"
                    value={look["text-align"]}
                    options={[{ value: "left", text: "Left" }, { value: "center", text: "Centre" }, { value: "right", text: "Right" }]}
                    onChange={align => onSet({ "text-align": align }, { "text-align": align })} />
            </Row>
            <h3>Background</h3>
            <Row label="Colour">
                {look["background-color"] === "transparent"
                    ? <span className="eesha-design__none">None</span>
                    : <Button type="button" size="sm" fill="ghost" variant="secondary" onClick={() => onSet({ "background-color": "transparent" }, { "background-color": "transparent" })}>Remove</Button>}
                <Input type="color" size="sm" aria-label="Background colour" value={look["background-color"] === "transparent" ? "#ffffff" : look["background-color"]} onChange={event => onSet({ "background-color": event.target.value }, { "background-color": event.target.value })} />
            </Row>
            {system("Background colour", "color", "background-color")}
            {px("Round corners", "border-radius")}
            <h3>Space inside</h3>
            {px("Top and bottom", "padding-top", "padding-bottom")}
            {px("Left and right", "padding-left", "padding-right")}
            {look.gap === null ? null : px("Between parts", "gap")}
            <h3>Space outside</h3>
            {px("Above", "margin-top", undefined, -999)}
            {px("Below", "margin-bottom", undefined, -999)}
        </>
    );
}

function Row({ label, children }: { label: string; children: ReactNode }) {

    return <div className="eesha-design__row"><span>{label}</span>{children}</div>;
}

/** A number of px. What is typed stays as typed until the field is left, so it can be empty for a moment. */
function NumberRow({ label, value, least, onSet }: { label: string; value: number; least: number; onSet(value: number): void }) {

    const [typed, setTyped] = useState<string>();

    return (
        <Row label={label}>
            <Input
                type="number"
                size="sm"
                aria-label={label}
                min={least}
                max={999}
                value={typed ?? String(Math.round(value))}
                onChange={event => {

                    const next = Math.round(Number(event.target.value));

                    setTyped(event.target.value);

                    if (event.target.value.trim() && next >= least && next <= 999)
                        onSet(next);
                }}
                onBlur={() => setTyped(undefined)} />
        </Row>
    );
}
