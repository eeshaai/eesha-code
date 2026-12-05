import { EmptyState } from "../../../SubModules/ui-lib/src/components/primitives/EmptyState/EmptyState";
import type { IconName } from "../../../SubModules/ui-lib/src/components/primitives/Icon/Icon";

/**
 * A pane or tab with nothing in it yet, as the library's EmptyState.
 *
 * The panels' empty texts are one sentence, most of them "What - why"
 * ("Nothing yet - runs of this workflow show up here once it has run").
 * The part before " - " (or before the first full stop) becomes the
 * title and the rest the description, so a call site passes one sentence.
 */
export function EmptyNote({ text, icon = "inbox", className }: { text: string; icon?: IconName; className?: string }) {

    const [title, rest] = splitNote(text);

    return (
        <EmptyState
            icon={icon}
            title={title}
            description={rest}
            className={"empty-note" + (className ? " " + className : "")} />
    );
}

/** "What - why" or "What. Why." into its two parts; a text with neither is all title. */
export function splitNote(text: string): [string, string | undefined] {

    const trimmed = text.trim();

    const dash = trimmed.indexOf(" - ");
    const stop = trimmed.search(/\.\s/);

    const cut = dash >= 0 ? dash : stop;

    if (cut < 0)
        return [trimmed.replace(/\.$/, ""), undefined];

    const rest = trimmed.slice(cut + (dash >= 0 ? 3 : 1)).trim();

    return [trimmed.slice(0, cut).replace(/\.$/, ""), rest.charAt(0).toUpperCase() + rest.slice(1)];
}
