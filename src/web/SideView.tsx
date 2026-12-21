import React from "react";

import { LibraryMenu, type MenuEntry, PanelButton } from "../view/ui";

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

    onClick?(): void;

    /** In place of `onClick`: the button opens this menu. */
    menu?: MenuEntry[];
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

    /** The body, which scrolls. */
    bodyRef?: React.Ref<HTMLDivElement>;

    onScroll?: React.UIEventHandler<HTMLDivElement>;
}

export default function SideView({ name, title, fact, actions, children, bodyRef, onScroll }: SideViewProps) {

    return (
        <section className={`eesha-view eesha-view--${name}`} aria-label={title}>
            <div className="ee-panel-head eesha-view__head">
                <span className="eesha-view__title">{title}</span>
                {fact ? <span className="eesha-view__fact">{fact}</span> : null}
                <span className="eesha-view__space" />
                {actions?.map(({ icon, label, title: tip, onClick, menu }) => menu
                    ? <LibraryMenu key={label} ariaLabel={label} placement="bottom" items={menu} trigger={<PanelButton icon={icon} label={label} title={tip} onClick={() => undefined} />} />
                    : <PanelButton key={label} icon={icon} label={label} title={tip} onClick={() => onClick?.()} />)}
            </div>
            <div className="eesha-view__body" ref={bodyRef} onScroll={onScroll}>{children}</div>
        </section>
    );
}
