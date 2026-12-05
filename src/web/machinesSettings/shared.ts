import { type MachineTest, type MachineView } from "../../server/protocol";

/*
 * Helpers that more than one part of MachinesSettings.tsx uses.
 */

export type Shell = MachineView["shell"];

/** A kind of machine the Add window can fill the fields from. */
export type Start = "windows" | "linux" | "vagrant" | "docker";

/** The Add or Edit window, as typed. */
export interface Draft {

    /** Edit: the machine's name in settings.json now. Add: absent. */
    was?: string;

    /**
     * Edit: the arguments as they are in settings.json and as the line
     * shows them. While the line is not changed, the list itself is sent
     * back, so an argument the line cannot spell stays as it is.
     */
    wasArgs?: { line: string; list: string[] };

    /** The Start from button last pressed. */
    start?: Start;

    name: string;

    /** Empty until one is picked: Add makes you pick. */
    shell: Shell | "";

    command: string;

    args: string;

    folder: string;

    hostFolder: string;
}

/** A machine's last Test: running, what came back, or why it did not run. */
export interface Tested {

    running: boolean;

    result?: MachineTest;

    problem?: string;
}

/**
 * Arguments as one line, the way the Arguments field reads them: one
 * with a space, or an empty one, in double quotes.
 */
export function argsLine(args: readonly string[]): string {

    return args.map(arg => !arg || /\s/.test(arg) ? `"${arg}"` : arg).join(" ");
}
