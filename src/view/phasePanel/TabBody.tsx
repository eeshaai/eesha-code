import React from "react";

/**
 * A tab's content, drawn only when the library's Tabs draws this item -
 * so a closed tab's `render` is not called at all.
 */
export function TabBody({ render }: { render(): React.ReactNode }) {

    return <>{render()}</>;
}
