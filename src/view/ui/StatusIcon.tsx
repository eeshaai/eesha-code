import type { IconProps } from "../../../SubModules/ui-lib/src/components/primitives/Icon/Icon";
import { RunStatus } from "../../core/models/run";
import { statusClass, statusIcon } from "../templates/statusGlyphs";
import { UiIcon } from "./UiIcon";

/**
 * A step's or run's status as a coloured, filled icon. `gate` marks a
 * step not reached yet that will stop for approval, so it is known before
 * Run is pressed.
 */
export function StatusIcon({ status, gate = false, size = "sm", className }: {
    status: RunStatus;
    gate?: boolean;
    size?: IconProps["size"];
    className?: string;
}) {

    const pendingGate = gate && status === RunStatus.Pending;
    const name = pendingGate ? "gate-ahead" : statusIcon(status);
    const tone = pendingGate ? "waiting" : statusClass(status);

    return <UiIcon name={name} size={size} variant="filled" className={`status-icon status-icon--${tone}` + (className ? " " + className : "")} />;
}
