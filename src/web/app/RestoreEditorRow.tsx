import { Button } from "../../view/ui";
import { useApp } from "./context";

/**
 * Over a session or a stage, only while the editor is hidden with tabs open: the
 * button that brings it back. A maximized editor has no such row: its
 * own button in the tab bar ends the full screen.
 */
export function RestoreEditorRow() {

    const { settings, chatOn, stageAt, editorHidden, tabs, setEditorHidden } = useApp();

    return !settings && (chatOn || stageAt) && editorHidden && tabs.tabs.length
        ? (
            <div className="eesha-restore-row">
                <Button type="button" size="sm" variant="secondary" fill="outline" title="Show the editor again" onClick={() => setEditorHidden(false)}>
                    Editor · {tabs.tabs.length} {tabs.tabs.length === 1 ? "tab" : "tabs"}
                </Button>
            </div>
        )
        : null;
}
