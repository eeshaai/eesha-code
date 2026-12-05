import { type GateCall } from "../../core/agent/permissions";
import { createJail } from "../../core/agent/providers/pathJail";
import type { CommandVerdict } from "../background/Background";
import type { BackgroundAction, BackgroundItem } from "../../shared/chatMessages";
import type { ServerChatHost } from "../ServerChatHost";
import { sessionDirectories } from "./sessionSetup";
import { openFile } from "./files";

/*
 * A chat's background work: checking a job's command, the strip above the message box, and what a turn or a message changes.
 */

/**
 * Our permission check on a command a background job would run in
 * `folder` - the one the session's own shell gets on `provider`: its
 * level, the saved answers, and the session's folders.
 */
export async function checkCommand(chatHost: ServerChatHost, provider: string, command: string, folder: string): Promise<CommandVerdict> {

    const gate = chatHost.gate(provider, chatHost.workspace() ?? folder);

    if (!gate)
        return { verdict: "deny", reason: "This session is not open in Eesha Code." };

    // The person's hooks see the command itself: the runtime's own
    // check saw only our job_start tool, which always runs.
    const call: GateCall = { tool: "job_start", what: "command", command };
    const decision = (await gate.beforeTool?.(call)) ?? gate.decide(call, createJail(folder, sessionDirectories(chatHost)));

    return decision.verdict === "ask" ? { verdict: "ask" }
        : decision.verdict === "deny" ? { verdict: "deny", reason: decision.reason }
            : { verdict: "allow" };
}

/** The background strip's lines - see `ChatHost.backgroundItems`. */
export function backgroundItems(chatHost: ServerChatHost): BackgroundItem[] {

    return chatHost.chat && chatHost.server.background ? chatHost.server.background.items(chatHost.chat.chatId) : [];
}

/** One of the background strip's buttons. Output opens the job's output file. */
export function backgroundAct(chatHost: ServerChatHost, action: BackgroundAction, id: string): void {

    if (!chatHost.chat || !chatHost.server.background)
        return;

    const done = chatHost.server.background.act(chatHost.chat.chatId, action, id);

    if (done.open)
        openFile(chatHost, done.open);

    if (done.problem)
        chatHost.note(done.problem);
}

/**
 * A turn is over - see `ChatHost.turnOver`. On the next round of the
 * event loop, so whatever starts the chat's next turn at once (SDD's
 * next wave) goes first.
 */
export function turnOver(chatHost: ServerChatHost): void {

    const background = chatHost.server.background;

    if (background)
        setImmediate(() => background.refresh());
}

/** A message the person sent went to the agent - see `ChatHost.personSent`. */
export function personSent(chatHost: ServerChatHost): void {

    if (chatHost.chat)
        chatHost.server.background?.personSent(chatHost.chat.chatId);
}

/** The line under a message the person sends - see `ChatHost.backgroundOut`. */
export function backgroundOut(chatHost: ServerChatHost): string | undefined {

    return chatHost.chat ? chatHost.server.background?.outLine(chatHost.chat.chatId) : undefined;
}

/** The chat went back - see `ChatHost.wentBack`. */
export function wentBack(chatHost: ServerChatHost, since: number, lastKept?: number): void {

    if (chatHost.chat)
        chatHost.server.background?.wentBack(chatHost.chat.chatId, since, lastKept);
}
