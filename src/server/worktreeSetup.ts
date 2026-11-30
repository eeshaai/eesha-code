import { CommandRuns, findShells, type RunEnd, type Shell } from "./commands";
import type { WorktreeSetupView } from "./protocol";

/*
 * The setup command of a workspace's worktree (`WorktreeSetup.run`, like
 * `npm ci`): run once right after the worktree is made, and again with
 * Run again. One per workspace at a time. It runs in the shell
 * background jobs use, in the worktree's folder.
 *
 * A typed message waits for it (ServerChatHost.beforeTurn): a session
 * must not start on a worktree whose packages are half installed.
 *
 * Kept by the running server only: after a restart nothing runs, and
 * the line shows no setup.
 */

/** How much of the end of its output is kept. */
const LAST_CHARS = 4000;

/** How many of its last lines the page shows. */
const LAST_LINES = 15;

interface Setup {

    view: WorktreeSetupView;

    /** Its run's id in `runs`. */
    run?: string;

    output: string;

    /** Settled when it ends. */
    ended: Promise<void>;

    end(): void;
}

export class WorktreeSetups {

    private readonly setups = new Map<string, Setup>();

    private readonly runs: CommandRuns;

    /** `changed`: a setup started or ended - the page reads the workspace's line again. */
    constructor(private readonly changed: (key: string) => void, private readonly shell: () => Shell | undefined = () => findShells()[0]) {

        this.runs = new CommandRuns((key, _id, part) => this.got(key, part));
    }

    /** Starts the command in `folder` for the workspace `key`. Refused while one runs for it. */
    start(key: string, folder: string, command: string): { problem: string } | { ok: true } {

        if (this.setups.get(key)?.view.state === "running")
            return { problem: "The setup is still running." };

        const shell = this.shell();

        if (!shell)
            return { problem: "No shell was found on this machine to run the setup command in." };

        let end = (): void => undefined;
        const ended = new Promise<void>(resolve => { end = resolve; });

        const setup: Setup = { view: { command, state: "running", last: "" }, output: "", ended, end };

        this.setups.set(key, setup);
        setup.run = this.runs.start(key, shell, command, folder);
        this.changed(key);

        return { ok: true };
    }

    /** The setup of a workspace, while it runs or after it ended. */
    view(key: string): WorktreeSetupView | undefined {

        const setup = this.setups.get(key);

        return setup ? { ...setup.view } : undefined;
    }

    /** Waits for a running setup to end, and gives how it ended. Nothing when none ran. */
    async wait(key: string): Promise<WorktreeSetupView | undefined> {

        const setup = this.setups.get(key);

        if (!setup)
            return undefined;

        await setup.ended;

        return { ...setup.view };
    }

    /** Stops the setup of a workspace, when one runs - its worktree is being removed. */
    stop(key: string): void {

        const setup = this.setups.get(key);

        if (setup?.run && setup.view.state === "running")
            this.runs.stop(key, setup.run);

        this.setups.delete(key);
    }

    private got(key: string, part: { text: string } | { done: RunEnd }): void {

        const setup = this.setups.get(key);

        if (!setup)
            return;

        if ("text" in part) {

            setup.output = (setup.output + part.text).slice(-LAST_CHARS);

            return;
        }

        const lines = setup.output.split(/\r?\n/).filter(line => line.trim()).slice(-LAST_LINES);
        const failed = part.done.code !== 0;

        setup.view = {
            command: setup.view.command,
            state: failed ? "failed" : "done",
            last: [...lines, ...(part.done.problem ? [part.done.problem] : []), ...(failed && part.done.code !== null ? [`Ended with exit code ${part.done.code}.`] : [])].join("\n")
        };

        setup.end();
        this.changed(key);
    }
}
