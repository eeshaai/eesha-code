import React from "react";
import { ContextItem, ContextPart, ContextUsage } from "../../core/models/run";
import { Button, UsageCard, UsageSection, ContextWindowMeter } from "../ui";
import type { ContextWindowSegment } from "../ui";
import { contextFile, isFullPath, plainPath } from "../../shared/contextFiles";
import { COMPACTED_KIND } from "../../shared/chatMessages";

/*
 * The context window meter and panel: what fills the context and when it can be compacted.
 */

/**
 * The context window: the UI library's meter - one bar of the whole
 * window, a slice per category the runtime named, and what is free - and
 * under it the categories that open into the files and tools inside them.
 *
 * In the usage card when there is no compose box, and otherwise in the
 * popup behind the compose box's own meter button.
 */
export function ContextSection({ context, onOpenFile }: { context: ContextUsage; onOpenFile?(path: string): void }) {

    return (
        <UsageSection heading="Context window">

            {/* The UI library's meter, the categories in its legend, each
                opening into the files or tools inside it. A runtime that
                gives only a share (Kiro v3) has it drawn by share - see
                `contextSegments`. */}
            <ContextWindowMeter {...contextSegments(context, onOpenFile)} />
        </UsageSection>
    );
}

/**
 * The popup behind either context meter button - in the compose box, or
 * on the status line. With `compact`, and a reading whose session can,
 * a Compact button under the meter. With `onOpenFile`, the files in the
 * window are links - see `ChatViewProps.onOpenContextFile`.
 */
export function contextPanel(context: ContextUsage, compact?: ContextCompact, onOpenFile?: (path: string) => void): React.ReactNode {

    const full = compactReady(context);

    return (
        <UsageCard className="chat-context-panel">
            <ContextSection context={context} onOpenFile={onOpenFile} />

            {compact?.stale && !compact.compacting && (
                <p className="eesha-foot-note">Compacted. This reading is from before the compact - the runtime sends a new one with your next message.</p>
            )}

            {compact && context.compactable && (
                <div className="chat-context-panel__compact">
                    <Button
                        type="button"
                        size="sm"
                        disabled={compact.busy || compact.compacting || !full}
                        title={compact.compacting
                            ? "The runtime is compacting the conversation"
                            : compact.busy
                                ? "Wait for the turn to finish"
                                : !full
                                    ? `Available once the context is over ${COMPACT_FROM_PERCENT}% full. On a short conversation the summary can be bigger than the conversation itself.`
                                    : context.compactCutsFirst
                                        ? "Cuts the output of old tool calls. That makes no model call, and every message stays. If it frees too little, you are asked before a summary is written. Kiro older than 3.11.1 writes the summary right away, which costs credits."
                                        : "Summarise the conversation so far and carry on from the summary. Uses a model call, so it costs credits."}
                        onClick={() => compact.onCompact()}>
                        {compact.compacting ? "Compacting..." : "Compact"}
                    </Button>
                </div>
            )}
        </UsageCard>
    );
}

/**
 * How full the context must be before Compact is enabled. On
 * Kiro v3: compacting a two-message chat takes it from 7% to 16% - the
 * summary is bigger than what it replaced - and still costs credits.
 */
export const COMPACT_FROM_PERCENT = 50;

/** Whether the window is full enough for Compact to be worth it - see {@link COMPACT_FROM_PERCENT}. */
export function compactReady(context: ContextUsage): boolean {

    return context.size > 0 && (context.used / context.size) * 100 > COMPACT_FROM_PERCENT;
}

/** The Compact button's wiring - see `ChatViewProps.onCompact`. */
export interface ContextCompact {

    onCompact(): void;

    /** A turn is running - the runtime would refuse. */
    busy: boolean;

    /** The Compact button's own work is running. */
    compacting?: boolean;

    /** The reading is from before the last compact - see {@link contextStale}. */
    stale?: boolean;
}

/**
 * Whether the newest context reading is from before the last compact
 * that worked: a runtime that sends no reading when it compacts leaves
 * the old one, and it must not pass for the current one. Kiro sends the
 * new reading before its compact ends, so the compact's own line comes
 * after it and says so (`newReading`).
 */
export function contextStale(entries: readonly { category: string; ok?: boolean; newReading?: boolean; context?: ContextUsage }[]): boolean {

    for (let index = entries.length - 1; index >= 0; index--) {

        const entry = entries[index];

        if (entry.context)
            return false;

        if (entry.category === COMPACTED_KIND && entry.ok !== false)
            return !entry.newReading;
    }

    return false;
}

/**
 * The slices of the window, for the UI library's meters.
 *
 * A runtime that gives only a share (Kiro v3) has token counts per part
 * that do not add up to its share, and no window size. So the meter is
 * given the share as it is, and splits it between the parts by their
 * tokens: the total is the runtime's, only the split comes from the
 * counts. With no parts yet, the share is one "Used" slice.
 *
 * With `onOpenFile`, a row that is a file is a link that calls it with
 * the file's path.
 */
