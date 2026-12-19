import * as fs from "fs";

import { logger } from "../core/logging/logger";
import type { MadeItem, MadeKind } from "../shared/chatMessages";
import type { MadeOutcome } from "./connectors/base/connector";
import { eeshaPath, readJson, writeAtomic } from "./paths";
import { isChatId } from "./sessions";

/*
 * What each session's connector writes made - pull requests, issues,
 * build runs... - in ~/.eesha/made/<chat id>.json, oldest first. The
 * footer lists them, so the new things a session made are quick to find.
 *
 * Only new things go in. A change to an issue or a work item marks its
 * entry changed, and only when this session made it. Nothing is checked
 * again later: an entry is the link and when it was made.
 */

const KINDS: readonly MadeKind[] = ["pull", "issue", "release", "workItem", "build", "workflowRun"];

function madeFile(chatId: string): string {

    return eeshaPath("made", `${chatId}.json`);
}

function isItem(value: unknown): value is MadeItem {

    const item = value as Partial<MadeItem> | null | undefined;

    return !!item
        && KINDS.includes(item.kind as MadeKind)
        && typeof item.title === "string"
        && typeof item.link === "string"
        && typeof item.at === "number"
        && (item.changed === undefined || typeof item.changed === "number");
}

/** The session's list. Empty when it made nothing, or its file is not a list. */
export function readMade(chatId: string): MadeItem[] {

    if (!isChatId(chatId))
        return [];

    const saved = readJson(madeFile(chatId));

    return Array.isArray(saved) ? saved.filter(isItem) : [];
}

/**
 * Puts what a write made or changed into the session's list. True when
 * the list changed: the page is told then.
 */
export function recordMade(chatId: string, outcome: MadeOutcome, now = Date.now()): boolean {

    if (!isChatId(chatId))
        return false;

    const items = readMade(chatId);

    if ("made" in outcome) {

        // The same link twice is the same item: it is not listed again.
        if (items.some(item => item.link === outcome.made.link))
            return false;

        items.push({ ...outcome.made, at: now });

    } else {

        const item = items.find(one => one.link === outcome.changed);

        if (!item)
            return false;

        item.changed = now;
    }

    try {

        writeAtomic(madeFile(chatId), JSON.stringify(items, undefined, 2) + "\n");

    } catch (error) {

        logger.warning(`Could not save what session ${chatId} made: ${(error as Error).message}`);

        return false;
    }

    return true;
}

/** Removes the session's list - its chat was deleted. */
export function removeMade(chatId: string): void {

    if (isChatId(chatId))
        fs.rmSync(madeFile(chatId), { force: true });
}
