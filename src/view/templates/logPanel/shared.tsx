import React from "react";

/*
 * Helpers that more than one part of LogPanel.tsx uses.
 */

/** A regex's own syntax, escaped out of search text so a `.` or `(` in it means itself. */
export function escapeForRegExp(text: string): string {

    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** One piece of text, with every case-insensitive match of `needle` wrapped for the reader to spot. */
export function highlighted(text: string, needle: string): React.ReactNode {

    if (!needle)
        return text;

    const parts = text.split(new RegExp(`(${escapeForRegExp(needle)})`, "ig"));

    if (parts.length === 1)
        return text;

    return parts.map((part, index) =>
        part.toLowerCase() === needle.toLowerCase()
            ? <mark key={index} className="log-view__highlight">{part}</mark>
            : <React.Fragment key={index}>{part}</React.Fragment>
    );
}
