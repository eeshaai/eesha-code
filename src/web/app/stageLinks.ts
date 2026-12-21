import type { ChatRow, SpecPhaseView } from "../../server/protocol";
import { newestSpecChat } from "../chatGroups";
import { chatAddress, workspaceAddress } from "../pageRoute";
import type { PageSpec } from "./stage";

/**
 * Where a click on a stage goes: its newest session on this machine,
 * else the stage's own page, where one can be started.
 */
export function stageHref(chats: readonly Pick<ChatRow, "chatId" | "at" | "workspace" | "spec">[], spec: Omit<PageSpec, "stage">, stage: string, phases: readonly Pick<SpecPhaseView, "id" | "hidden">[] = []): string {

    const at = { spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) };
    const chat = newestSpecChat(chats, spec.workspace, spec.spec, spec.folder, stage);
    const after = phases[phases.findIndex(one => one.id === stage) + 1];

    // An implementation the style does not list: its sessions are this stage's.
    const work = after?.hidden ? newestSpecChat(chats, spec.workspace, spec.spec, spec.folder, after.id) : undefined;
    const newest = work && (!chat || work.at > chat.at) ? work : chat;

    return newest ? chatAddress(newest.chatId, at) : workspaceAddress(spec.workspace, { ...at, stage });
}
