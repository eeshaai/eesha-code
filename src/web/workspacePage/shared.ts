import { type ChatRow, type Workspace } from "../../server/protocol";
import { type StartPickBody } from "../startPicks";
import { type SpecPlace } from "../workspaceView";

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

    /** The spec whose tab is in front, beside the page: the page is that spec's pane. */
    besideSpec?: SpecPlace;

    /** Makes a new session in the workspace, opens it, and sends `text` there once it is drawn. */
    onStart(workspace: Workspace, text: string, pick?: StartPickBody): void;

    /**
     * The spec's box: starts the spec's next phase with `text` for its
     * first pass. Done when the page moves to the phase chat, or when it
     * did not start (a notice says why).
     */
    onSpecSend(spec: SpecPlace, text: string): Promise<void>;

    onNextItem(workspace: Workspace): void;

    /** Opens the New spec window. */
    onNewSpec(): void;
}
