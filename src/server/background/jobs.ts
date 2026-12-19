import * as fs from "fs";
import * as path from "path";
import { logger } from "../../core/logging/logger";
import { type RunEnd } from "../commands";
import { text, ToolError } from "../connectors/base/toolInput";
import { isInside } from "../folders";
import { type JobRecord } from "./backgroundStore";
import { LOG_LIMIT, TEXT_LIMIT, stoppedText, type Background, type BackgroundCaller } from "./Background";
import { isFolder, jobEndText, lastLines, newId, oneLine, spanText } from "./texts";
import { jobProblem } from "./tools";
import { tick } from "./wakeups";

/*
 * Jobs: commands that run on after a turn - starting, listing, reading and stopping them, and their output.
 */

export async function startJob(background: Background, input: Record<string, unknown>, caller: BackgroundCaller): Promise<string> {

    const command = text(input, "command", true).trim();

    if (!command)
        throw new ToolError("Give command.");

    if (command.length > TEXT_LIMIT)
        throw new ToolError(`command is too long: at most ${TEXT_LIMIT} characters.`);

    const name = oneLine(text(input, "name") ?? "") || oneLine(command).slice(0, 60);

    const before = jobProblem(background, caller.chatId);

    if (before)
        throw new ToolError(before);

    const folders = caller.folders();

    if (!folders.length)
        throw new ToolError("This chat has no folder to run a command in.");

    const asked = text(input, "folder");
    const folder = path.resolve(folders[0]!, asked ?? ".");

    if (!folders.some(root => isInside(root, folder)))
        throw new ToolError(`Refused: ${folder} is not one of this chat's folders, or inside one.`);

    if (!isFolder(folder))
        throw new ToolError(`${folder} is not a folder.`);

    const shell = background.deps.shell();

    if (!shell)
        throw new ToolError("No shell was found on this machine to run the command in.");

    const verdict = await caller.checkCommand(command, folder);

    if (verdict.verdict === "deny")
        throw new ToolError(`Refused: ${verdict.reason}`);

    if (verdict.verdict === "ask") {

        if (!await caller.ask({
            connector: "Background job",
            tool: "job_start",
            text: `The AI wants to run this command in the background, in ${folder}:\n\n${command}`
        }))
            throw new ToolError("Refused: the person did not allow this command, or no tab shows this chat to ask in.");

        // Other calls can have started jobs while the card waited.
        const after = jobProblem(background, caller.chatId);

        if (after)
            throw new ToolError(after);
    }

    const id = newId("j");
    const log = path.join(background.deps.jobFolder(caller.chatId), `${id}.log`);

    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, "", "utf8");

    const job: JobRecord = { id, chatId: caller.chatId, name, command, folder, log, startedAt: background.now() };

    background.state.jobs.push(job);
    background.save();

    background.running.set(id, { runId: background.runs.start(id, shell, command, folder), bytes: 0 });

    background.deps.note(caller.chatId, `Background job "${name}" started in ${folder}: ${oneLine(command)}`);
    background.deps.changed(caller.chatId);

    return `Job ${id} ("${name}") is running in ${folder}. Its output goes to ${log}. Your turn can end now: this chat is sent a message when the command ends.`;
}

export function listJobs(background: Background, chatId: string): string {

    const now = background.now();
    const mine = background.state.jobs.filter(one => one.chatId === chatId);

    if (!mine.length)
        return "No background job is running in this chat.";

    return mine.map(one => `${one.id} - "${one.name}" - running for ${spanText(now - one.startedAt)} in ${one.folder}\n  command: ${one.command}\n  output: ${one.log}`).join("\n");
}

export function jobOutput(background: Background, chatId: string, id: string, lines: number): string {

    const job = background.state.jobs.find(one => one.id === id && one.chatId === chatId);

    if (!job)
        throw new ToolError(`This chat has no background job ${id} running. A job that ended sent its output to the chat.`);

    const tail = lastLines(job.log, lines);

    return tail ? `Last lines of "${job.name}" so far:\n${tail}` : `"${job.name}" has printed nothing yet.`;
}

export function stopJob(background: Background, chatId: string, id: string, by: "the AI" | "you"): string {

    const job = background.state.jobs.find(one => one.id === id && one.chatId === chatId);
    const running = background.running.get(id);

    if (!job || !running)
        throw new ToolError(`This chat has no background job ${id} running.`);

    running.stoppedBy = by;
    background.runs.stop(id, running.runId);

    return `Job ${id} ("${job.name}") stopped.`;
}

/** Output from a job, or its end. */
export function jobPart(background: Background, jobId: string, part: { text: string } | { done: RunEnd }): void {

    const job = background.state.jobs.find(one => one.id === jobId);
    const running = background.running.get(jobId);

    if ("text" in part) {

        if (!job || !running || running.bytes >= LOG_LIMIT)
            return;

        const room = LOG_LIMIT - running.bytes;
        const bytes = Buffer.byteLength(part.text, "utf8");
        const kept = bytes <= room ? part.text : `${Buffer.from(part.text, "utf8").subarray(0, room).toString("utf8")}\n[Eesha Code stopped keeping the output here: 10 MB]\n`;

        running.bytes += Math.min(bytes, room);

        try {

            fs.appendFileSync(job.log, kept, "utf8");

        } catch (error) {

            logger.warning(`Eesha Code: could not write the output of background job ${jobId}. ${(error as Error).message}`);
        }

        return;
    }

    // Stopping: the record stays, so the next start says it did not finish.
    if (background.closing)
        return;

    background.running.delete(jobId);

    if (!job)
        return;

    background.state.jobs = background.state.jobs.filter(one => one !== job);

    const end = part.done;
    const ran = spanText(end.ms);

    if (running?.stoppedBy) {

        background.save();

        const line = stoppedText(job, running.stoppedBy, ran);

        if (line) {

            background.deps.note(job.chatId, line);
            background.deps.changed(job.chatId);
        }

        return;
    }

    const how = end.problem ? `could not run: ${end.problem}` : `ended - exit code ${end.code ?? "none"}, after ${ran}`;

    // Sent as soon as the chat is free - now, unless a turn runs.
    background.state.wakeups.push({
        id: newId("w"),
        chatId: job.chatId,
        due: background.now(),
        text: jobEndText(job, end, ran),
        reason: `Background job "${job.name}" ${how}`,
        from: "job",
        setAt: background.now(),
        file: job.log,
        startedAt: job.startedAt
    });

    background.save();
    background.deps.changed(job.chatId);
    tick(background);
}
