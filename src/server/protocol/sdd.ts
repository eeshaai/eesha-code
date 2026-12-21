

/*
 * The SDD panel's shapes: specs, phases, the widget, the explorer, new spec offers and styles.
 */

// -------------------------------------------------------------------
// SDD - the specs in a workspace's main folder
// -------------------------------------------------------------------

/** One row of the SDD panel's list: a spec in the workspace's main folder. */
export interface SpecRowView {

    /** Its folder name - what it is known by. */
    name: string;

    /** The style that placed it. Absent: no style could place it. */
    style?: string;

    /** The phase waiting - "design" - or "implementing", or "done". Absent with no style. */
    phase?: string;

    /** How many of its phases are done, of how many. */
    done?: number;
    total?: number;

    /** A phase, or a wave of it, runs now. */
    working: boolean;

    /** The agent asked something in it and waits for an answer. */
    waiting: boolean;

    /** When its folder last changed, in ms - what a workspace page's "Recent specs" goes by. */
    modified?: number;

    /**
     * Made in another workspace on the same main folder - one per work
     * item. The list shows it after this workspace's own specs.
     */
    elsewhere?: true;
}

/** `API.sddSpecs`'s answer. */
export interface SpecListView {

    specs: SpecRowView[];

    /** Lines that are not specs: a style that would not load, two spec folders with one name. */
    notes: string[];

    /** The order: A to Z, or most recently changed first. Kept per workspace - `API.sddSort`. */
    sort: SpecSort;
}

/** How the SDD panel orders a workspace's specs, in the Specs view. */
export type SpecSort = "alpha" | "recent";

/** One phase of a spec, in the spec list - `API.sddExplorer`. */
export interface SpecPhaseView {

    /** The stage id - what its sessions are filed under. */
    id: string;

    /** What it is called on screen. */
    label: string;

    /** Done, the one to run now, or later. */
    status: "done" | "next" | "upcoming";

    /** The Idea step: Eesha writes it from the New spec form, with no chat. */
    chatless?: true;

    /** The file it writes - `design.md`. The implementation writes none: the plan it works from, once that is written. */
    file?: string;

    /** The full path of `file`. Only in `API.sddWidget`'s answer: the spec's tab shows it in its top bar. */
    path?: string;

    /** Its file is there and not empty. Never on the implementation. */
    written?: true;

    /** The tasks are run from it, wave by wave: the implementation, or a written plan that starts its own tasks. */
    plan?: true;

    /** The runtime it would start on now, by its id. Only in `API.sddWidget`'s answer. */
    runtime?: string;

    /** It has a prompt of its own to show. */
    prompt?: true;

    /** Not a phase of its own on screen: the one before it starts its work and shows its chats. */
    hidden?: true;
}

/** A plugin that has a page for a spec: its ref, and what the page is called. */
export interface SpecPluginPage {

    ref: string;

    label: string;
}

/**
 * The document of a phase chat's own phase, for the widget over the
 * chat - see {@link SpecWidgetView}.
 */
export interface SpecWidgetDoc {

    /** The stage id of the phase that writes it. */
    phase: string;

    /** Its file name - `design.md`. */
    file: string;

    /**
     * How many of its blocks differ from the copy put aside before the
     * phase's last turn - what "What changed" on the spec's page marks.
     * Absent: no copy was put aside, so there is nothing to compare.
     */
    changed?: number;

    /** How many review notes on it are open. */
    notes: number;

    /** The open notes as one message for the chat, as "Send notes to the chat" on the spec's page writes them. Absent with none. */
    notesText?: string;
}

/** The phase the widget's Start would begin - see {@link SpecWidgetView}. */
export interface SpecWidgetNext {

    id: string;

    label: string;

    /** Why it cannot start yet: open questions in a document before it. */
    blocked?: string;

    /** The implementation phase: it starts from the plan on the spec's page, wave by wave, not from the widget. */
    plan?: true;
}

