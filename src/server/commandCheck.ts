import * as os from "os";

import type { GateCall, GateDecision, PermissionGate } from "../core/agent/permissions";
import type { PathJail } from "../core/agent/providers/pathJail";
import type { EngineSettings } from "../core/settings/engineSettings";
import { aiFor, configFromSettings } from "../sdd/config/sddConfig";
import { runHidden } from "./hiddenSession";
import type { CommandCheckSetting } from "./settings";

/*
 * "Check with <model>" on a failed command block. One hidden session
 * (hiddenSession.ts) on the runtime and model in `eesha.commandCheck` is
 * told the command, where it ran, the exit code and the end of what it
 * printed. It may read files in the session's folders and nothing else:
 * no command runs, nothing is written. It answers with the cause and a
 * corrected command, and is deleted after. Nothing goes to the chat.
 */

/** The most output the check is given: the end of it, where the error usually is. */
export const CHECK_OUTPUT_LIMIT = 20_000;

/** Said to the agent when the check refuses a call. */
const REFUSED = "This session only finds why a command failed. It may read files in the session's folders. "
    + "No command runs here and nothing is changed. Reply with the cause and a corrected command.";

/** The end of the output, at most {@link CHECK_OUTPUT_LIMIT} characters, and whether the start was cut. */
export function lastPart(output: string, limit: number = CHECK_OUTPUT_LIMIT): { text: string; cut: boolean } {

    return output.length > limit ? { text: output.slice(output.length - limit), cut: true } : { text: output, cut: false };
}

/** What the hidden session may do: read inside the session's folders, and its own to-do list. Everything else is refused. */
export function checkGate(): PermissionGate {

    const deny: GateDecision = { verdict: "deny", reason: REFUSED, note: "refused: the command check only reads" };

    return {

        level: () => "auto",

        decide(call: GateCall, jail: PathJail): GateDecision {

            switch (call.what) {

                // Its own to-do list, a helper agent (whose calls come here too).
                case "housekeeping":
                    return { verdict: "allow" };

                case "read": {

                    const outside = (call.paths ?? []).some(one => typeof one === "string" && one && jail.escape({ paths: [one] }, undefined, false));

                    return outside ? deny : { verdict: "allow" };
                }

                default:
                    return deny;
            }
        },

        // No card, so no folder is ever added: the jail's folders are all of them.
        outside: (call: GateCall, jail: PathJail) => jail.escape({ paths: call.paths ?? [] }, undefined, call.writes !== false)?.resolved,

        // Never asked: `decide` never answers "ask".
        answer: () => ({ allow: false, note: "refused" })
    };
}

/** The failed run the check is about. */
export interface FailedRun {

    code: string;

    /** The block's fence language - `powershell`, `bash`. The corrected command is written in it. */
    language: string;

    /** What it printed. Only the end is sent - see {@link lastPart}. */
    output: string;

    /** The exit code. Not known: it could not start, or was stopped. */
    exit?: number;

    /** The shell's name - `PowerShell 7`. Not set on a machine. */
    shell?: string;

    /** The folder it ran in, on this computer. */
    folder?: string;

    /** The machine it ran on, by its name in settings.json. */
    machine?: string;
}

/** A fence for `text` that no line of it can close: one backtick more than its longest run. */
function fenceFor(text: string): string {

    const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length));

    return "`".repeat(Math.max(3, longest + 1));
}

/** What the hidden session is told. */
export function checkPrompt(run: FailedRun, system: string = `${os.type()} ${os.release()}`): string {

    const { text, cut } = lastPart(run.output);
    const commandFence = fenceFor(run.code);
    const outputFence = fenceFor(text);

    const where = run.machine
        ? `It ran on the machine "${run.machine}", over a remote connection. Its files are not on this computer: you cannot read them.`
        : `It ran on ${system}${run.shell ? `, in ${run.shell}` : ""}${run.folder ? `, in the folder ${run.folder}` : ""}.`;

    return [
        "A command failed. Find out why, and give a corrected command.",
        "",
        where,
        run.exit !== undefined ? `It ended with exit code ${run.exit}.` : "It did not end with an exit code.",
        "",
        "The command:",
        `${commandFence}${run.language}`,
        run.code,
        commandFence,
        "",
        cut ? `What it printed (only the last ${CHECK_OUTPUT_LIMIT} characters):` : "What it printed:",
        `${outputFence}text`,
        text || "(nothing)",
        outputFence,
        "",
        "You may read files in the session's folders when that helps. Do not run any command and do not change any file: nothing but reading is allowed.",
        "",
        "Reply in Markdown, short and in plain English:",
        "1. The cause, in one to three sentences.",
        `2. The corrected command, in one \`\`\`${run.language} code block. If the command was right and something else must be done first (install a tool, sign in, start a service), say that instead, with the command for it when there is one.`,
        "If you cannot tell the cause, say so and say what to check. Nothing before or after the answer."
    ].join("\n");
}

/** The runtime and model the check runs on, as `ai@1` takes them - the same ladder a chat's turn goes down, with the setting as the pick. */
export function checkAi(settings: EngineSettings, check: CommandCheckSetting): { uses: string; args: Record<string, unknown> } {

    return aiFor(configFromSettings({
        sdd: settings.sdd,
        aiDefaults: settings.ai.defaults,
        acpAgents: settings.ai.acpAgents,
        providers: settings.ai.providers,
        aiScopedDefaults: settings.ai.scopedDefaults,
        variables: settings.variables,
        fakeRuntime: settings.features?.fakeRuntime
    }, { provider: check.runtime, model: check.model }));
}

/** The button's model name: the runtime's own name for it, else its id. */
export function checkLabel(check: CommandCheckSetting, models: readonly { id: string; name?: string }[] | undefined): string {

    return models?.find(model => model.id === check.model)?.name ?? check.model;
}

export interface CheckJob {

    ai: { uses: string; args: Record<string, unknown> };

    run: FailedRun;

    /** The session's folders: the only ones it may read. */
    folders: string[];

    /** dist/pluginWorker.js. */
    workerPath: string;

    onStop(stop: () => void): void;

    stopped(): boolean;
}

/** Runs the check and returns its answer, in Markdown. Throws with a reason the block shows when there is none. */
export async function runCommandCheck(job: CheckJob): Promise<string> {

    if (!job.folders.length)
        throw new Error("This session has no folder.");

    const outcome = await runHidden({
        ai: job.ai,
        folders: job.folders,
        gate: checkGate(),
        prompt: checkPrompt(job.run),
        session: "command-check",
        title: "command check",
        kind: "eesha:check",
        workerPath: job.workerPath,
        onStop: job.onStop,
        stopped: job.stopped
    });

    if (job.stopped())
        throw new Error("Stopped.");

    if (!outcome.success)
        throw new Error(outcome.problem
            ? `No answer: ${outcome.problem.replace(/^The agent could not finish:\s*/, "")}`
            : "No answer: the runtime gave no reason. The server's log may say more.");

    const answer = outcome.text.trim();

    if (!answer)
        throw new Error("The agent gave no answer.");

    return answer;
}
