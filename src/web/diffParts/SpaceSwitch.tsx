import { EditorIconButton } from "../../view/ui";

/** The switch that hides lines which differ only in spaces at their start or end. Pressed while they are hidden. */
export function SpaceSwitch({ on, onChange }: { on: boolean; onChange(on: boolean): void }) {

    return (
        <EditorIconButton
            icon="whitespace"
            pressed={on}
            label={on ? "Space-only changes are hidden. Click to show them" : "Hide changes that are only spaces"}
            onClick={() => onChange(!on)} />
    );
}
