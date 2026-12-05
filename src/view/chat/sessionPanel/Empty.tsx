import React from "react";

export function Empty({ children }: { children: React.ReactNode }) {

    return <p className="session-panel__empty">{children}</p>;
}