export function contextSegments(context: ContextUsage, onOpenFile?: (path: string) => void): { segments: ContextWindowSegment[]; usedTokens: number; maxTokens: number; usedPercent?: number } {

    const parts = partSegments(context.parts ?? [], onOpenFile);

    if (context.percentOnly) {

        const used = parts.length ? parts : [{ key: "used", label: "Used", tokens: 0, color: CONTEXT_COLORS[0] }];

        return {
            maxTokens: 100,
            usedPercent: Math.min(100, Math.max(0, context.used)),
            usedTokens: tokensOf(used),
            // The free space is what the share leaves.
            segments: [...used, { key: "__free", label: "Free", tokens: 0, color: "#3a3a42", reserved: true }]
        };
    }

    const free = Math.max(0, context.size - context.used);

    const used = parts.length ? parts : [{ key: "used", label: "Used", tokens: context.used, color: CONTEXT_COLORS[0] }];

    return {
        maxTokens: context.size,
        usedTokens: tokensOf(used),
        segments: [
            ...used,
            { key: "free", label: "Free", tokens: free, color: "var(--color-fg-muted)", reserved: true }
        ]
    };
}

/** The tokens in the slices that are not reserved. */
export function tokensOf(segments: readonly ContextWindowSegment[]): number {

    return segments.filter(one => !one.reserved).reduce((sum, one) => sum + one.tokens, 0);
}

/**
 * The window's categories as meter slices, each opening into what is in
 * it. The files a runtime found but did not load go in a slice of their
 * own right after their category, with no tokens, so they are not read
 * as part of what fills the window.
 */
export function partSegments(parts: readonly ContextPart[], onOpenFile?: (path: string) => void): ContextWindowSegment[] {

    const segments: ContextWindowSegment[] = [];

    parts.forEach((part, index) => {

        const items = shortPaths(part.items ?? []);

        const loaded = items.filter(item => !notLoaded(item));
        const found = items.filter(notLoaded);

        segments.push({
            key: part.name,
            label: part.name,
            tokens: part.tokens,
            color: CONTEXT_COLORS[index % CONTEXT_COLORS.length],
            ...(loaded.length ? { items: loaded.map(item => itemOf(item, onOpenFile)) } : {})
        });

        if (found.length)
            segments.push({
                key: `${part.name}\u0000not-loaded`,
                label: "Found, not loaded",
                tokens: 0,
                color: "var(--color-fg-muted)",
                items: found.map(item => itemOf(item, onOpenFile))
            });
    });

    return segments;
}

/** A row of the window as the page shows it. `path`: the row is a file, and this opens it - see `contextFile`. */
export type ShownItem = ContextItem & { path?: string };

/** One row inside a category. A file shows where it is on hover, and with `onOpenFile` a click opens it. */
export function itemOf(item: ShownItem, onOpenFile?: (path: string) => void) {

    const path = item.path;

    return {
        key: item.name,
        label: item.name,
        tokens: item.tokens,
        ...(path !== undefined ? { title: path } : {}),
        ...(path !== undefined && onOpenFile ? { onClick: () => onOpenFile(path) } : {})
    };
}

/**
 * A file the runtime found but did not put in the window: marked
 * `not loaded`, or given 0 tokens (Kiro). A 0-token name with no folder
 * in it is not taken for a file - a tool, say.
 */
export function notLoaded(item: ContextItem): boolean {

    return item.note === "not loaded" || (item.tokens === 0 && /[\\/]/.test(item.name));
}

/**
 * File paths as a person reads them. Kiro sends them as it found them:
 * encoded (`/c%3A/work/repo/...`) or not (`/c:/work/repo/...`), and
 * always from the drive down, so the file's own name is the part cut
 * off. So each is decoded, and the folders every full path in the list
 * shares are dropped - but never a folder starting with a dot, so a
 * steering file still reads `.kiro/steering/...`. A name listed twice
 * once both spellings read the same is kept once, with the larger count.
 *
 * A row that is a file keeps the path it is opened by in `path` - the
 * short name alone could not find the file again.
 *
 * Exported for tests.
 */
export function shortPaths(items: readonly ContextItem[]): ShownItem[] {

    const plain = items.map((item): ShownItem => {

        const path = contextFile(item);

        return { ...item, name: plainPath(item.name), ...(path !== undefined ? { path } : {}) };
    });

    const full = plain.map(item => item.name).filter(isFullPath);

    // The folders all full paths share, whole folders only.
    let shared = full.length ? full[0].slice(0, full[0].lastIndexOf("/") + 1) : "";

    for (const path of full)
        while (shared && !path.toLowerCase().startsWith(shared.toLowerCase()))
            shared = shared.slice(0, shared.lastIndexOf("/", shared.length - 2) + 1);

    const dot = shared.indexOf("/.");

    if (dot >= 0)
        shared = shared.slice(0, dot + 1);

    const kept = new Map<string, ShownItem>();

    for (const item of plain) {

        const name = shared && isFullPath(item.name) ? item.name.slice(shared.length) : item.name;

        const before = kept.get(name.toLowerCase());

        if (!before || item.tokens > before.tokens)
            kept.set(name.toLowerCase(), { ...item, name });
    }

    return [...kept.values()];
}

/**
 * The context meter's slice colours: the theme's chart colours, in turn,
 * so the slices follow the page theme like everything else.
 */
export const CONTEXT_COLORS = [
    "var(--color-info)",
    "var(--color-keyword)",
    "var(--color-warning)",
    "var(--color-success)",
    "var(--color-error)",
    "var(--color-link)"
];
