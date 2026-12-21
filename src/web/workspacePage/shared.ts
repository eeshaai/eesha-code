import { type ChatRow, type Workspace } from "../../server/protocol";
import { type StartPickBody } from "../startPicks";

/*
 * Helpers that more than one part of WorkspacePage.tsx uses.
 */

export interface WorkspacePageProps {

    /** The workspace's key, from the address. */
    workspaceKey: string;

    /** Every workspace - archived ones too. */
    workspaces: readonly Workspace[];

    /** Every session from the server. */
    chats: readonly ChatRow[];

    /** False until the first list of sessions and workspaces came. */
    loaded: boolean;

    /** Makes a new session in the workspace, opens it, and sends `text` there once it is drawn. */
    onStart(workspace: Workspace, text: string, pick?: StartPickBody): void;

    onNextItem(workspace: Workspace): void;

    /** Opens the New spec window. */
    onNewSpec(): void;
}
