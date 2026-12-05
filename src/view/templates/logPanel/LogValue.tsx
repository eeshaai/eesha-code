import { useState } from "react";
import { Button, UiIcon } from "../../ui";

/** `{3 keys}` / `[5]` - what a collapsed value reads before anyone asks to see the rest of it. */
export function summarize(value: unknown): string {

    if (Array.isArray(value))
        return `[${value.length}]`;

    const keys = Object.keys(value as object);

    return `{${keys.length} ${keys.length === 1 ? "key" : "keys"}}`;
}

/** A structured payload, collapsed to a one-word summary until clicked - the closest a plain JSON value gets to a browser console's object. */
export function LogValue({ value }: { value: unknown }) {

    const [open, setOpen] = useState(false);

    if (!open)
        return (
            <Button
                type="button"
                fill="ghost"
                size="sm"
                className="log-view__value log-view__value--collapsed"
                onClick={() => setOpen(true)}>
                <UiIcon name="chevron-right" /> {summarize(value)}
            </Button>
        );

    return (
        <div className="log-view__value log-view__value--expanded">
            <Button type="button" fill="ghost" size="sm" className="log-view__value-toggle" onClick={() => setOpen(false)}>
                <UiIcon name="expand" /> {summarize(value)}
            </Button>
            <pre className="log-view__value-json">{JSON.stringify(value, null, 2)}</pre>
        </div>
    );
}
