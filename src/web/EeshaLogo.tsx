import React, { useId } from "react";

/*
 * The Eesha Code logo: one line drawn as an e. The orange bar runs right,
 * turns up along a round curve and becomes the c.
 *
 * The c's two colours come from page.scss (--eesha-logo-c-top and
 * --eesha-logo-c-bottom): silver on the dark theme, dark grey on the light
 * one, so it stays visible on both. The bar is orange on both.
 *
 * The same drawing is also in two more places. Change all three together:
 * - index.html: on a black square, the browser tab icon.
 * - docs/images/logo-dark.svg and logo-light.svg: the README's logo.
 */

// One line: the bar, the turn, then the c round to its lower end.
const LINE = "M10.8 10.8H16Q19.77 10.8 18.74 8.7A7.5 7.5 0 1 0 18.5 15.75";
// Fills out the bottom right of the turn into a wider round curve.
const TURN = "M16 12H18.395A2 2 0 0 0 20.303 9.403A8.7 8.7 0 0 0 19.818 8.172L18.74 8.7Q19.77 10.8 16 10.8Z";
// Everything below this line is the bar's colour, everything above it the c's.
const BAR_PART = "M8.8 9.4H22.5V12.6H8.8Z";

export default function EeshaLogo(): React.JSX.Element {

    // Each logo on the page needs its own ids for its colours.
    const id = useId().replace(/:/g, "");
    const c = `${id}c`, bar = `${id}b`, part = `${id}p`;

    const drawing = (paint: string) => (
        <>
            <path d={LINE} stroke={paint} />
            <path d={TURN} fill={paint} stroke="none" />
        </>
    );

    return (
        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <defs>
                <linearGradient id={c} gradientUnits="userSpaceOnUse" x1="0" y1="4.5" x2="0" y2="19.5">
                    <stop offset="0" style={{ stopColor: "var(--eesha-logo-c-top)" }} />
                    <stop offset="1" style={{ stopColor: "var(--eesha-logo-c-bottom)" }} />
                </linearGradient>
                <linearGradient id={bar} gradientUnits="userSpaceOnUse" x1="9.6" y1="12" x2="20.4" y2="12">
                    <stop offset="0" style={{ stopColor: "#ffb21a" }} />
                    <stop offset="1" style={{ stopColor: "#ff5e3a" }} />
                </linearGradient>
                <clipPath id={part}><path d={BAR_PART} /></clipPath>
            </defs>
            {drawing(`url(#${c})`)}
            <g clipPath={`url(#${part})`}>{drawing(`url(#${bar})`)}</g>
        </svg>
    );
}
