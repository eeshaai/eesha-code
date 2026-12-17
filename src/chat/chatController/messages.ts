import { logger } from "../../core/logging/logger";
import { isPermissionLevel, levelFits } from "../../core/models/permissionCard";
import type { BackgroundAction, ToChatHost } from "../../shared/chatMessages";
import { modelsOf, refreshModels } from "../aiChoice";
import { type ChatHost } from "../chatHost";
import { isAcpRuntime, writeLevel } from "../permissionLevels";
import { answer } from "./answers";
import { sendAndSettle } from "./sending";
import { compact, signInMcp, stopCommand } from "./sessionCommands";
import { postAiChoice, postSavedAnswers, setupLocked } from "./aiPick";
import { handover } from "./handover";
import { diffFile, diffTurn, openContextFile, reviewFiles, undoFiles, undoPart } from "./fileChanges";
import { deleteChat, postHistory, renameChat } from "./chatSwitching";
import { goBack, goBackCheck } from "./goBack";
import { PICK_PREFIX, type ChatController } from "../ChatController";

/*
 * The messages the chat's view sends, and what each one does.
 */

export async function onMessage(controller: ChatController, message: ToChatHost): Promise<void> {

    switch (message.type) {

        case "ready":
            return controller.ready();

        case "send":
            return sendAndSettle(controller, message.text, message.files, message.tools);

        case "answer":
            return answer(controller, message.askId, message.answer);

        case "cancel":
            return controller.stop();

        case "newChat":
            return controller.newChat();

        case "compact":
            return compact(controller, message.summarise === true);

        case "signInMcp":
            return signInMcp(controller, message.server);

        case "stopCommand":
            return stopCommand(controller, message.callId, message.reason);

        case "setAiChoice":

            // An evaluation's variant keeps the setup it was made
            // with: a pick that still arrives changes nothing.
            if (setupLocked(controller))
                return postAiChoice(controller);

            await controller.host.store.update(PICK_PREFIX + controller.chatId, message.pick);

            return postAiChoice(controller);

        case "handover":

            // Checked, not trusted: the message comes from the page.
            if (typeof message.provider !== "string" || !message.provider.trim())
                return;

            return handover(controller,
                message.provider.trim(),
                typeof message.model === "string" && message.model.trim() ? message.model.trim() : undefined);

        // The modal picked a runtime - its models, once they land.
        case "listModels":

            if (typeof message.provider !== "string" || !message.provider.trim())
                return;

            // Sent now, while the fetch is in flight, so the modal
            // says the models are loading. Sent again once it ends,
            // with a list or without, so that never stays on.
            {
                const fetching = modelsOf(message.provider.trim(), controller.host.ai);

                // In this order: the loading post never lands last.
                return void postAiChoice(controller)
                    .then(() => fetching)
                    .then(() => controller.surface ? postAiChoice(controller) : undefined);
            }

        // The refresh button beside a model picker. Sent now so the
        // button shows it is busy, and again once the fetch ends.
        case "refreshModels":

            if (typeof message.provider !== "string" || !message.provider.trim())
                return;

            {
                const refreshing = refreshModels(message.provider.trim(), controller.host.ai);

                return void postAiChoice(controller)
                    .then(() => refreshing)
                    .then(() => controller.surface ? postAiChoice(controller) : undefined);
            }

        // The Permissions picker.
        case "setPermissionLevel":

            // Checked, not trusted: a level the runtime's kind does not offer is refused.
            if (typeof message.provider !== "string" || !message.provider.trim()
                || !isPermissionLevel(message.level) || !levelFits(message.level, isAcpRuntime(message.provider.trim())))
                return;

            await writeLevel(controller.host.store, message.provider.trim(), message.level);

            return postAiChoice(controller);

        case "listSavedAnswers":
            return postSavedAnswers(controller);

        case "removeSavedAnswer":

            if (typeof message.id !== "string")
                return;

            controller.host.permissions.remove(message.id);

            await postSavedAnswers(controller);

            return postAiChoice(controller);

        case "searchFiles": {

            const root = controller.workspace;

            let files: Awaited<ReturnType<ChatHost["searchFiles"]>> = [];

            try {

                files = root ? await controller.host.searchFiles(root, message.query) : [];

            } catch (error) {

                logger.warning(`Chat: file search failed. ${(error as Error).message}`);
            }

            return controller.post({ type: "fileMatches", requestId: message.requestId, files });
        }

        case "searchPaths": {

            let items: Awaited<ReturnType<ChatHost["searchPaths"]>> = [];

            try {

                items = await controller.host.searchPaths(message.path, message.query, message.refresh);

            } catch (error) {

                items = [{ name: "-", detail: (error as Error).message, disabled: true }];
            }

            return controller.post({ type: "pathMatches", requestId: message.requestId, items });
        }

        case "open":
            return controller.host.openFile(message.path);

        case "openContextFile":
            return openContextFile(controller, message.path);

        case "listHistory":
            return postHistory(controller);

        case "openChat":
            return controller.openChat(message.chatId);

        case "renameChat":
            return renameChat(controller, message.chatId);

        case "deleteChat":
            return deleteChat(controller, message.chatId);

        case "diffFile":
            return diffFile(controller, message.changed, message.path);

        case "diffTurn":
            return diffTurn(controller, message.changed, message.path);

        case "undoFiles":
            return undoFiles(controller, message.changed, message.paths);

        case "undoPart":
            return undoPart(controller, message);

        case "reviewFiles":
            return reviewFiles(controller, message.changes);

        // Keep: the bar goes, and stays gone after a reload.
        case "keepFiles":
            return controller.post({
                type: "log", stream: "system", text: "Kept the changes.\n",
                meta: { kind: "files.kept", changed: { ...message.changed, files: [] } }
            });

        case "goBackCheck":
            return goBackCheck(controller, message.prompt, typeof message.text === "string" ? message.text : undefined);

        case "goBack":
            return goBack(controller,
                message.prompt,
                message.restoreFiles === true,
                typeof message.text === "string" ? message.text : undefined);

        case "background":
            return controller.host.backgroundAct?.(message.action as BackgroundAction, String(message.id));
    }
}
