import type { OpenAsk } from "../chat/ChatController";
import { answerText, type PermissionCard } from "../core/models/permissionCard";
import type { AskPermission } from "../core/models/run";
import type { AskTool, ChatRowAsk, ListAnswer } from "./protocol";

/*
 * The question a waiting session is stopped on, as the session list sends
 * it to the Other sessions popup, and the answers that popup may send
 * back. Everything here is read from the card the session already holds.
 */

/** The longest `text` the popup gets. */
const TEXT_LIMIT = 160;

/** The row's `ask` for the question a session is stopped on. */
export function rowAsk(open: OpenAsk): ChatRowAsk {

    const permission = open.permission;

    if (!permission)
        return { askId: open.askId, kind: "question" };

    const card = permission.card;

    if (!card)
        return {
            askId: open.askId,
            kind: "permission",
            tool: "other",
            text: oneLine(permission.input ?? permission.tool),
            answers: listAnswers(permission)
        };

    return {
        askId: open.askId,
        kind: "permission",
        tool: toolOf(card),
        text: card.type === "edit" || card.type === "read" ? filesLine(card.shown) : oneLine(card.shown),
        ...(card.type === "outside" ? { outside: true as const } : {}),
        answers: listAnswers(permission)
    };
}

/**
 * The answers the popup may send for this card. Only our own card: its
 * Allow once and Deny always mean the same thing, on every runtime. On an
 * ACP agent our Allow once becomes the agent's own "allow once" answer,
 * never an "always" one. A card the runtime drew itself (no `card`) has
 * only the runtime's own choices, so it is answered on its own page.
 */
export function listAnswers(permission: AskPermission | undefined): ListAnswer[] {

    return permission?.card ? ["allow-once", "deny"] : [];
}

/**
 * The words the chat's own card sends for this answer - "Allow once" or
 * "Deny", with no reason. Nothing when the card does not take this answer
 * from the popup.
 */
export function listAnswerText(permission: AskPermission | undefined, answer: ListAnswer): string | undefined {

    if (!listAnswers(permission).includes(answer))
        return undefined;

    return answerText(answer === "allow-once" ? { choice: "once" } : { choice: "deny" });
}

/** Whether a value the page sent is one of the popup's answers. */
export function isListAnswer(value: unknown): value is ListAnswer {

    return value === "allow-once" || value === "deny";
}

/**
 * What the card wants to do. Most card types say it. A card that can only
 * be allowed once, and a card about a path outside the session's folders,
 * are used for many kinds of call: for those the card's heading says it
 * (see `cardFor` and `outsideCard` in permissions/gate.ts).
 */
function toolOf(card: PermissionCard): AskTool {

    switch (card.type) {

        case "command":
        case "chained":
            return "command";

        case "edit":
        case "read":
        case "web":
            return card.type;

        case "mcp":
        case "tool":
            return "other";

        default:
            return toolInTitle(card.title);
    }
}

/** What a card's heading says it wants to do: "copilot wants to run a command". */
function toolInTitle(title: string): AskTool {

    if (/ wants to run a command/.test(title))
        return "command";

    if (/ wants to (edit|change) /.test(title))
        return "edit";

    if (/ wants to read /.test(title))
        return "read";

    if (/ wants to (fetch from|search) the web/.test(title))
        return "web";

    return "other";
}

/** Files on a card, one per line: the first, and how many more. */
function filesLine(shown: string): string {

    const files = shown.split(/\r?\n/).map(one => one.trim()).filter(Boolean);

    if (files.length <= 1)
        return oneLine(shown);

    const more = ` and ${files.length - 1} more`;

    return `${oneLine(files[0], TEXT_LIMIT - more.length)}${more}`;
}

/** All on one line, and cut when longer than `limit`. */
function oneLine(text: string, limit = TEXT_LIMIT): string {

    const line = text.replace(/\s+/g, " ").trim();

    return line.length > limit ? `${line.slice(0, limit - 3)}...` : line;
}
