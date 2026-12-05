import React from "react";
import type { PanelWidths } from "../../shared/sddMessages";
import { ResizableSplit, ResizableSplitItem } from "../ui";

/** A side column's share of the panel, in percent, before anyone drags it. */
export const DEFAULT_SIDE = { rail: 18, sessions: 28 };

/** The narrowest and widest a side column is dragged to, in percent. */
export const MIN_SIDE = 10;

export const MAX_SIDE = 45;

/** The share the tabs keep in the middle, however far a bar is dragged. */
export const MIN_MIDDLE = 35;

/**
 * The columns laid out by the UI library's ResizableSplit: a bar between
 * each pair, and each side column's share of the panel in percent - so
 * the columns grow and shrink with the window. The tabs in the middle
 * take whatever the side columns leave.
 */
export function SplitColumns({ rail, middle, aside, widths, onWidths }: {
    rail?: React.ReactNode;
    middle: React.ReactNode;
    aside?: React.ReactNode;
    widths?: PanelWidths;
    onWidths(widths: PanelWidths): void;
}) {

    const railSize = rail ? widths?.rail ?? DEFAULT_SIDE.rail : 0;
    const asideSize = aside ? widths?.sessions ?? DEFAULT_SIDE.sessions : 0;

    const sizes = [
        ...(rail ? [railSize] : []),
        100 - railSize - asideSize,
        ...(aside ? [asideSize] : [])
    ];

    return (
        <ResizableSplit
            sizes={sizes}
            dividerLabels={[
                ...(rail ? ["Resize the phase list"] : []),
                ...(aside ? ["Resize the sessions pane"] : [])
            ]}
            onResize={next => onWidths({
                ...widths,
                ...(rail ? { rail: round(next[0]) } : {}),
                ...(aside ? { sessions: round(next[next.length - 1]) } : {})
            })}>

            {[
                ...(rail ? [<ResizableSplitItem key="rail" min={MIN_SIDE} max={MAX_SIDE}>{rail}</ResizableSplitItem>] : []),
                <ResizableSplitItem key="middle" min={MIN_MIDDLE}>{middle}</ResizableSplitItem>,
                ...(aside ? [<ResizableSplitItem key="aside" min={MIN_SIDE} max={MAX_SIDE}>{aside}</ResizableSplitItem>] : [])
            ]}
        </ResizableSplit>
    );
}

/** A percent kept to one decimal place - enough to put a bar back where it was. */
export function round(percent: number): number {

    return Math.round(percent * 10) / 10;
}
