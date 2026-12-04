/*
 * File explorer's address. The server, the `eesha` command and the page
 * make and read it the same way, from this file.
 *
 *   /explorer                 File explorer: the tree starts at the drives
 *   /explorer?path=<folder>   the same, with the tree opened down to that folder
 *
 * File explorer is a page of its own, read only. It needs no session and
 * no workspace: it only shows folders and files.
 */

/** File explorer's path. */
export const EXPLORER_PATH = "/explorer";

/** File explorer's address. `folder`: a full path - the tree opens down to it. */
export function explorerAddress(folder?: string): string {

    return folder ? `${EXPLORER_PATH}?${new URLSearchParams({ path: folder })}` : EXPLORER_PATH;
}

/** What a File explorer address asks for. Nothing: the address is not File explorer's. */
export function explorerOfAddress(pathname: string, search: string): { folder?: string } | undefined {

    if (pathname !== EXPLORER_PATH)
        return undefined;

    const folder = new URLSearchParams(search).get("path") || undefined;

    return folder ? { folder } : {};
}
