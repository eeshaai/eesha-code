import { lazy, Suspense } from "react";

import LogPanel from "../../view/templates/LogPanel";
import { Drawer } from "../../view/ui";
import { DRAWER_MAX, DRAWER_MIN, DRAWER_SIDE_MIN, type DrawerTab } from "../sideState";
import { isMac, modName } from "../shortcuts";
import { useApp } from "./context";
import { SideChatTab } from "./SideChatTab";

/** Read only when the Shell tab opens: the terminal is a large part of code. */
const ShellTab = lazy(() => import("../ShellTab"));

/**
 * The drawer: the chat's background jobs and wakeups, its log, its
 * shell, and its side chats.
 * Under the editor when one shows, else under the agent pane. Drawn
 * (hidden) while closed, so the chat keeps drawing into it. Every
 * turn's changed files are the AI changes view of the panel.
 *
 * A stage with no session yet has no chat: the drawer then has only
 * Logs, with the spec's own lines.
 */
export function AgentDrawer() {

    const { chat, sides, sideTab, sideWait, chatOn, progress, watching, panelState, setPanelState, widths, setWidths, setJobsBody, setLogsBody, setRunBody, stageAt, specLog } = useApp();
    const mod = modName(isMac());

    return chatOn
        ? (
            <Drawer
                tabs={[
                    { key: "jobs", label: "Jobs", ...(progress.background ? { count: progress.background } : {}) },
                    { key: "logs", label: "Logs" },
                    { key: "shell", label: "Shell" },
                    ...(sides?.chats.length || sideWait || sideTab ? [{ key: "side", label: "Side chat", ...(sides?.chats.length ? { count: sides.chats.length } : {}) }] : []),
                    ...(watching ? [{ key: "run", label: "Run" }] : [])
                ]}
                active={panelState.drawer ?? "jobs"}
                onPick={key => setPanelState(now => ({ ...now, drawer: key as DrawerTab }))}
                onClose={() => setPanelState(({ drawer: _closed, ...rest }) => rest)}
                closeTitle={`Close (${mod}+J)`}
                height={sideTab ? Math.max(widths.drawer, DRAWER_SIDE_MIN) : widths.drawer}
                min={sideTab ? DRAWER_SIDE_MIN : DRAWER_MIN}
                max={DRAWER_MAX}
                onHeight={height => setWidths(current => ({ ...current, drawer: height }))}
                label="Height of the drawer"
                hidden={!panelState.drawer}
                className="eesha-drawer">
                <div className="eesha-drawer__body" hidden={panelState.drawer !== "jobs"} ref={setJobsBody} />
                <div className="eesha-drawer__body eesha-logs" hidden={panelState.drawer !== "logs"} ref={setLogsBody} />
                {/* Drawn only while it shows: the server keeps the shell and what it printed. */}
                {panelState.drawer === "shell" && chat
                    ? (
                        <div className="eesha-drawer__body eesha-drawer__shell">
                            <Suspense fallback={null}><ShellTab key={chat.chatId} /></Suspense>
                        </div>
                    )
                    : null}
                {sideTab ? <div className="eesha-drawer__body eesha-drawer__side"><SideChatTab /></div> : null}
                <div className="eesha-drawer__body eesha-drawer__run" hidden={panelState.drawer !== "run"} ref={setRunBody} />
            </Drawer>
        )
        : stageAt && panelState.drawer === "logs"
            ? (
                <Drawer
                    tabs={[{ key: "logs", label: "Logs" }]}
                    active="logs"
                    onPick={() => undefined}
                    onClose={() => setPanelState(({ drawer: _closed, ...rest }) => rest)}
                    closeTitle="Close"
                    height={widths.drawer}
                    min={DRAWER_MIN}
                    max={DRAWER_MAX}
                    onHeight={height => setWidths(current => ({ ...current, drawer: height }))}
                    label="Height of the drawer"
                    className="eesha-drawer">
                    <div className="eesha-drawer__body eesha-logs"><div className="log-tab"><LogPanel entries={specLog} /></div></div>
                </Drawer>
            )
            : null;
}
