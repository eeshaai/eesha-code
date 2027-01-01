import type { MachineView } from "../protocol";

/*
 * The settings page's shapes: what it shows and what it changes.
 */

/** The page's colours: dark, light, or the computer's own setting. */
export type ThemeChoice = "dark" | "light" | "system";

/** Where Eesha Code's pages open: an app window (no address bar or tabs), or a normal browser tab. */
export type WindowChoice = "app" | "tab";

/** Where files open: right of the session, or in the center with the chat on the right. */
export type EditorAreaChoice = "right" | "center";

/** What the settings page shows - `POST /api/settings`. */
export interface SettingsView {

    /** ~/.eesha/settings.json. */
    file: string;

    /** The file's text. Empty when there is no file yet. */
    text: string;

    /** Why the file could not be read as settings. The simple controls are off until it is fixed in the text box. */
    problem?: string;

    theme: ThemeChoice;

    /** The page's text size in px. */
    fontSize: number;

    /** `eesha.windows` - where Eesha Code's pages open. */
    windows: WindowChoice;

    /** `eesha.editorArea` - which side of a session its open files take. */
    editorArea: EditorAreaChoice;

    /** The port in the file - used from the next start. */
    port: number;

    /** The port this server listens on now. */
    runningPort: number;

    /** `eesha.workingFolders` - where the person keeps their code, in the file's order. */
    workingFolders: string[];

    /**
     * Every runtime Eesha Code knows, in the picker's order: whether its
     * program was found, whether the picker shows it, and whether the
     * person added it (`own`) - only those can be removed.
     */
    runtimes: { id: string; program: string; found?: string; install: string; shown: boolean; own: boolean }[];


    /** settings.json names the runtimes the picker shows (`ai.providers`). Without it, the picker shows the ones found on this machine. */
    providersListed: boolean;

    /**
     * The runtime a new chat starts on: `ai."ai@1".provider` when it is
     * shown, else the first runtime shown. Always one of the shown ones.
     */
    defaultRuntime?: string;

    /**
     * `eesha.commandCheck` - the runtime and model a failed command block
     * is checked with. Not set: failed blocks get no Check button.
     */
    commandCheck?: { runtime: string; model: string };

    /** The cards of the Connectors section, and the words the settings search finds each by. */
    connectors: { id: string; title: string; words: string }[];

    /** The feature flags that change something in Eesha Code, on or off, with what each does. */
    flags: { name: string; text: string; on: boolean }[];

    /**
     * `eesha.runtimes` - per runtime id, its own tools turned off.
     * A runtime not here keeps all its tools.
     */
    runtimeTools: Record<string, RuntimeToolsView>;

    /** The `hooks` list, in the file's order, checked. Empty when the file cannot be read. */
    hooks: HookView[];

    /** When a hook can run: the `on` values the server knows, in order. */
    hookMoments: string[];

    /** The kinds of tool call a tool hook can ask for (`what`). */
    hookKinds: string[];

    /**
     * The environment variables the Environment section lists, sorted:
     * the server's own and any `env.denied` names the server does not
     * have. `allowed`: agents, their MCP servers and every command Eesha
     * Code runs get it. The system names that always pass (PATH, TEMP,
     * the home folders) are left out. Empty when the file cannot be read.
     */
    env: { name: string; allowed: boolean }[];

    /** The `machines` section, in the file's order, checked. Empty when the file cannot be read. */
    machines: MachineView[];

    storage: {

        /** ~/.eesha/trash - files an Undo removed. */
        trash: { files: number; bytes: number };

        /** Scratch folders no chat uses any more - their chat was deleted. */
        scratch: { folders: number; bytes: number };
    };
}

/** One runtime's tool settings - see `SettingsView.runtimeTools`. */
export interface RuntimeToolsView {

    toolsOff: string[];
}

/** One hook as the settings page shows it - see `SettingsView.hooks`. */
export interface HookView {

    /** When it runs: `beforeTool`, `turnEnd`, ... */
    on: string;

    /** The command. */
    run: string;

    /** The kinds of tool call that start it. Left out: every kind. */
    what?: string[];

    /** Seconds before it is stopped. */
    timeout: number;
}

/** One change from the settings page's simple controls - `POST /api/settings/change`. */
export interface SettingsChange {

    theme?: ThemeChoice;

    /** The page's text size in px, 12 to 24. */
    fontSize?: number;

    /** Where Eesha Code's pages open. */
    windows?: WindowChoice;

    /** Which side of a session its open files take. */
    editorArea?: EditorAreaChoice;

    port?: number;

    /** The working folders, replaced whole: full paths. An empty list removes `eesha.workingFolders`. */
    workingFolders?: string[];

    /** The runtimes the picker shows, in order. */
    providers?: string[];

    /** The runtime a new chat starts on - written as `ai."ai@1".provider`. One of the shown runtimes. */
    defaultRuntime?: string;

    /** One flag on or off. */
    flag?: { name: string; on: boolean };

    /** One runtime's tool settings, replaced whole. An empty list removes the runtime's entry. */
    runtimeTools?: { id: string } & RuntimeToolsView;

    /** One environment variable allowed, or denied: taken out of or written into `env.denied`. */
    env?: { name: string; allowed: boolean };

    /** The runtime and model failed command blocks are checked with. `null` removes `eesha.commandCheck`. */
    commandCheck?: { runtime: string; model: string } | null;
}
