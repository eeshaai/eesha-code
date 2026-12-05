import { LibraryShortcutsDialog } from "../../view/ui";
import type { ShortcutGroup } from "../shortcuts";

/** The keyboard shortcuts - Ctrl+/ or the keyboard button under the chat list. */
export function ShortcutsDialog({ list, onClose }: { list: ShortcutGroup[]; onClose(): void }) {

    return <LibraryShortcutsDialog list={list} onClose={onClose} />;
}
