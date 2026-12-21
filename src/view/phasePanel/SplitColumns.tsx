import React from "react";
import type { PanelWidths } from "../../shared/sddMessages";
import { ResizableSplit, ResizableSplitItem } from "../ui";

/** The share the tabs keep, however far a bar is dragged. */
export const MIN_MIDDLE = 35;

/**
 * The panel laid out by the UI library's ResizableSplit. The tabs take
 * the whole width; there is no side column to drag.
 */
export function SplitColumns({ middle, widths, onWidths }: {
    middle: React.ReactNode;
    widths?: PanelWidths;
    onWidths(widths: PanelWidths): void;
}) {

    return (
        <ResizableSplit
            sizes={[100]}
            dividerLabels={[]}
            onResize={() => onWidths({ ...widths })}>

            {[<ResizableSplitItem key="middle" min={MIN_MIDDLE}>{middle}</ResizableSplitItem>]}
        </ResizableSplit>
    );
}