/**
 * `API.sddWidget`'s answer: what the widget over a phase chat shows
 * about the chat's spec. Read from the spec folder on every ask.
 */
export interface SpecWidgetView {

    spec: string;

    /** In the order they run. Empty when no style could place the spec. */
    phases: SpecPhaseView[];

    /** A phase or a wave of the spec runs now. */
    working: boolean;

    /** Its agent asked something and nobody answered yet. */
    waiting: boolean;

    /** The document of the chat's phase. Absent: the phase has none, or it is not written yet. */
    doc?: SpecWidgetDoc;

    /** The first phase not done. Absent: every phase is done. */
    next?: SpecWidgetNext;

    /** The plan has waves to draw as a graph. */
    waves?: true;

    /** The pages of the plugin the spec's phases run on. Absent: it has none. */
    pages?: SpecPluginPage[];
}

/** One spec in the spec list: its list row, how it runs, and its phases. */
export interface SpecTreeRow extends SpecRowView {

    /** Kiro or Spec Kit. Absent: an Eesha style. */
    native?: "kiro" | "speckit";

    /** The folder its spec folders sit in, from the workspace folder - `.eesha/specs`, `.kiro/specs`, `specs`. */
    root: string;

    /** In the order they run. Empty when no style could place the spec. */
    phases: SpecPhaseView[];
}

/** One folder of a workspace in the spec list. */
export interface SpecFolderView {

    folder: string;

    /** The workspace's main folder. */
    main: boolean;

    specs: SpecTreeRow[];

    /** Lines that are not specs - a style that would not load, two spec folders with one name. */
    notes: string[];

    /** Why the folder's specs could not be read. */
    problem?: string;
}

/** `API.sddExplorer`'s answer. */
export interface SpecExplorerView {

    folders: SpecFolderView[];

    sort: SpecSort;
}

/** One spec in the start page's "Recent specs": its list row and the workspace that made it. */
export interface RecentSpecView extends SpecRowView {

    /** The key of the workspace that made it. */
    workspace: string;

    /** The folder it is in, when that is not the workspace's main folder. */
    folder?: string;
}

/** `API.sddRecent`'s answer. */
export interface RecentSpecsView {

    /** Most recently changed first. */
    specs: RecentSpecView[];
}

/** One session of a spec's phase, in the spec's ⋯ menu - `API.sddSessions`. */
export interface SpecSessionView {

    /** The phase id, or an implementation chat - `implement@wave:2`. */
    ownerId: string;

    /** 1 for the owner's first session. */
    iteration: number;

    /** The session the spec's page still talks to. Earlier ones are read only. */
    current: boolean;

    at: number;

    model?: string;

    /** How it ended - `success` or `failed`. Absent while it runs. */
    status?: string;

    /** What the person typed when they started it - a revise note. */
    note?: string;

    /** The phase chat it ran in - a normal session. Absent for a run from before phase chats were sessions. */
    chatId?: string;
}

/** What the New spec window offers - `API.sddOffers`. */
export interface NewSpecOffers {

    /** The "kind (style)" rows. */
    types: { label: string; styleId: string; specTypeId: string }[];

    /** Styles in `sdd.styles` that could not be loaded, with why. */
    broken: { id: string; error: string }[];

    /** Where a spec can start from - "manual", "ado", "gh", "file" - with what the window calls each. */
    sources: { id: string; label: string }[];

    /** `sdd.source` settles it: the window does not ask. */
    source?: string;

    /** The folder each style's specs are made in, by style id. */
    roots: Record<string, string>;

    /** The spec folder names already taken. */
    taken: string[];

    /**
     * Kiro and Spec Kit - the "How it runs" choice beside the Eesha
     * styles above. Each one runs that tool's own spec process.
     */
    native: NativeOffer[];
}

/** One tool New spec can start a spec with - see {@link NewSpecOffers.native}. */
export interface NativeOffer {

    /** `kiro` or `speckit` - also its style's id. */
    id: string;

