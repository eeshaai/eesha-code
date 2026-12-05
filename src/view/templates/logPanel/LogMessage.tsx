import React, { useState } from "react";
import { cleanText } from "../logEntry";
import { Button, UiIcon } from "../../ui";
import { highlighted } from "./shared";

export const URL_PATTERN = /(https?:\/\/[^\s<>"']+)/g;

/** Splits a message on URLs (rendered as clickable links) and highlights `needle` in the rest. */
export function renderMessage(
    text: string,
    openLink: ((url: string) => void) | undefined,
    needle: string
): React.ReactNode {

    const cleaned = cleanText(text);
    const parts = cleaned.split(URL_PATTERN);

    if (parts.length === 1)
        return highlighted(cleaned, needle);

    return parts.map((part, index) =>
        index % 2 === 1
            ? (
                openLink ? (
                    <a
                        key={index}
                        href={part}
                        className="log-view__link"
                        onClick={event => {
                            event.preventDefault();
                            openLink(part);
                        }}>
                        {part}
                    </a>
                ) : <React.Fragment key={index}>{part}</React.Fragment>
            )
            : <React.Fragment key={index}>{highlighted(part, needle)}</React.Fragment>
    );
}

/** How many lines of one message are shown before the rest is folded away. */
export const FOLD_AFTER = 3;

/**
 * A message's text, folded to its first {@link FOLD_AFTER} lines when
 * it has more, with a toggle to see the rest and to fold it again.
 *
 * A build's stack trace or a tool's forty-line result is one entry,
 * and left unfolded it pushes every line after it off the screen.
 * Folded, the reader scrolls past entries, not past output. Counted
 * on newlines, not on wrapped width: a wrapped paragraph is still one
 * line the reader meant to read whole.
 */
export function LogMessage({ text, openLink, needle }: { text: string; openLink?(url: string): void; needle: string }) {

    const [open, setOpen] = useState(false);

    const cleaned = cleanText(text);
    const lines = cleaned.split("\n");
    const hidden = lines.length - FOLD_AFTER;

    if (hidden <= 0)
        return <span className="log-view__text">{renderMessage(cleaned, openLink, needle)}</span>;

    const shown = open ? cleaned : lines.slice(0, FOLD_AFTER).join("\n");

    return (
        <>
            <span className="log-view__text">{renderMessage(shown, openLink, needle)}</span>
            <Button
                type="button"
                fill="ghost"
                size="sm"
                className="log-view__fold"
                aria-expanded={open}
                onClick={() => setOpen(current => !current)}>
                <UiIcon name={open ? "collapse" : "expand"} />
                {open ? "Show less" : `${hidden} more ${hidden === 1 ? "line" : "lines"}`}
            </Button>
        </>
    );
}
