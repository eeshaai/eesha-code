import { useEffect, useState } from "react";

import { chatAddress, goTo, onSettingsMove, sddInAddress, type SettingsSection, specInAddress, type SpecInAddress, workspaceAddress, workspaceInAddress } from "../pageRoute";
import { phaseChatOf, readAddress } from "./helpers";

/*
 * What the address says the page is: Settings, a workspace page, an
 * older spec link, and the spec tab it names.
 */

export function usePageAddress() {

    /**
     * The Settings section on screen, from the address. A move to another
     * section changes only this: the rest of the page stays as it is.
     */
    const [page, setPage] = useState<SettingsSection | undefined>(readAddress);

    useEffect(() => onSettingsMove(() => setPage(readAddress())), []);

    /** Settings is open. */
    const settings = page !== undefined;

    /**
     * An older spec link - `/sdd?workspace=...&spec=...`. There is no spec
     * page any more: the page goes on at once, to the spec's newest phase
     * chat with the spec as a tab, or to its workspace page.
     */
    const [oldSpecLink] = useState(sddInAddress);

    /**
     * A workspace page's address: the workspace's key (empty when the
     * address names none). Nothing: not a workspace page. Moving to a
     * session or a spec from it loads no page (`goTo` in pageRoute.ts).
     */
    const [workspaceAt] = useState(workspaceInAddress);

    /** A workspace page is open. */
    const workspacePage = workspaceAt !== undefined && !oldSpecLink;

    /** The spec tab the address named when the page loaded. Opened once its workspace is known. */
    const [specAt] = useState(specInAddress);

    /** The page is one stage of a spec, with no session: the spec and the stage. The page finds the stage when none is named (StagePage.tsx). */
    const stageAt = workspacePage ? specAt : undefined;

    /** The address's spec tab was opened, or dropped. From then on the address follows the spec tabs. */
    const [specRestored, setSpecRestored] = useState(specAt === undefined || workspacePage);

    // An older spec link goes on to where the spec is now - see
    // `oldSpecLink`. With no workspace in it, to the start page.
    useEffect(() => {

        if (!oldSpecLink)
            return;

        const { workspace, spec, folder } = oldSpecLink;

        if (!workspace)
            return goTo(chatAddress(undefined), true);

        if (!spec)
            return goTo(workspaceAddress(workspace), true);

        const tab: SpecInAddress = { spec, ...(folder ? { folder } : {}) };

        void phaseChatOf(workspace, tab, oldSpecLink).then(id => goTo(id ? chatAddress(id, tab) : workspaceAddress(workspace, tab), true));

    }, [oldSpecLink]);

    return { page, settings, oldSpecLink, workspaceAt, workspacePage, specAt, stageAt, specRestored, setSpecRestored };
}
