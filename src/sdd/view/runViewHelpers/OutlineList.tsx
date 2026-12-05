import { UiIcon } from "../../../view/ui";
import { hasChildren, OutlineItem, sectionAt, visibleOf } from "../outline";

/**
 * The outline's list. An item with something under it has an arrow in
 * front that hides or shows what is under it; the text still goes to
 * the line.
 *
 * When the reader is inside a collapsed group, the collapsed item is
 * the one lit, so the highlight is never on a hidden row.
 *
 * @param closed The file lines of the collapsed items.
 */
export function OutlineList({ items, here, closed, onToggle, go }: {
    items: readonly OutlineItem[];
    here: number | undefined;
    closed: ReadonlySet<number>;
    onToggle: (line: number) => void;
    go: (line: number) => void;
}) {

    const shown = visibleOf(items, closed);

    const lit = here === undefined ? undefined : sectionAt(shown, here)?.line;

    return (
        <>
            {shown.map(item => {

                const parent = hasChildren(items, items.indexOf(item));
                const open = !closed.has(item.line);

                return (
                    <div key={item.line} className={"sdd-outline__row sdd-outline__row--" + item.depth}>

                        {parent
                            ? (
                                <button
                                    className="sdd-outline__fold"
                                    aria-label={(open ? "Collapse " : "Expand ") + item.text}
                                    aria-expanded={open}
                                    title={open ? "Hide what is under this" : "Show what is under this"}
                                    onClick={() => onToggle(item.line)}>
                                    <UiIcon name={open ? "expand" : "chevron-right"} size="sm" />
                                </button>
                            )
                            : <span className="sdd-outline__fold sdd-outline__fold--none" />}

                        <button
                            className={"sdd-outline__item sdd-outline__item--" + item.depth
                                + (lit === item.line ? " sdd-outline__item--here" : "")}
                            title={item.text + " (line " + item.line + ")"}
                            onClick={() => go(item.line)}>
                            {item.text}
                        </button>
                    </div>
                );
            })}
        </>
    );
}
