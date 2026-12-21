import { useCallback, useEffect, useState } from "react";

import { bridge } from "../bridge";
import { specOnAddress } from "../pageRoute";
import { readWatched } from "../widgets/watchedSpec";
import { keepPanel, startPanel } from "./carried";
import { loadPanels, loadWidths, NAV_MIN, PANEL_ON_LOAD, type PanelState, pickDrawer, savePanels, saveWidths, type View, Widths } from "../sideState";

/*
 * The page's layout: the panel on the left and its view, the drawer,
 * the widths, the footer's popup, and the editor hidden or maximized.
 */

export function usePanels(chatId: string | undefined, oldSpecLink: unknown, workspacePage: boolean, settings: boolean) {

    /** A spec's session or stage: listed in the Specs view only. A chat tied to a spec by its use has the same kind of address, but is a normal session. */
    const [ofSpec] = useState(() => !settings && specOnAddress() !== undefined && !readWatched(chatId));

    /** The panel as it was on the page before, when it stays - see carried.ts. */
    const [cameFrom] = useState(() => startPanel(ofSpec));

    /** The module panel's width. Not kept: every page load starts at the narrowest. */
    const [navWidth, setNavWidth] = useState(cameFrom?.navWidth ?? NAV_MIN);

    /**
     * The panels this session had open before a reload of this browser
     * tab. Not on a workspace page or Settings: those
     * decide their own panels.
     */
    const [keptPanels] = useState(() => oldSpecLink || workspacePage || settings ? undefined : loadPanels(bridge.chatId));

    /**
     * The layout a session keeps: whether the panel on the left shows and
     * which view it shows, and the drawer's tab. A session's reload uses
     * what it kept; otherwise PANEL_ON_LOAD.
     */
    const [panelState, setPanelState] = useState<PanelState>(() => {

        const own = keptPanels ?? (ofSpec ? { ...PANEL_ON_LOAD, view: "specs" as const } : PANEL_ON_LOAD);
        const start = cameFrom ? { ...own, open: cameFrom.state.open, view: cameFrom.state.view } : own;

        // A spec's session is listed in the Specs view only, so its page never starts on the Sessions view, a reload included.
        return ofSpec && start.view === "sessions" ? { ...start, view: "specs" } : start;
    });

    useEffect(() => keepPanel(panelState, navWidth, ofSpec), [panelState, navWidth, ofSpec]);

    /** The panel on the left shows. */
    const listOpen = panelState.open;

    /** Shows or hides the panel on the left. */
    const setListOpen = useCallback((open: boolean | ((now: boolean) => boolean)) =>
        setPanelState(now => ({ ...now, open: typeof open === "function" ? open(now.open) : open })), []);

    // Keeps the session's panel for a reload of this browser tab.
    useEffect(() => {

        if (!oldSpecLink && !workspacePage && !settings)
            savePanels(chatId, panelState);

    }, [chatId, panelState, oldSpecLink, workspacePage, settings]);

    /** The views shown once: their panes stay drawn (hidden) while another view shows, so they keep their open folders. */
    const [visited, setVisited] = useState<ReadonlySet<View>>(() => new Set([panelState.view]));

    useEffect(() => {

        if (!visited.has(panelState.view))
            setVisited(current => new Set([...current, panelState.view]));

    }, [panelState.view, visited]);

    /** The footer's open popup, by key - one at a time on the whole footer. */
    const [footerPop, setFooterPop] = useState<string | undefined>();

    /** The editor was hidden with Hide editor. Its tabs stay open. */
    const [editorHidden, setEditorHidden] = useState(false);

    /**
     * The editor is maximized: the chat (or the workspace page) and the
     * workspace panel are hidden, so the editor takes the row. Each panel keeps whether it was open, and
     * shows again as it was. Only while the editor shows; never kept for
     * a reload.
     */
    const [besideHidden, setBesideHidden] = useState(false);

    /** The width of the chat beside the editor - kept in this browser. */
    const [widths, setWidths] = useState<Widths>(loadWidths);

    useEffect(() => saveWidths(widths), [widths]);

    /** The drawer's Run tab: whether the chat draws a command picked with Watch in drawer. */
    const [watching, setWatching] = useState(false);

    /** The chat's log in the drawer: it opens there, or the drawer closes when it already shows it. */
    const toggleLogs = useCallback(() => setPanelState(now => pickDrawer(now, "logs")), []);

    /** The session's shell in the drawer: the same way. */
    const toggleShell = useCallback(() => setPanelState(now => pickDrawer(now, "shell")), []);

    /** The drawer's Jobs tab: it opens, or the drawer closes when it already shows it. */
    const toggleJobs = useCallback(() => setPanelState(now => pickDrawer(now, "jobs")), []);

    /** Watch in drawer: the drawer opens on its Run tab. Nothing watched any more: the tab goes, and the drawer with it when it showed that tab. */
    const watchCommand = useCallback((on: boolean) => {

        setWatching(on);
        setPanelState(now => on
            ? { ...now, drawer: "run" }
            : now.drawer === "run"
                ? (({ drawer: _gone, ...rest }) => rest)(now)
                : now);
    }, []);

    /** "See all changes": the panel shows the AI changes view - every turn's changed files. Already there: it stays. */
    const showChanges = useCallback(() => {

        setBesideHidden(false);
        setPanelState(now => ({ ...now, open: true, view: "changes" }));
    }, []);

    return {
        navWidth, setNavWidth, panelState, setPanelState, listOpen, setListOpen, visited, setVisited, footerPop, setFooterPop,
        editorHidden, setEditorHidden, besideHidden, setBesideHidden, widths, setWidths, watching,
        toggleLogs, toggleShell, toggleJobs, watchCommand, showChanges
    };
}