    label: string;

    /** The kinds of spec it makes, its usual one first. `detail` is what Create does with that kind, in one line. */
    types: { id: string; label: string; detail: string }[];

    /** Where its specs go - the folder Create makes the spec in, or Spec Kit's own. */
    root: string;

    /** Why it cannot be picked in this workspace, when it cannot. */
    problem?: string;
}

/**
 * What Create answers: the spec's name, why not - or, for Spec Kit, a
 * chat to open with its first command in the box, since Spec Kit names
 * the spec folder and the branch itself.
 */
export type NewSpecAnswer =
    | { name: string; chatId?: string; note?: string }
    | { problem: string }
    | { chat: { folder: string; workspace: string; text: string } };

/** One New spec - `API.sddCreate`. */
export interface NewSpecAsk {

    /** The workspace, by its key - see `workspaceKey`. */
    workspace: string;

    styleId: string;

    /** The kind of spec, by its id in the style. Kiro and Spec Kit: empty means the first kind. */
    specTypeId: string;

    source: string;

    /** The spec's folder name. */
    name: string;

    /**
     * `manual`: the one line saying what it is about. `ado` / `gh`: the
     * id or link. Kiro and Spec Kit: the description their first
     * command is sent with.
     */
    text?: string;

    /** `file`: full paths of the files with the ask, copied into the spec folder. */
    files?: string[];

    /** The workspace folder the spec goes in. Absent: the main folder. */
    folder?: string;
}

/** Where a copied style can go. The workspace is offered first. */
export type CopyStylePlace = "workspace" | "profile";

/** What the Copy a style window offers - `API.sddCopyOffers`. */
export interface CopyStyleOffers {

    /** The built-in styles, each with the files a copy takes and the name it would get. */
    styles: { id: string; files: string[]; suggested: string }[];

    /** The folders a copy can go to, the workspace first. */
    places: { id: CopyStylePlace; label: string; folder: string; detail: string }[];
}

/** One copy - `API.sddCopyStyle`. */
export interface CopyStyleAsk {

    /** The workspace, by its key - see `workspaceKey`. */
    workspace: string;

    /** The built-in style to copy. */
    styleId: string;

    place: CopyStylePlace;

    /** The new style's name: its folder and its `id:`. */
    name: string;
}

/** Write a style with AI - `API.sddWriteStyle`. The built-in Custom style is the one copied. */
export interface WriteStyleAsk {

    /** The workspace, by its key - see `workspaceKey`. */
    workspace: string;

    place: CopyStylePlace;

    /** The new style's name: its folder and its `id:`. */
    name: string;

    /** What the style should do, in the person's own words. */
    text: string;
}

/** A chat that writes a style: which style, kept by the page for that chat. */
export interface StyleChat {

    /** The style's id - its folder's name. */
    id: string;

    /** The style's folder, as a full path. */
    folder: string;

    /** The workspace the style was made from. The style is checked through it. */
    workspace: string;
}

/**
 * The copy is made: the chat to open - its folder, its workspace when it
 * has one, the message for its box and the files to attach - and the
 * style that chat writes. Nothing is sent.
 */
export type WriteStyleAnswer =
    | { chat: { folder: string; workspace?: string; text: string; files: string[] }; style: StyleChat }
    | { problem: string };

/**
 * A style loaded the way New spec loads it - `API.sddCheckStyle`. It
 * loads: each kind of spec with its phases, in order, and whether New
 * spec offers it. It does not: why.
 */
export type StyleCheck =
    | { loads: true; name: string; types: { label: string; phases: string[] }[]; offered: boolean }
    | { loads: false; problem: string };

/** `API.sddFileSpec`'s answer: the spec and stage whose document the file is. Empty: no spec of the workspace writes it. */
export interface SpecOfFileView {

    spec?: string;

    /** The folder of the workspace the spec is in, when it is not the main one. */
    folder?: string;

    /** The stage that writes the file. */
    phase?: string;
}
