import { changeCountText, spaceOnlyText } from "../diffTabs";
import { ChangeArrows } from "./ChangeArrows";
import { SpaceSwitch } from "./SpaceSwitch";

/**
 * The head's pieces for a diff: how many space-only lines are hidden, the
 * arrows with "1 of 3", and the space-only switch. Nothing about changes
 * when the diff has none.
 */
export function DiffNav({ count, focused, onStep, spaces, ignoreSpace, onIgnoreSpace }: {
    count: number;
    focused?: number;
    onStep(by: 1 | -1): void;
    /** Lines hidden because they differ only in spaces. */
    spaces: number;
    ignoreSpace: boolean;
    onIgnoreSpace(on: boolean): void;
}) {

    return (
        <>
            {ignoreSpace && spaces ? <span>{spaceOnlyText(spaces)}</span> : null}
            {count
                ? (
                    // The words go before the arrows: the head lines up on the right, so words that change
                    // length ("4 changes", "1 of 4") would move the arrows under the mouse.
                    <>
                        <span>{changeCountText(focused, count)}</span>
                        <ChangeArrows count={count} onStep={onStep} />
                    </>
                )
                : null}
            <SpaceSwitch on={ignoreSpace} onChange={onIgnoreSpace} />
        </>
    );
}
