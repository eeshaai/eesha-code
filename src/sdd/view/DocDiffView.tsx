import { useMemo } from "react";
import { textDiffChanges } from "../../view/diff/textChanges";
import { TextDiff } from "../../view/ui";
import { Block } from "./docDiffView/Block";

export interface DocDiffViewProps {

    /** The document as it was put aside before the phase last ran, or undefined when none was. */
    baseline: string | undefined;

    /** The document as it stands. */
    current: string;
}

/**
 * The whole view. Renders nothing of its own around the blocks - the
 * caller owns the scrolling box, the same way it does for the reading
 * view.
 */
export default function DocDiffView({ baseline, current }: DocDiffViewProps) {

    const changes = useMemo(() => textDiffChanges(baseline, current), [baseline, current]);

    return (
        <TextDiff
            changes={changes}
            renderBlock={(text, words) => <Block text={text} words={words} />}
            noBeforeText="Nothing to compare against - this document has not been rewritten since it was first drafted."
            noChangeText="No change since the last time this phase ran." />
    );
}
