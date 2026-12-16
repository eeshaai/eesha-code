import { createPermissionGate, type PermissionGate, samePath } from "../core/agent/permissions";
import type { ChatController } from "../chat/ChatController";
import type { ChatStore } from "../chat/chatStore";
import { isAcpRuntime } from "../chat/permissionLevels";
import { type HostServer, ServerChatHost } from "./ServerChatHost";
import { readSession, type SavedSession, sessionBranchOf } from "./sessions";
import { type SavedSideChat, sideDir } from "./sideChats";
import { closedText } from "./worktrees";

/** Told to the agent: what this conversation is, so it answers at once and does not offer to do the work. */
export const SIDE_NOTE = "This is a side chat: a copy of another conversation, opened to ask a question about it. The other conversation goes on by itself and does not see this one."
    + " Answer the question asked, directly and shortly. Do not go on with the work of the other conversation, and do not offer a plan or to do the work."
    + " Read files and search whenever it helps the answer: that works here as usual. Changing files, running commands and saving to the memory do not: if asked for one, say it belongs in the main conversation.";

/** Where the session works. Not its spec: a side chat is no phase chat. */
function placeOf(mainId: string, saved: SavedSession): SavedSession {

    return {
        folders: saved.folders,
        scratch: saved.scratch,
        scratchOf: saved.scratchOf ?? mainId,
        ...(saved.tempFolder ? { tempFolder: true as const } : {}),
        ...(saved.workspace ? { workspace: saved.workspace } : {})
    };
}

/**
 * The host of one side chat - see sideChats.ts.
 *
 * It differs from a normal session's host in these ways:
 *
 * - It works in its session's folders, and nothing of it is saved in
 *   `sessions/`.
 * - Its history and saved picks are its own, so the session list and the
 *   search never show it.
 * - It only reads: every write, command and unknown tool is refused with
 *   no card, at every permission level.
 * - No background work, no changed files and no notices.
 */
export class SideChatHost extends ServerChatHost {

    /**
     * @param mainId The session it belongs to.
     * @param saved  What is saved for that session.
     * @param store  The saved values of the session's side chats.
     */
    constructor(server: HostServer, readonly mainId: string, readonly side: SavedSideChat, saved: SavedSession, store: ChatStore) {

        super(server, placeOf(mainId, saved), store);
    }

    override readOnly(): boolean {

        return true;
    }

    /** Nothing is written to `sessions/`. */
    protected override save(): void {

        // On purpose.
    }

    /** Its folders are its session's. */
    override setFolders(_folders: readonly string[]): void {

        // On purpose.
    }

    /** It changes no files: no snapshot is taken and none are listed. */
    override changeFolders(): string[] {

        return [];
    }

    override historyKey(): string | undefined {

        return sideDir(this.mainId);
    }

    override gate(provider: string, workingDirectory: string): PermissionGate | undefined {

        if (!this.chat)
            return undefined;

        return createPermissionGate({
            provider,
            acp: isAcpRuntime(provider),
            chatId: this.chat.chatId,
            workingFolder: workingDirectory,
            level: () => "auto",
            book: this.server.answers,
            addFolder: () => undefined,
            readOnly: true,
            // A read outside the folders is refused too: a side chat asks nothing.
            unattended: true,
            ...this.sessionToolHooks(provider, workingDirectory)
        });
    }

    override systemInstructions(provider: string): string | undefined {

        return [super.systemInstructions(provider), SIDE_NOTE].filter(Boolean).join("\n\n");
    }

    /** Its session's own branch or worktree was finished. */
    override closed(): string | undefined {

        const own = sessionBranchOf(this.mainId);

        return own ? closedText(this.folderList[0], own.branch, true) : super.closed();
    }

    /** The session's folders may have changed since: the conversation is opened again with them. */
    override async beforeTurn(_provider: string): Promise<string | undefined> {

        const saved = readSession(this.mainId);

        if (!saved || !this.chat)
            return "The session this side chat belongs to is not here any more.";

        const same = saved.folders.length === this.folderList.length && saved.folders.every((one, at) => samePath(one, this.folderList[at]!));

        if (!same) {

            this.folderList = [...saved.folders];

            await this.chat.letGo();
        }

        return undefined;
    }

    /** A turn ended: the session's page marks its side chats again. */
    override async changed(_chat: ChatController): Promise<void> {

        this.server.sideChanged(this.mainId);
    }

    /** Nothing is copied or renamed here. */
    override copied(_fromId: string, _toId: string): void {

        // On purpose.
    }

    override renamed(_chatId?: string): void {

        // On purpose.
    }

    /** No notice: the mark on its message shows it. */
    override notify(_chat: ChatController): void {

        this.server.sideChanged(this.mainId);
    }

    override announceAsk(_where: string): void {

        this.server.sideChanged(this.mainId);
    }
}
