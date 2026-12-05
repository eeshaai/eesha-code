import { Icon } from "../../../SubModules/ui-lib/src/components/primitives/Icon/Icon";
import type { IconProps, IconName } from "../../../SubModules/ui-lib/src/components/primitives/Icon/Icon";

/**
 * An icon that is only decoration, in a span the panels style by its
 * class. The button's own text or aria-label names it. `variant` picks the
 * stroked (default) or filled drawing.
 */
export function UiIcon({ name, size = "sm", variant, className }: {
    name: IconName;
    size?: IconProps["size"];
    variant?: IconProps["variant"];
    className?: string;
}) {

    return (
        <span className={"ui-icon" + (className ? " " + className : "")} aria-hidden="true">
            <Icon iconName={name} size={size} variant={variant} />
        </span>
    );
}
