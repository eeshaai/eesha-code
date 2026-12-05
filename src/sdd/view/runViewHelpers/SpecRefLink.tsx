import React, { useEffect, useRef, useState } from "react";
import { markSpecWords } from "../../../view/text/specWords";
import { link } from "../mdKeys";
import { RequirementPreview, SpecRefLink as SpecRefLinkData } from "../specRefs";
import { PEEK_CLOSE_MS, PEEK_MS, PeekAt, placePeek } from "../peek";

/**
 * A cross-phase reference, rendered as one control for the whole
 * phrase rather than one per number (a sub-task can cite nine
 * criteria). Following it marks every criterion it names at once.
 *
 * A number the target document does not contain is struck through. A
 * phrase whose every number is stale is not a control at all.
 *
 * Only rendered for a link whose href is a `.md` file and whose text is
 * a name, a colon and numbers - see `citation`. Every other link is
 * left as written.
 */
export function SpecRefLink({ link, known, previews, missing, unnumbered, target, head, onFollow }: {
    link: SpecRefLinkData;

    /**
     * The exact text before the ids, when the document wrote one -
     * `Requirements: `. Absent for a citation link, which is rendered
     * from its own parts.
     */
    head?: string;
    /** Anchors the target document offers, or undefined while it is still unread. */
    known: Set<string> | undefined;
    /** The words behind those anchors, for the card a rested pointer opens. */
    previews: Map<string, RequirementPreview> | undefined;
    /** The link points at a file that is not there. */
    missing: boolean;
    /**
     * The target is a real document that numbers nothing this
     * recognises - a PRD from another team, for example. Kept apart
     * from `missing`: a stale number is the writer's mistake, a document
     * that numbers differently is not, so it must not be struck through.
     */
    unnumbered: boolean;
    /** What to call the target when speaking about it - the file's name. */
    target: string;
    onFollow(): void;
}) {

    // Where the card is, or undefined for closed. Placement is measured
    // once when it opens; a scroll closes the card (see below).
    const [peek, setPeek] = useState<PeekAt | undefined>(undefined);

    const host = useRef<HTMLButtonElement>(null);
    const card = useRef<HTMLSpanElement>(null);
    const timer = useRef<number | undefined>(undefined);
    const closeTimer = useRef<number | undefined>(undefined);

    const cancel = () => {

        if (timer.current === undefined)
            return;

        window.clearTimeout(timer.current);
        timer.current = undefined;
    };

    const cancelClose = () => {

        if (closeTimer.current === undefined)
            return;

        window.clearTimeout(closeTimer.current);
        closeTimer.current = undefined;
    };

    // A revise can rebuild the document and unmount this control while
    // a timer is pending. Without this the timer fires into a gone
    // component.
    useEffect(() => () => { cancel(); cancelClose(); }, []);

    /**
     * A scroll closes the card, because the card is placed once and
     * never moved, so scrolling would leave it pointing at nothing.
     *
     * Captured on the window because scroll does not bubble, and the
     * scrolling element is the reading pane, several ancestors up. The
     * card's own scrolling is excluded so a long criterion can be read.
     */
    useEffect(() => {

        if (peek === undefined)
            return;

        const scrolled = (event: Event) => {

            const target = event.target as Node | null;

            if (target && card.current?.contains(target))
                return;

            cancel();
            cancelClose();
            setPeek(undefined);
        };

        window.addEventListener("scroll", scrolled, true);

        return () => window.removeEventListener("scroll", scrolled, true);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [peek]);

    // Unknown is not broken, and neither is unnumbered: until the target
    // has been read, nothing contradicts the reference.
    const broken = (ref: string) => !unnumbered && known !== undefined && !known.has(ref);

    const live = !missing && !unnumbered && link.refs.some(ref => !broken(ref));

    /**
     * What the card shows: every reference that resolves, in the order
     * the phrase cites them. A stale number is skipped; the
     * strike-through on the phrase already marks it.
     */
    const cards = link.refs
        .map(ref => previews?.get(ref))
        .filter((one): one is RequirementPreview => one !== undefined);

    /**
     * Open after the rest, placed against the reference as it sits now.
     * Flipped above the reference when there is no room below, and
     * pulled back from the right edge.
     */
    const rest = () => {

        cancel();
        cancelClose();

        if (!cards.length)
            return;

        timer.current = window.setTimeout(() => {

            const box = host.current?.getBoundingClientRect();

            if (box)
                setPeek(placePeek(box));

        }, PEEK_MS);
    };

    /**
     * Start closing, from the reference or from the card. The delay lets
     * the pointer cross `PEEK_GAP`; the card's mouse-enter cancels it.
     */
    const leave = () => {

        cancel();

        if (peek === undefined)
            return;

        cancelClose();
        closeTimer.current = window.setTimeout(() => setPeek(undefined), PEEK_CLOSE_MS);
    };

    const phrase = (
        <>
            {head ?? `${link.name} : `}
            {link.refs.map((ref, index) => (
                <React.Fragment key={`${ref}-${index}`}>
                    {index > 0 && ", "}
                    <span
                        className={`sdd-ref__id${broken(ref) ? " sdd-ref__id--broken" : ""}`}
                        title={broken(ref) ? `${ref} is not in ${target} - this reference is stale` : undefined}>
                        {ref}
                    </span>
                </React.Fragment>
            ))}
        </>
    );

    if (!live)
        return (
            <span
                className="sdd-ref sdd-ref--dead"
                title={missing
                    ? `${target} is not there`
                    : unnumbered
                        ? `${target} does not number its requirements the way this spec does, so these references cannot be checked`
                        : `Nothing in ${target} matches - these references are stale`}>
                {phrase}
            </span>
        );

    return (
        <>
            <button
                ref={host}
                type="button"
                className="sdd-ref"

                // No `title` while a card can open: the browser's own
                // tooltip appears over it on the same rest, saying less.
                title={cards.length ? undefined : `Go to ${target} ${link.refs.join(", ")}`}
                onMouseEnter={rest}
                onMouseLeave={leave}

                // Following is the answer the card was a preview of.
                onClick={() => { leave(); onFollow(); }}>
                {phrase}
            </button>

            {peek && (
                <span
                    ref={card}
                    className="sdd-peek"
                    role="tooltip"
                    style={{ left: peek.left, top: peek.top, bottom: peek.bottom }}

                    // A card taller than 45vh scrolls, so the pointer must
                    // be able to reach it and stay. Entering cancels the
                    // close the reference's mouse-leave started.
                    onMouseEnter={cancelClose}
                    onMouseLeave={leave}>

                    {cards.map(card => (
                        <span className="sdd-peek__item" key={card.id}>

                            <span className="sdd-peek__head">
                                <span className="sdd-peek__id">{card.id}</span>
                                {card.heading}
                            </span>

                            {card.text && <span className="sdd-peek__text">{highlightEars(card.text)}</span>}
                        </span>
                    ))}

                    <span className="sdd-peek__hint">Click to open {target}</span>
                </span>
            )}
        </>
    );
}

/**
 * Wraps the spec words - EARS keywords, and Spec Kit's MUST - in every
 * string this node contains, leaving the markdown structure (bold,
 * code, links) exactly as react-markdown built it. The same colouring
 * the Markdown preview's spec mode uses; see `view/text/specWords`.
 */
export function highlightEars(node: React.ReactNode): React.ReactNode {

    // A reference control owns its own contents.
    return markSpecWords(node, element => element.type === SpecRefLink);
}
