import React from "react";

/** A heading inside the body, in the library's own look. */
export function Label({ children }: { children: React.ReactNode }) {

    return <p className="ee-tool-panel__section-label">{children}</p>;
}
