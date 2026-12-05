import { SegmentSwitch } from "../../view/ui";

export type DiffLayout = "inline" | "split";

/** Side by side or inline, as two icons. Their words are their names and tooltips. */
export function LayoutSwitch({ layout, onLayout }: { layout: DiffLayout; onLayout(layout: DiffLayout): void }) {

    return (
        <SegmentSwitch
            label="Diff layout"
            value={layout}
            options={[
                { value: "split", text: "Side by side", icon: "side-by-side" },
                { value: "inline", text: "Inline", icon: "inline" }
            ]}
            onChange={onLayout} />
    );
}
