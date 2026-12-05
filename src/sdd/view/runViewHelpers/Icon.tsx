import { UiIcon, type IconName } from "../../../view/ui";

/**
 * The toolbar's icons, by the name this view uses, as names from the
 * UI library's icon set.
 */
export const ICONS = {
    edit: "edit",
    save: "save",
    outline: "list-bullet",
    notes: "chat",
    full: "open-full",
    exit: "close-full",
    reload: "refresh",
    cancel: "close",
    check: "check",
    undo: "undo",
    trash: "delete",
    open: "expand",
    diff: "diff",
    shut: "chevron-right",
    paneOpen: "panel-right-open",
    paneClose: "panel-right-close"
} satisfies Record<string, IconName>;

/** The steps an icon may be drawn at. A prop takes a step, never a pixel count. */
export type IconSize = "xs" | "sm" | "md" | "lg" | "xl";

/** The UI library's step for each of this view's. */
export const ICON_SIZES = { xs: "xs", sm: "sm", md: "base", lg: "lg", xl: "xl" } as const;

/**
 * Decoration only. Every button carries its own `aria-label`, so the
 * icon is hidden from the accessibility tree.
 */
export function Icon({ name, size = "md" }: { name: keyof typeof ICONS; size?: IconSize }) {

    return <UiIcon name={ICONS[name]} size={ICON_SIZES[size]} />;
}
