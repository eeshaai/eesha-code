import { SegmentSwitch, Select } from "../../view/ui";
import type { DesignScreen } from "../../shared/design";
import { SCREENS } from "./designLayout";

/** With more than this, the list has a search box. */
const SEARCH_FROM = 10;

/** The choice that shows a page at every size. */
export const ALL_SIZES = "all";

/** A list in the head of the design's tab. */
export function Pick<T extends string>({ label, value, options, kind, onChange }: {
    label: string;
    value: T;
    options: readonly { value: T; text: string }[];
    kind?: "screen";
    onChange(value: T): void;
}) {

    return (
        <div className={`eesha-design-pick${kind ? ` eesha-design-pick--${kind}` : ""}`} title={options.find(one => one.value === value)?.text}>
            <Select
                items={options.map(one => ({ ...one }))}
                labelKey="text"
                valueKey="value"
                value={value}
                hideSearch={options.length <= SEARCH_FROM}
                sort={false}
                size="sm"
                aria-label={label}
                onChange={next => { if (next !== value) onChange(next as T); }} />
        </div>
    );
}

const screens = (Object.keys(SCREENS) as DesignScreen[]).map(one => ({ value: one, text: SCREENS[one].text }));

/** Picks the screen size. `full`: in full screen a list would open behind the page, and there is room for buttons. */
export function ScreenPick<A extends true | undefined = undefined>({ all, value, full = false, onChange }: {
    all?: A;
    value: DesignScreen | (A extends true ? typeof ALL_SIZES : never);
    full?: boolean;
    onChange(screen: DesignScreen | (A extends true ? typeof ALL_SIZES : never)): void;
}) {

    type Value = typeof value;

    const options = [...screens, ...(all ? [{ value: ALL_SIZES, text: "All sizes" }] : [])] as { value: Value; text: string }[];

    return full
        ? <SegmentSwitch label="Screen" value={value} options={options} onChange={onChange} />
        : <Pick label="Screen" kind="screen" value={value} options={options} onChange={onChange} />;
}
