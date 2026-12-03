import React from "react";

import { PanelButton } from "../view/ui";

/*
 * One view of the panel on the left (see sideState.ts): Sessions, Specs,
 * Files, Git or AI changes. The icon bar beside it picks which one shows, and the one
 * that shows takes the panel's whole height.
 *
 * A view whose pane draws its own head with its own buttons (Files, Git)
 * is put in the panel as it is. A view that has no such pane (Sessions,
 * Specs, AI changes) is drawn in this one: a 32px head with the title in small grey
 * capitals, a short fact after it, buttons on the right, and the body
 * under it, which scrolls.
 */

export interface SideViewAction {

    icon: React.ComponentProps<typeof PanelButton>["icon"];

    label: string;

    title?: string;

    onClick(): void;
}

export interface SideViewProps {

    /** Its name in the class list - `eesha-view--sessions`. */
    name: string;

    title: string;

    /** Said after the title - "2 need you". */
    fact?: string;

    /** Buttons on the right of the head. */
    actions?: readonly SideViewAction[];

    children?: React.ReactNode;
}

export default function SideView({ name, title, fact, actions, children }: SideViewProps) {

    return (
        <section className={`eesha-view eesha-view--${name}`} aria-label={title}>
            <div className="ee-panel-head eesha-view__head">
                <span className="eesha-view__title">{title}</span>
                {fact ? <span className="eesha-view__fact">{fact}</span> : null}
                <span className="eesha-view__space" />
                {actions?.map(action => <PanelButton key={action.label} icon={action.icon} label={action.label} title={action.title} onClick={action.onClick} />)}
            </div>
            <div className="eesha-view__body">{children}</div>
        </section>
    );
}
