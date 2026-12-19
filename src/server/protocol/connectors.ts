/*
 * Connectors: what the Connectors page gets about each one. The page
 * draws a card from it and knows no connector by name.
 */

/** Off, Read, or Read and write. */
export type ConnectorAccess = "off" | "read" | "write";

/** Things to pick in the Connect window, in a group: an organization with its projects, an owner with its repos. */
export interface OfferedGroup {

    name: string;

    items: string[];
}

/** What the Connect window says about what there is to pick. */
export interface ReachTexts {

    /** Above the list. */
    help: string;

    /** There is nothing to tick. */
    empty: string;

    /** Nothing was ticked. */
    none: string;

    /** What a typed line must look like, as a regular expression. */
    shape: string;

    /** Said when it does not. */
    wrong: string;
}

/** What the page saves when the person connects or edits. */
export interface ConnectorChoices {

    /** What is in reach, each as the page shows it. */
    reach: string[];

    sources: Record<string, ConnectorAccess>;
}

/** One card in the settings page's Connectors section. */
export interface ConnectorCard {

    id: string;

    title: string;

    /** What it is for, in one line. */
    about: string;

    /** Its switch is on. Sessions get one with a sign-in only once it is connected too: `config` is there. */
    on: boolean;

    /** Not there: it needs no sign-in, so there is nothing to connect. */
    signIn?: {

        /** The program that signs in, like "gh". */
        cli: string;

        /** The command that signs in, like "gh auth login". */
        command: string;

        /** The program is on this machine. */
        installed: boolean;

        /** How to install it, when it is not. */
        install?: string;

        /** Who is signed in. */
        account?: string;

        /** Who is signed in is not known yet: the program is still being asked. */
        checking?: boolean;

        /** A sign-in is running now. */
        running: boolean;
    };

    /** What there is to pick. Not there: it reaches nothing that is picked. */
    reach?: {

        /** What one is called, in the plural: "projects". */
        items: string;

        /** What to type, as an example. */
        example: string;

        texts: ReachTexts;

        /** A group can be picked itself and covers everything in it. Else picking a group ticks each of its items. */
        groupIsOne: boolean;

        /** What the git remotes of the saved and recent folders point to. */
        found: string[];

        /** Everything the signed-in account has, in groups. Shown under `found`. */
        offered: OfferedGroup[];
    };

    /** Each thing it can reach, set to Off, Read, or Read and write. */
    sources?: {

        id: string;

        label: string;

        /** Said after the label, in brackets. */
        note?: string;

        /** Read is the most it can have. */
        readOnly?: true;

        /** Off when first connected. The others start on Read. */
        startsOff?: true;
    }[];

    /** The saved choices. Not there: not connected, or nothing to connect. */
    config?: ConnectorChoices;
}
