import { useState } from "react";

import { Select } from "../../view/ui";
import { shortPath } from "../shortPath";
import { FolderBrowse } from "./FolderBrowse";

/** A folder's path in a folder choice is cut in the middle past this many letters. */
export const FOLDER_LABEL_MAX = 56;

/** The list's "Browse for another…" choice - no folder path looks like it. */
export const BROWSE = "\u0000browse";

export function same(left: string, right: string): boolean {

    return left.toLowerCase() === right.toLowerCase();
}

/**
 * One folder choice: the list of folders used before, then "Browse for
 * another…". `value` is the folder picked, or nothing. `skip` are folders
 * the list leaves out - ones already in the workspace.
 */
export function FolderChoice({ recent, value, skip = [], placeholder, label, disabled, onPick }: {
    recent: string[];
    value?: string;
    skip?: string[];
    placeholder: string;
    label: string;
    disabled?: boolean;
    onPick(folder: string): void;
}) {

    const [browsing, setBrowsing] = useState(false);

    const offered = recent.filter(one => !skip.some(other => same(one, other)) || (value !== undefined && same(one, value)));
    const withValue = value && !offered.some(one => same(one, value)) ? [value, ...offered] : offered;

    const items = [
        // A long path is cut in the middle, so the folder's own name stays in view.
        ...withValue.map(one => ({ id: one, label: shortPath(one, FOLDER_LABEL_MAX) })),
        { id: BROWSE, label: "Browse for another…" }
    ];

    return (
        <div className="eesha-ws-choice">
            <Select
                aria-label={label}
                size="sm"
                sort={false}
                hideSearch={withValue.length < 8}
                disabled={disabled}
                placeholder={placeholder}
                items={items}
                labelKey="label"
                valueKey="id"
                value={value}
                onChange={id => {

                    const picked = String(id);

                    if (picked === BROWSE)
                        setBrowsing(true);
                    else if (picked) {
                        setBrowsing(false);
                        onPick(picked);
                    }
                }} />

            {browsing
                ? <FolderBrowse onPick={folder => { setBrowsing(false); onPick(folder); }} onCancel={() => setBrowsing(false)} />
                : null}
        </div>
    );
}
