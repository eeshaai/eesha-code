import { useEffect, useState } from "react";

import { API, FolderListing } from "../server/protocol";
import { bridge } from "./bridge";

export { FolderChoice } from "./workspaceFolders/FolderChoice";

/*
 * The folder part of the workspace window (WorkspaceDialog.tsx): a list
 * of the folders used before, then the git repos in the working folders
 * (Settings > General), with "Browse for another…" as its last choice.
 * That choice opens a small folder browser under the list: walk the
 * working folders, drives and folders, or type a path, then press "Use
 * this folder".
 *
 * The UI library's folder picker is not used here: it always shows its
 * big browser. Other windows use it.
 */

/**
 * The folders used before, newest first, then the git repos in the
 * working folders, last git activity first - read once from the server.
 * The server leaves out of the repos the ones used before.
 */
export function useRecentFolders(): string[] {

    const [recent, setRecent] = useState<string[]>([]);

    useEffect(() => {

        let live = true;

        void bridge.request<FolderListing>(API.folders, {}).then(answer => {

            if (live && Array.isArray(answer.recent))
                setRecent([...answer.recent, ...(answer.repos ?? [])]);
        }).catch(() => undefined);

        return () => { live = false; };
    }, []);

    return recent;
}
