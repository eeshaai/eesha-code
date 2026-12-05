import { CLAUDE_REFUSED_COMMANDS } from "../claudeCommands";
import { commandNameIn, refusedCommandText } from "../../commandListFile";

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { AgentMessage } from "../../AgentSession";
import { CLAUDE_MODES } from "./aiSettings";
import type { ClaudeAgentSession } from "./agentSession";

/*
 * Stopping what a Claude session does not allow: anything sent while it compacts, commands the mode blocks, and mode changes it did not ask for.
 */

/** Notes what a running Compact needs to know - see {@link compact}. */
export function watchCompaction(session: ClaudeAgentSession, message: SDKMessage): void {

    const compaction = session.compaction;

    if (!compaction)
        return;

    if (message.type === "system" && message.subtype === "compact_boundary")
        compaction.done = true;

    if (message.type === "system" && message.subtype === "status" && message.compact_result === "failed")
        compaction.failed = message.compact_error || "no reason given.";

    if (message.type === "result" && message.subtype === "success")
        compaction.answer = message.result;
}

/**
 * The error for a message sent while a Compact runs. Queued behind
 * `/compact`, it would run as a turn of its own after it, while the
 * Compact's end released its sender as if its own turn had ended.
 */
export function refusedWhileCompacting(session: ClaudeAgentSession): Error | undefined {

    return session.compaction
        ? new Error("Claude is compacting the conversation. Send your message once it has finished.")
        : undefined;
}

/**
 * Keeps the session out of a permission mode that skips our checks
 * (accept edits, auto, bypass, don't ask), whatever put it there - the
 * CLI reports its mode on `init` and on each `status`. It is set back
 * to the default and said in the chat.
 */
export function guardMode(session: ClaudeAgentSession, message: SDKMessage): void {

    if (message.type !== "system" || (message.subtype !== "init" && message.subtype !== "status"))
        return;

    const mode = (message as { permissionMode?: unknown }).permissionMode;

    if (typeof mode !== "string" || !mode)
        return;

    session.agentMode = mode;

    if (CLAUDE_MODES.some(one => one.id === mode))
        return;

    void session.setPermissionMode("default").then(
        () => session.emit({
            name: "setPermissionMode", raw: message, kind: "notice",
            text: `Claude switched itself to '${mode}', which skips asking - switched back to Agent.`
        }),
        error => session.emit({
            name: "setPermissionMode", raw: error, kind: "error",
            message: `Claude switched itself to '${mode}', and it could not be switched back: ${error instanceof Error ? error.message : String(error)}`
        }));
}

/** The error for a message that starts with a slash command Claude is never sent - see `claudeCommands.ts`. */
export function refusedCommand(session: ClaudeAgentSession, message: AgentMessage): Error | undefined {

    const name = commandNameIn(message.prompt);

    return name && CLAUDE_REFUSED_COMMANDS.includes(name) ? new Error(refusedCommandText(name)) : undefined;
}
