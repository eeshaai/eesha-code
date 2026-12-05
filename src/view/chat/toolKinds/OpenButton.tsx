import React from "react";
import { Button } from "../../ui";

/** The small button that opens a whole text. */
export function OpenButton({ onClick, children }: { onClick(): void; children: React.ReactNode }) {

    return <Button type="button" size="sm" variant="secondary" fill="outline" onClick={onClick}>{children}</Button>;
}
