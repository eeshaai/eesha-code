import type { ConnectorAccess } from "./connectors";

/*
 * Memory: the rows, choices and edits the memory pages send and show.
 */

// -------------------------------------------------------------------
// Memory - short facts kept between sessions, in ~/.eesha/memory.db.
// See memory/Memory.ts.
// -------------------------------------------------------------------

/** Who gets a memory: every session, one workspace's sessions, or any session with one folder. */
export type MemoryLevel = "global" | "workspace" | "folder";

/** Who wrote a memory: an agent through the tools, or the person on the Memory page. */
export type MemoryAuthor = "ai" | "person";

export interface MemoryRow {

    id: number;

    level: MemoryLevel;

    /** Empty for global, the workspace's key, or the folder's key (see `folderKey`). */
    owner: string;

    /** A folder memory's folder as it was written, for showing. Empty otherwise. */
    place: string;

    title: string;

    text: string;

    author: MemoryAuthor;

    /** In ms. */
    created: number;

    updated: number;
}

/** A runtime that keeps a memory of its own. Both ways to run Claude share one, and both ways to run Copilot. */
export type MemoryRuntime = "claude" | "kiro" | "copilot";

/** Which memory a runtime's sessions use: Eesha Code's alone, or the runtime's own, with every save made in both. */
export type MemoryPick = "eesha" | "own";

/**
 * What the person chose for memory - `eesha.memory` in settings.json.
 * Machine wide, like every connector's choices.
 */
export interface MemoryChoices {

    /** Off: no session gets the memory. Read: sessions read it. Write: they also save, change and delete. */
    access: ConnectorAccess;

    /** The AI's save, change or delete asks the person first, every time. Off: it only shows a notice. */
    askOnSave: boolean;

    /**
     * Which memory each runtime with one of its own uses. One that is not
     * here has not been picked yet: the first message to it asks.
     */
    use: Partial<Record<MemoryRuntime, MemoryPick>>;
}

/** One group on the Memory page: a level's memories under one owner. */
export interface MemoryGroup {

    level: MemoryLevel;

    owner: string;

    /** "Global", the workspace's name, or the folder's path. */
    label: string;

    /** A workspace that is archived or gone, or a folder that is not on disk now. */
    missing?: "archived" | "gone";

    memories: MemoryRow[];
}

/** The answer to every `API.memory*` route that changes or reads the page. */
export interface MemoryView {

    /** Memory is on - its switch on the Connectors page. */
    on: boolean;

    /** As they are saved, also while memory is off. */
    choices: MemoryChoices;

    groups: MemoryGroup[];

    /** Where a memory can be put: every workspace that is not archived, by key and name. */
    workspaces: { key: string; name: string }[];

    /** Every folder the workspaces and the recent list know, full paths. */
    folders: string[];
}

/** A memory as the Memory page sends it to be saved. `id`: change that one. */
export interface MemoryEdit {

    id?: number;

    level: MemoryLevel;

    /** The workspace's key, or the folder's full path. Not sent for global. */
    owner?: string;

    title: string;

    text: string;
}
