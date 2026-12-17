import * as fs from "fs";
import * as path from "path";

import { describeEvent, type CompactResult } from "../../core/agent/AgentSession";
import { lineMeta } from "../../core/agent/aiV1/turn";
import { stamp } from "../../core/events/eventFile";
import { lastSession } from "../../core/events/runEvents";
import { logger } from "../../core/logging/logger";
import { COMPACTED_KIND } from "../../shared/chatMessages";
import { OWNER, type ChatController } from "../ChatController";

/*
 * Commands sent to the running session: compact, sign in to an MCP server, and stop a command.
 */

/**
 * The Compact button in the context meter: the open conversation makes
 * room in its context and carries on - with a summary of itself, or, on
 * Kiro, by cutting old tool output. `summarise`: the person was told the
 * cut is not enough and chose the summary. Only the session
 * this program still holds can - after a reload there is nothing open
 * to compact until the next message reopens it. The outcome goes into
 * the thread either way.
 */
export async function compact(controller: ChatController, summarise = false): Promise<void> {

    if (controller.busy)
        return controller.note("A turn is still running. Compact once it has finished.");

    const last = lastSession(controller.events.read(), OWNER);
    const session = last ? controller.host.sessions().get(last.sessionId) : undefined;

    if (!session)
        return controller.note("Nothing to compact: this conversation is not open in this window. Send a message first, then compact.");

    if (!session.compact)
        return controller.note("This runtime cannot compact a conversation.");

    if (controller.compacting)
        return controller.note("Already compacting this conversation.");

    controller.compacting = true;
    controller.post({ type: "compacting", on: true });
    controller.post({ type: "log", text: "Compacting the conversation...\n", stream: "system", meta: { kind: "notice" } });

    // No turn is running, so nothing else hears the session now. What it
    // says while it compacts goes into the chat the same way a turn's
    // events do: its new context reading moves the meter, and its own
    // "compacted" line is kept for the thread. Kiro 3.11.1 sends two: its
    // own with the summary, then ACP's bare "compacted", which must not
    // take its place.
    let said: { text: string; summary?: string } | undefined;
    let reading = false;

    const stop = session.on(event => {

        if (event.kind === "notice" && event.compaction && (!said || event.compaction.summary))
            said = { text: event.text, ...(event.compaction.summary ? { summary: event.compaction.summary } : {}) };

        if (event.kind === "notice" && event.context)
            reading = true;

        const line = describeEvent(event);

        if (line)
            controller.post({ type: "log", text: line.text.endsWith("\n") ? line.text : `${line.text}\n`, stream: line.stream, meta: lineMeta(line) });
    });

    let result: CompactResult;

    try {

        result = await session.compact(summarise);

    } catch (error) {

        result = { ok: false, reason: error instanceof Error ? error.message : String(error) };

    } finally {

        stop();
        controller.compacting = false;
        controller.post({ type: "compacting", on: false });
    }

    const file = result.ok && said?.summary ? saveSummary(controller, said.summary) : undefined;

    // A line across the thread: the runtime's own words when it sent
    // some, else ours. Said in the Logs tab too.
    controller.post({
        type: "log",
        text: result.ok
            ? `${said?.text ?? "Conversation compacted - the conversation so far is now a summary."}${reading ? "" : " The context meter updates with your next message."}\n`
            : `Not compacted. ${result.reason ?? ""}`.trim() + "\n",
        stream: "system",
        meta: { kind: COMPACTED_KIND, ok: result.ok, ...(file ? { detail: file } : {}), ...(result.offerSummary ? { offerSummary: true } : {}), ...(reading ? { newReading: true } : {}) }
    });
}

/**
 * The summary a runtime wrote when it compacted, saved next to the
 * Handover transcripts so the thread's Summary button can open it.
 * Nothing when there is no workspace or it cannot be written: the line
 * still goes in, without the button.
 */
function saveSummary(controller: ChatController, summary: string): string | undefined {

    const workspace = controller.workspace;

    if (!workspace)
        return undefined;

    const file = path.join(controller.host.scratchFolder(workspace), "compactions", `${controller.chatId}-${stamp(Date.now())}.md`);

    try {

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, summary, "utf8");

        return file;

    } catch (error) {

        logger.warning(`Chat: could not save the compaction summary to ${file}. ${(error as Error).message}`);

        return undefined;
    }
}

/**
 * Sign in on an MCP server's row in the Session panel: the open
 * session asks its runtime to start that server's sign-in again, and
 * the sign-in page opens in the browser. Only the session this
 * program still holds can, the same as Compact. The outcome goes into
 * the thread; the server's state follows in the runtime's MCP line.
 */
export async function signInMcp(controller: ChatController, server: string): Promise<void> {

    const name = typeof server === "string" ? server.trim() : "";

    if (!name)
        return controller.note("No MCP server was named to sign in to.");

    const last = lastSession(controller.events.read(), OWNER);
    const session = last ? controller.host.sessions().get(last.sessionId) : undefined;

    if (!session)
        return controller.note("Nothing to sign in to: this conversation is not open in this window. Send a message first, then sign in.");

    if (!session.signInMcp)
        return controller.note("This runtime cannot start an MCP server's sign-in.");

    controller.post({ type: "log", text: `Starting the sign-in for MCP server ${name}...\n`, stream: "system", meta: { kind: "notice" } });

    const result = await session.signInMcp(name);

    controller.post({
        type: "log",
        text: result.ok
            ? `Opened the sign-in page for ${name} in your browser. The MCP line says when the server connects.\n`
            : `Sign-in for ${name} did not start. ${result.reason ?? ""}\n`,
        stream: "system",
        meta: { kind: "notice" }
    });
}

/**
 * Stop on a running call's row: the open session stops only that
 * call, and the agent is told the person stopped it - and why, when a
 * reason was typed. The turn goes on. The outcome goes into the
 * thread; the call's own row ends when the runtime says it has.
 */
export async function stopCommand(controller: ChatController, callId: string, reason?: string): Promise<void> {

    const id = typeof callId === "string" ? callId.trim() : "";

    if (!id)
        return controller.note("No command was named to stop.");

    const last = lastSession(controller.events.read(), OWNER);
    const session = last ? controller.host.sessions().get(last.sessionId) : undefined;

    if (!session)
        return controller.note("Nothing to stop: this conversation is not open in this window.");

    if (!session.stopCommand)
        return controller.note("This runtime cannot stop a single command. Use Stop in the message box to stop the whole turn.");

    const why = typeof reason === "string" && reason.trim() ? reason.trim() : undefined;

    const result = await session.stopCommand(id, why);

    controller.post({
        type: "log",
        text: result.ok
            ? `You stopped the command${why ? `: ${why}` : ""}. The AI was told and carries on.
`
            : `The command was not stopped. ${result.reason ?? ""}
`,
        stream: "system",
        meta: { kind: "notice" }
    });
}
