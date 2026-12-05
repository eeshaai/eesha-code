import type { ContextItem, ContextUsage } from "../../../models/run";


/*
 * Reading Claude's context report into the context usage the page shows.
 */

/**
 * The CLI's `/context` report, as `getContextUsage` returns it. Only the
 * fields the meter reads; the SDK's own type has many more.
 */
export interface ContextReport {

    totalTokens?: number;

    rawMaxTokens?: number;

    maxTokens?: number;

    /** `kind` came with newer CLIs; older ones only have the name and `isDeferred`. */
    categories?: { name?: string; tokens?: number; isDeferred?: boolean; kind?: string }[];

    /* The lists behind each category - what `/context all` prints below the grid. */

    systemPromptSections?: { name?: string; tokens?: number }[];

    systemTools?: { name?: string; tokens?: number }[];

    mcpTools?: { name?: string; serverName?: string; tokens?: number; isLoaded?: boolean }[];

    memoryFiles?: { path?: string; type?: string; tokens?: number }[];

    skills?: { skillFrontmatter?: { name?: string; source?: string; tokens?: number }[] };

    agents?: { agentType?: string; source?: string; tokens?: number }[];

    messageBreakdown?: {
        toolCallTokens?: number;
        toolResultTokens?: number;
        attachmentTokens?: number;
        assistantMessageTokens?: number;
        userMessageTokens?: number;
        redirectedContextTokens?: number;
        unattributedTokens?: number;
    };
}

/**
 * The report as a {@link ContextUsage}, or undefined when it has no
 * window size to measure against.
 *
 * Deferred tool schemas sit outside the window and are left out of the
 * parts; free space and the compaction buffer are too, because they
 * are what is *not* used and the surface draws that from `size`.
 * Each part gets the list the report keeps for it, so the meter can
 * open "Memory files" into the files, "MCP tools" into the tools, and
 * so on.
 */
export function contextUsageOf(report: ContextReport | undefined): ContextUsage | undefined {

    const size = report?.rawMaxTokens ?? report?.maxTokens;

    if (!report || typeof size !== "number" || size <= 0 || typeof report.totalTokens !== "number")
        return undefined;

    const parts = (report.categories ?? [])
        .filter(inWindow)
        .filter(category => typeof category.tokens === "number" && category.tokens > 0)
        .map(category => {

            const name = category.name ?? "Other";

            const items = itemsOf(report, name);

            return { name, tokens: category.tokens as number, ...(items.length ? { items } : {}) };
        });

    return { used: report.totalTokens, size, ...(parts.length ? { parts } : {}) };
}

/**
 * Whether a category fills the window. Uses the report's own `kind`
 * when it has one; an older CLI without it is judged by name.
 */
export function inWindow(category: NonNullable<ContextReport["categories"]>[number]): boolean {

    if (category.kind)
        return category.kind === "used";

    return !category.isDeferred && !/^(free space|autocompact buffer|manual compact buffer)$/i.test(category.name ?? "");
}

/** The things inside one category, biggest first, with empty ones left out. */
export function itemsOf(report: ContextReport, category: string): ContextItem[] {

    const rows = (list: { name?: string; tokens?: number; note?: string }[] | undefined): ContextItem[] =>
        (list ?? [])
            .filter(row => row.name && typeof row.tokens === "number" && row.tokens > 0)
            .map(row => ({ name: row.name as string, tokens: row.tokens as number, ...(row.note ? { note: row.note } : {}) }))
            .sort((left, right) => right.tokens - left.tokens);

    switch (category.toLowerCase()) {

        case "system prompt":
            return rows(report.systemPromptSections);

        case "system tools":
            return rows(report.systemTools);

        case "mcp tools":
            // Only tools in the window; the rest are counted under the deferred row.
            return rows(report.mcpTools?.filter(tool => tool.isLoaded !== false));

        case "memory files":
            return rows(report.memoryFiles?.map(file => ({ name: file.path, tokens: file.tokens, note: file.type })));

        case "skills":
            return rows(report.skills?.skillFrontmatter);

        case "custom agents":
            return rows(report.agents?.map(agent => ({ name: agent.agentType, tokens: agent.tokens })));

        case "messages": {

            const split = report.messageBreakdown;

            return rows(split && [
                { name: "Tool calls", tokens: split.toolCallTokens },
                { name: "Tool results", tokens: split.toolResultTokens },
                { name: "Attachments", tokens: split.attachmentTokens },
                { name: "Assistant messages", tokens: split.assistantMessageTokens },
                { name: "User messages", tokens: split.userMessageTokens },
                { name: "Redirected context", tokens: split.redirectedContextTokens },
                { name: "Other", tokens: split.unattributedTokens }
            ]);
        }

        default:
            return [];
    }
}
