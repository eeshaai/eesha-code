import { RunStatus } from "../../core/models/run";
import { StatusIcon } from "../ui";

/**
 * A step's status as an icon, coloured by state - see
 * `StatusIcon`. A step not reached yet that is a gate shows the gate's
 * ring up front, so it is known before Run is pressed.
 */
export function RailIcon({ status, gate }: { status: RunStatus; gate: boolean }) {

    return <StatusIcon status={status} gate={gate} size="base" />;
}
