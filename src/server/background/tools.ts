import { schema, text, ToolError, whole } from "../connectors/tools";
import { CHAIN_LIMIT, END_LINES, JOBS_PER_CHAT, WAKEUPS_PER_CHAT, type Background, type BackgroundCaller, type BackgroundTool } from "./Background";
import { cancelWakeup, listWakeups, setWakeup } from "./wakeups";
import { jobOutput, listJobs, startJob, stopJob } from "./jobs";

/*
 * The AI's background tools: the list it is given, one call, and the limits on how much it may start.
 */

/** The tools, with the flag on. None with it off. */
export function tools(background: Background): BackgroundTool[] {

    if (!background.deps.on())
        return [];

    const shell = background.deps.shell();

    return [
        {
            name: "wakeup_set",
            description: "Wake this chat later. At the time you set, Eesha Code sends `message` into this chat as a new message to you, "
                + "and you carry on from there - your turn can end now. Use it to check on something after a while (a pull request's checks, a deploy, a slow job) "
                + "or to try something again later. Give `minutes` from now, or `at`: a time of day (\"14:30\" - the next one) or a date and time (\"2026-11-28T14:30\"), "
                + "on this computer's clock. From 1 minute to 7 days ahead. Write `message` so it is enough on its own: what to check, how, and what to do next. "
                + "`reason` is one short line the person sees. If a turn is running at that time, the message waits until it ends. "
                + "To wait for a command to finish, use job_start instead: nothing is spent while it waits.",
            inputSchema: schema({
                message: { type: "string", description: "What this chat is sent at that time, as a message to you." },
                reason: { type: "string", description: "One short line for the person: why this chat wakes." },
                minutes: { type: "integer", minimum: 1, description: "Minutes from now. Give this or at." },
                at: { type: "string", description: "\"14:30\", or \"2026-11-28T14:30\", on this computer's clock. Give this or minutes." }
            }, ["message", "reason"])
        },
        {
            name: "wakeup_list",
            description: "This chat's wakeups that have not been sent yet: id, when, reason and message.",
            inputSchema: schema({})
        },
        {
            name: "wakeup_cancel",
            description: "Cancels one of this chat's wakeups, by the id wakeup_set or wakeup_list gave.",
            inputSchema: schema({ id: { type: "string" } }, ["id"])
        },
        {
            name: "job_start",
            description: "Run a shell command in the background in one of this chat's folders, and end your turn. When the command ends, Eesha Code sends this chat "
                + `a message with its exit code and its last ${END_LINES} lines, and you carry on from there. Nothing is spent while it runs. `
                + "Use it only for a command that may run longer than your own shell tool's time limit, or that waits on something outside for an unknown time "
                + "(`gh pr checks 123 --watch` ends when the checks finish), or when the person asks for it. Otherwise run the command with your own shell tool and wait: "
                + "waiting costs nothing, and each job's end is one more message to you. "
                + `It runs in ${shell ? shell.label : "the shell of this machine"}, with no input: a command that waits for an answer gets end-of-input. `
                + "The command is checked like any command you run. "
                + `At most ${JOBS_PER_CHAT} jobs run in a chat at once. They stop when Eesha Code stops.`,
            inputSchema: schema({
                command: { type: "string", description: "The command, as you would type it in that shell." },
                name: { type: "string", description: "A short name the person sees, like \"tests\" or \"PR 123 checks\"." },
                folder: { type: "string", description: "Where it runs: one of this chat's folders, or a folder inside one. Left out: the chat's working folder." }
            }, ["command"])
        },
        {
            name: "job_list",
            description: "This chat's background jobs that are still running: id, name, command, folder, when it started, and its output file.",
            inputSchema: schema({})
        },
        {
            name: "job_output",
            description: "The last lines a background job of this chat printed so far.",
            inputSchema: schema({
                id: { type: "string" },
                lines: { type: "integer", minimum: 1, maximum: 400, description: "How many lines from the end. Default 50." }
            }, ["id"])
        },
        {
            name: "job_stop",
            description: "Stops one of this chat's background jobs and everything it started. A stopped job does not wake the chat.",
            inputSchema: schema({ id: { type: "string" } }, ["id"])
        }
    ];
}

/** One tool call from a chat's session. */
export async function call(background: Background, name: string, args: unknown, caller: BackgroundCaller): Promise<{ text: string; isError?: boolean }> {

    if (!background.deps.on())
        return { text: "Background work is off in Eesha Code (the backgroundTasks feature flag).", isError: true };

    if (caller.unattended)
        return { text: "Refused: this session is a variant of an evaluation, which runs with nobody to answer it. It cannot set wakeups or start jobs.", isError: true };

    const input = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};

    try {

        return { text: await run(background, name, input, caller) };

    } catch (error) {

        if (error instanceof ToolError)
            return { text: error.message, isError: true };

        return { text: `${name} failed: ${(error as Error).message}`, isError: true };
    }
}

export async function run(background: Background, name: string, input: Record<string, unknown>, caller: BackgroundCaller): Promise<string> {

    switch (name) {

        case "wakeup_set": return setWakeup(background, input, caller);
        case "wakeup_list": return listWakeups(background, caller.chatId);
        case "wakeup_cancel": return cancelWakeup(background, caller.chatId, text(input, "id", true));
        case "job_start": return startJob(background, input, caller);
        case "job_list": return listJobs(background, caller.chatId);
        case "job_output": return jobOutput(background, caller.chatId, text(input, "id", true), Math.min(Math.max(whole(input, "lines") ?? 50, 1), 400));
        case "job_stop": return stopJob(background, caller.chatId, text(input, "id", true), "the AI");
        default: throw new ToolError(`${name} is not one of Eesha Code's background tools.`);
    }
}

/** Why the AI may not start more background work in a chat now, or nothing. */
export function chainProblem(background: Background, chatId: string): string | undefined {

    return (background.state.chains[chatId] ?? 0) >= CHAIN_LIMIT
        ? `Refused: this chat was woken ${CHAIN_LIMIT} times in a row with no message from the person. Tell the person where things stand and wait for them to answer.`
        : undefined;
}

/**
 * Why the AI may not set one more wakeup in a chat now, or nothing.
 * Checked again after a question: other calls can have set some
 * while it waited.
 */
export function wakeupProblem(background: Background, chatId: string): string | undefined {

    return chainProblem(background, chatId)
        ?? (background.state.wakeups.filter(one => one.chatId === chatId && one.from === "ai").length >= WAKEUPS_PER_CHAT
            ? `Refused: this chat has ${WAKEUPS_PER_CHAT} wakeups waiting already, the most it may have. Cancel one first (wakeup_list, wakeup_cancel).`
            : undefined);
}

/** Why the AI may not start one more job in a chat now, or nothing. Checked again after a question, as above. */
export function jobProblem(background: Background, chatId: string): string | undefined {

    return chainProblem(background, chatId)
        ?? (background.state.jobs.filter(one => one.chatId === chatId).length >= JOBS_PER_CHAT
            ? `Refused: ${JOBS_PER_CHAT} jobs are running in this chat already, the most it may have. Wait for one to end or stop one (job_list, job_stop).`
            : undefined);
}
