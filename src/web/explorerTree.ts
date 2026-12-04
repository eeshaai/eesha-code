import type { ExplorerRow, FileEntry } from "../view/ui";

/*
 * File explorer's tree, worked out from what the page has read: which
 * rows show, and which folders to open to reach a folder the address
 * names (`/explorer?path=<folder>`). Only the drawing is the UI library's
 * (FileExplorer).
 */

/**
 * A folder path to compare by: `/` between folders, no `/` at the end
 * (only `/` itself keeps it), and a Windows path in lower case, as
 * Windows does not tell `D:\Work` from `d:\work`.
 */
export function folderKey(folder: string): string {

    const forward = folder.replace(/\\/g, "/");
    const trimmed = forward.replace(/\/+$/, "") || (forward.startsWith("/") ? "/" : "");

    return /^[a-zA-Z]:/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

/**
 * The folders from the top down to `folder`, each as `folderKey` writes
 * it: `D:\Work\eesha` is `d:`, `d:/work`, `d:/work/eesha`; `/home/me` is
 * `/`, `/home`, `/home/me`.
 */
export function foldersDownTo(folder: string): string[] {

    const key = folderKey(folder);

    if (!key)
        return [];

    const rooted = key.startsWith("/");
    const names = key.split("/").filter(Boolean);
    const chain: string[] = rooted ? ["/"] : [];

    names.forEach((_, at) => chain.push(`${rooted ? "/" : ""}${names.slice(0, at + 1).join("/")}`));

    return chain;
}

/** The folder among `entries` that `key` names. */
export function folderIn(entries: readonly FileEntry[], key: string): FileEntry | undefined {

    return entries.find(one => one.isDirectory && folderKey(one.relativePath) === key);
}

/** What the tree has read and opened. */
export interface TreeState {

    /** The top: the drives. */
    top: readonly FileEntry[];

    /** Each folder's entries once read, by its path. */
    loaded: Readonly<Record<string, readonly FileEntry[]>>;

    /** The folders open now, by their path. */
    expanded: Readonly<Record<string, boolean>>;

    /** The folders being read now, by their path. */
    reading: Readonly<Record<string, boolean>>;
}

/** The rows on screen: the top, and inside each open folder its entries, right after it. */
export function treeRows(state: TreeState): ExplorerRow[] {

    const rows: ExplorerRow[] = [];

    const walk = (entries: readonly FileEntry[], level: number, parent?: string): void => entries.forEach((entry, index) => {

        const path = entry.relativePath;
        const open = entry.isDirectory && !!state.expanded[path];
        const children = state.loaded[path];

        rows.push({
            entry,
            level,
            setSize: entries.length,
            posInSet: index + 1,
            ...(parent !== undefined ? { parent } : {}),
            ...(entry.isDirectory ? { open } : {}),
            ...(state.reading[path] ? { reading: true } : {}),
            ...(open && children?.length === 0 ? { empty: true } : {})
        });

        if (open && children)
            walk(children, level + 1, path);
    });

    walk(state.top, 1);

    return rows;
}
