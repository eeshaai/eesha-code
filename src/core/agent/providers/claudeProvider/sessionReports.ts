import { CLAUDE_REFUSED_COMMANDS } from "../claudeCommands";
import { commandsFrom, keepCommandList, offeredCommands } from "../../commandListFile";
import { ClaudeAccountSource, claudeAccountNotice, readClaudeAccount } from "../claudeAccount";

import { tokens } from "../describe";
import type { Sdk } from "./claudeSdk";
import { contextUsageOf, type ContextReport } from "./contextUsage";
import { CLAUDE_RUNTIME, CONTEXT_TIMEOUT_MS, TITLE_TIMEOUT_MS, percent, withTimeout, type ClaudeAgentSession } from "./agentSession";

/*
 * What a Claude session reports about itself: its commands, its context, its account and its title.
 */

/**
 * Keeps Claude's slash commands for the compose box - see
 * `commandListFile.ts`. From `supportedCommands()`, which has each
 * one's description; the bare names `init` carries when the CLI cannot
 * say. Not awaited, like the context report: nothing waits on it.
 *
 * Left out: the ones never sent (`claudeCommands.ts`), and the ones
 * only Claude Code's own terminal screen can run
 * (`terminal_slash_commands`).
 */
export async function reportCommands(session: ClaudeAgentSession, init: Sdk<"system">): Promise<void> {

    session.commandsReported = true;

    const sent = init as { slash_commands?: unknown; terminal_slash_commands?: unknown };

    let commands = commandsFrom(sent.slash_commands);

    const stream = session.stream as { supportedCommands?(): Promise<unknown> } | undefined;

    try {

        if (stream?.supportedCommands) {

            const described = commandsFrom(await withTimeout(stream.supportedCommands(), CONTEXT_TIMEOUT_MS));

            if (described.length)
                commands = described;
        }

    } catch {

        // The names `init` gave stand.
    }

    const terminal = Array.isArray(sent.terminal_slash_commands)
        ? sent.terminal_slash_commands.filter((name): name is string => typeof name === "string")
        : [];

    await keepCommandList(CLAUDE_RUNTIME, offeredCommands(commands, [...CLAUDE_REFUSED_COMMANDS, ...terminal]));
}

/**
 * The context window as the CLI counts it right now, as a `notice`
 * carrying {@link ContextUsage}.
 *
 * `getContextUsage` is a control request to the CLI, not a model
 * call, so it costs no tokens. An older CLI without it, or one that
 * has already exited, answers with a rejection - swallowed, because
 * a missing meter is not a failed turn.
 */
export async function reportContext(session: ClaudeAgentSession): Promise<void> {

    const stream = session.stream as { getContextUsage?(): Promise<ContextReport> } | undefined;

    if (!stream?.getContextUsage) {

        session.log("This CLI does not report context usage, so the session has no context meter.");

        return;
    }

    try {

        const report = await withTimeout(stream.getContextUsage(), CONTEXT_TIMEOUT_MS);

        const context = contextUsageOf(report);

        if (!context) {

            session.log("The CLI's context report named no window size, so there is no context meter.");

            return;
        }

        session.contextReported = true;

        session.emit({
            name: "context_usage",
            raw: report,
            kind: "notice",
            progress: true,
            text: `Context ${percent(context.used, context.size)}% of ${tokens(context.size)} tokens used`,
            // Says the Compact button can be offered - see {@link compact}.
            context: { ...context, compactable: true }
        });

    } catch (error) {

        // Never fatal: a missing meter is not a failed turn. Said
        // out loud rather than swallowed, because a meter that is
        // silently absent is a meter nobody can debug.
        session.log(`The context report could not be read, so there is no context meter. ${(error as Error).message}`);
    }
}

/**
 * On the first message: the account kept from an earlier session, if
 * there is one, so the Account section is not empty while the CLI
 * starts. Dated, and replaced by the fresh one when it lands.
 */
export function showKeptAccount(session: ClaudeAgentSession): void {

    if (session.keptAccountAsked || !session.accounts)
        return;

    session.keptAccountAsked = true;

    void session.accounts.last(CLAUDE_RUNTIME).then(kept => {

        if (kept && !session.accountReported && session.state !== "ended")
            session.emit({
                name: "account.kept",
                raw: kept,
                kind: "notice",
                progress: true,
                text: `Account usage as of ${new Date(kept.at).toISOString()} - fetching a fresh one`,
                account: kept
            });
    }, () => undefined);
}

/**
 * The account and the plan limits - what `/status` and `/usage`
 * show - as a notice carrying {@link AccountUsage}. Control requests
 * to the CLI, not model calls: no tokens. Capped like the context
 * report, and quiet when the CLI cannot answer (an API key sign-in
 * has no plan limits, an older CLI has no such request): a missing
 * account is not a failed turn. See `claudeAccount.ts`.
 */
export async function reportAccount(session: ClaudeAgentSession): Promise<void> {

    if (!session.stream)
        return;

    const found = await readClaudeAccount(session.stream as ClaudeAccountSource, Date.now, CONTEXT_TIMEOUT_MS);

    if (!found || session.state === "ended")
        return;

    session.accountReported = true;

    session.emit(claudeAccountNotice(CLAUDE_RUNTIME, found));

    void session.accounts?.remember(CLAUDE_RUNTIME, found.account);
}

/**
 * The title Claude gave the conversation, as a `notice` carrying
 * `title` - the same line an ACP runtime's own title becomes, so
 * the chat list and the header show it.
 *
 * Claude writes it itself, in the session's file, once it has seen
 * enough of the conversation - often after the first or second
 * turn. Read after each turn; nothing is sent until there is one.
 * A failed read is said in the log and is never a failed turn.
 */
export async function reportTitle(session: ClaudeAgentSession): Promise<void> {

    if (!session.readTitle)
        return;

    try {

        const title = (await withTimeout(session.readTitle(), TITLE_TIMEOUT_MS))?.trim();

        if (!title || title === session.titleSent)
            return;

        session.titleSent = title;

        session.emit({ name: "session_title", raw: { title }, kind: "notice", progress: true, text: `Title: ${title}`, title });

    } catch (error) {

        session.log(`Claude's own title for this conversation could not be read. ${(error as Error).message}`);
    }
}
