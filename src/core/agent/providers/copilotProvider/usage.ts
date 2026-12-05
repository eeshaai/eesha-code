import type { AccountRow, AccountUsage, ContextItem, ContextPart, ContextUsage } from "../../../models/run";

/*
 * Copilot's account quota and context usage, as the page shows them.
 */

/**
 * `account.getQuota` as account usage: one row per allowance the account
 * has (chat requests, code completions, premium requests), each as used
 * of allowed and what is left, and when they reset. An allowance the
 * account does not have (`hasQuota: false`) is left out. Past one, the
 * meter gets its warning mark.
 *
 * @param hidePremiumRequests the `hideCopilotPremiumRequests` flag -
 *        premium requests are left out here too.
 *
 * Exported for tests.
 */
export function copilotAccount(
    result: unknown,
    at: number,
    hidePremiumRequests = false
): { account: AccountUsage; summary: string } | undefined {

    const snapshots = (result as { quotaSnapshots?: unknown } | undefined)?.quotaSnapshots;

    if (!snapshots || typeof snapshots !== "object")
        return undefined;

    const rows: AccountRow[] = [];

    let overLimit = false;
    let resets: string | undefined;

    for (const [kind, raw] of Object.entries(snapshots as Record<string, unknown>)) {

        const quota = (raw ?? {}) as Record<string, unknown>;

        if (hidePremiumRequests && kind === "premium_interactions")
            continue;

        const name = QUOTA_NAMES[kind] ?? kind;

        if (quota.isUnlimitedEntitlement === true) {

            rows.push({ key: name, value: "Unlimited" });
            continue;
        }

        if (quota.hasQuota === false || typeof quota.entitlementRequests !== "number" || typeof quota.usedRequests !== "number")
            continue;

        const left = typeof quota.remainingPercentage === "number" ? `, ${Math.round(quota.remainingPercentage)}% left` : "";
        const over = typeof quota.overage === "number" && quota.overage > 0 ? `, ${quota.overage} over` : "";

        rows.push({ key: name, value: `${quota.usedRequests} of ${quota.entitlementRequests} used${left}${over}` });

        if (typeof quota.remainingPercentage === "number" && quota.remainingPercentage <= 0)
            overLimit = true;

        if (typeof quota.resetDate === "string" && quota.resetDate)
            resets ??= quota.resetDate.slice(0, 10);
    }

    if (!rows.length)
        return undefined;

    const summary = `Copilot account: ${rows.map(row => `${row.key.toLowerCase()} ${row.value}`).join("; ")}`;

    if (resets)
        rows.push({ key: "Resets", value: resets });

    return { account: { at, rows, ...(overLimit ? { overLimit } : {}) }, summary };
}

export const QUOTA_NAMES: Record<string, string> = {
    chat: "Chat requests",
    completions: "Code completions",
    premium_interactions: "Premium requests"
};

/**
 * The context window from a `session.usage_info` event, or nothing
 * when the CLI gave no window size to measure against.
 */
export function copilotContext(data: Record<string, unknown>): ContextUsage | undefined {

    if (typeof data.currentTokens !== "number" || typeof data.tokenLimit !== "number" || data.tokenLimit <= 0)
        return undefined;

    const parts = [
        ["System prompt", data.systemTokens],
        ["Tool definitions", data.toolDefinitionsTokens],
        ["Conversation", data.conversationTokens]
    ]
        .filter((part): part is [string, number] => typeof part[1] === "number" && part[1] > 0)
        .map(([name, count]) => ({ name, tokens: count }));

    return { used: data.currentTokens, size: data.tokenLimit, ...(parts.length ? { parts } : {}) };
}

/** Only the fields {@link copilotAttributionContext} reads. The SDK's types have more. */
export interface CopilotAttribution {

    totalTokens?: number;

    promptTokenLimit?: number;

    categories?: Partial<Record<"systemPrompt" | "customInstructions" | "systemTools" | "mcpTools" | "messages", number>>;

    entries?: { kind?: string; label?: string; tokens?: number }[];
}

/**
 * The CLI's context breakdown as a {@link ContextUsage}, or nothing when
 * it has no window size.
 *
 * Parts are the CLI's own `/context` rows. Items, as SDK 1.0.14
 * reports them:
 *
 *   - Tools: every `toolDefinition` entry. The entry does not say which
 *     tools are MCP; the tool list does (`mcpServerName`), so it splits
 *     them into System tools and MCP tools.
 *   - Messages: the heaviest messages, with the CLI's short label
 *     (`skill: tmux`, `asst: -> view`).
 *
 * The other entry kinds the SDK names (`skill`, `subagent`,
 * `mcpServer`, `tool`, `plugin`) have not been seen in the CLI's
 * output, so they are not placed in any part - a guess could count the same tokens twice.
 */
export function copilotAttributionContext(
    attribution: CopilotAttribution | null | undefined,
    tools: { name?: string; mcpServerName?: string; mcpToolName?: string }[] | null | undefined,
    heaviest: { label?: string; tokens?: number }[] | null | undefined
): ContextUsage | undefined {

    const size = attribution?.promptTokenLimit;

    if (!attribution || typeof size !== "number" || size <= 0 || typeof attribution.totalTokens !== "number")
        return undefined;

    const servers = new Map((tools ?? []).filter(tool => tool.name && tool.mcpServerName).map(tool => [tool.name as string, tool]));

    const systemTools: ContextItem[] = [];
    const mcpTools: ContextItem[] = [];

    for (const entry of attribution.entries ?? []) {

        if (entry.kind !== "toolDefinition" || !entry.label || typeof entry.tokens !== "number" || entry.tokens <= 0)
            continue;

        const mcp = servers.get(entry.label);

        if (mcp)
            mcpTools.push({ name: mcp.mcpToolName ? `${mcp.mcpServerName}: ${mcp.mcpToolName}` : entry.label, tokens: entry.tokens });
        else
            systemTools.push({ name: entry.label, tokens: entry.tokens });
    }

    const messages = (heaviest ?? [])
        .filter(message => message.label && typeof message.tokens === "number" && message.tokens > 0)
        .map(message => ({ name: message.label as string, tokens: message.tokens as number }));

    const biggestFirst = (items: ContextItem[]) => items.sort((left, right) => right.tokens - left.tokens);

    const categories = attribution.categories ?? {};

    // When the tool list could not be read, nothing is known to be MCP,
    // so every tool would land under System tools - wrong. Then neither
    // tools part gets items.
    const split = tools !== undefined && tools !== null;

    const parts = ([
        ["System prompt", categories.systemPrompt, []],
        ["Custom instructions", categories.customInstructions, []],
        ["System tools", categories.systemTools, split ? systemTools : []],
        ["MCP tools", categories.mcpTools, split ? mcpTools : []],
        ["Messages", categories.messages, messages]
    ] as [string, number | undefined, ContextItem[]][])
        .filter(([, count]) => typeof count === "number" && count > 0)
        .map(([name, count, items]): ContextPart => ({ name, tokens: count as number, ...(items.length ? { items: biggestFirst(items) } : {}) }));

    return { used: attribution.totalTokens, size, ...(parts.length ? { parts } : {}) };
}
