import type { ChatStore } from "./chatStore";

/*
 * What the server's store keeps for one chat, each under its own prefix
 * and the chat's id.
 */

/** A chat's own runtime and model - see `ChatController.pickOf`. */
export const PICK_PREFIX = "chat.pick:";

/** A chat's own Tools and MCP servers pick - see `chatToolset.ts`. */
export const TOOLSET_PREFIX = "chat.toolset:";

/** The pick the chat's conversation was last opened with, as `toolsetKey` writes it. */
export const APPLIED_PREFIX = "chat.applied:";

/**
 * The file a chat's next message carries, after going back on a runtime
 * whose conversation could not be cut - see {@link ChatController.goBack}.
 * `{ path, lines }`, the path full: the working folder can still change
 * before that message.
 */
export const CARRY_PREFIX = "chat.carry:";

/** Drops everything kept for a chat that was deleted. Its name is kept apart, with every other chat's. */
export async function forgetChat(store: ChatStore, chatId: string): Promise<void> {

    for (const prefix of [PICK_PREFIX, TOOLSET_PREFIX, APPLIED_PREFIX, CARRY_PREFIX])
        if (store.get(prefix + chatId) !== undefined)
            await store.update(prefix + chatId, undefined);
}
