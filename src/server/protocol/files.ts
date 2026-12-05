

/*
 * Folder listings and the files pane.
 */

/** A folder the browser lists. */
export interface FolderEntry {

    name: string;

    path: string;

    /** A file, not a folder - listed only when files were asked for. */
    file?: true;
}

/** `POST /api/folders` - one folder's subfolders, or the top level. */
export interface FolderListing {

    /** The folder listed. Empty for the top level - the drives on Windows. */
    path: string;

    /** One level up. Absent at the top level; an empty string is the top level. */
    parent?: string;

    entries: FolderEntry[];

    /** Why the folder could not be read. */
    problem?: string;

    /** Only at the top level: folders used before, newest first. */
    recent?: string[];

    /**
     * Only at the top level: the git repos in the working folders - each
     * working folder that is one, and the folders directly inside it that
     * are - last git activity first. Ones in `recent` are left out.
     */
    repos?: string[];

    /** Only at the top level: the working folders that exist now, in the settings' order. */
    working?: string[];
}

/** One row of the files pane: a file or a folder. */
export interface FileItem {

    name: string;

    /** The full path - what the pane asks for next, and what goes in the compose box. */
    path: string;

    folder: boolean;
}
