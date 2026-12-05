import { Drawer } from "../../view/ui";
import { DRAWER_MAX, DRAWER_MIN, type DrawerTab } from "../sideState";
import { isMac, modName } from "../shortcuts";
import { useApp } from "./context";

/**
 * The drawer: the chat's background jobs and wakeups, and its log.
 * Under the editor when one shows, else under the agent pane. Drawn
 * (hidden) while closed, so the chat keeps drawing into it. Every
 * turn's changed files are the AI changes view of the panel.
 */
export function AgentDrawer() {

    const { chatOn, progress, watching, panelState, setPanelState, widths, setWidths, setJobsBody, setLogsBody, setRunBody } = useApp();
    const mod = modName(isMac());

    return chatOn
        ? (
            <Drawer
                tabs={[
                    { key: "jobs", label: "Jobs", ...(progress.background ? { count: progress.background } : {}) },
                    { key: "logs", label: "Logs" },
                    ...(watching ? [{ key: "run", label: "Run" }] : [])
                ]}
                active={panelState.drawer ?? "jobs"}
                onPick={key => setPanelState(now => ({ ...now, drawer: key as DrawerTab }))}
                onClose={() => setPanelState(({ drawer: _closed, ...rest }) => rest)}
                closeTitle={`Close (${mod}+J)`}
                height={widths.drawer}
                min={DRAWER_MIN}
                max={DRAWER_MAX}
                onHeight={height => setWidths(current => ({ ...current, drawer: height }))}
                label="Height of the drawer"
                hidden={!panelState.drawer}
                className="eesha-drawer">
                <div className="eesha-drawer__body" hidden={panelState.drawer !== "jobs"} ref={setJobsBody} />
                <div className="eesha-drawer__body eesha-logs" hidden={panelState.drawer !== "logs"} ref={setLogsBody} />
                <div className="eesha-drawer__body eesha-drawer__run" hidden={panelState.drawer !== "run"} ref={setRunBody} />
            </Drawer>
        )
        : null;
}
