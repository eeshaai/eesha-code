import { lastSession } from "../../core/events/runEvents";
import { OWNER, type ChatController } from "../ChatController";

/*
 * Commands sent to the running session: compact, sign in to an MCP server, and stop a command.
 */

/**
 * The Compact button in the context meter: the open conversation
 * summarises itself and carries on from the summary. Only the session
 * this program still holds can - after a reload there is nothing open
 * to compact until the next message reopens it. The outcome goes into
 * the thread either way.
 */
export async function compact(controller: ChatController): Promise<void> {

    if (controller.busy)
        return controller.note("A turn is still running. Compact once it has finished.");

    const last = lastSession(controller.events.read(), OWNER);
    const session = last ? controller.host.sessions().get(last.sessionId) : undefined;

    if (!session)
        return controller.note("Nothing to compact: this conversation is not open in this window. Send a message first, then compact.");

    if (!session.compact)
        return controller.note("This runtime cannot compact a conversation.");

    controller.post({ type: "log", text: "Compacting the conversation...\n", stream: "system", meta: { kind: "notice" } });

    const result = await session.compact();

    controller.post({
        type: "log",
        text: result.ok
            ? "Compacted - the conversation so far is now a summary. The context meter updates with your next message.\n"
            : `Not compacted. ${result.reason ?? ""}\n`,
        stream: "system",
        meta: { kind: "notice" }
    });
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
