import type { ChatRow, Workspace } from "../server/protocol";
import { newSpecAction, useSpecs } from "./ChatList";
import SideView from "./SideView";
import { useShownPlace } from "./WorkspacePicker";
import { SpecCard } from "./specsPane/SpecCard";

export { PHASE_LOOK } from "./specsPane/SpecCard";

/*
 * The Specs view of the panel on the left (see sideState.ts). It shows
 * the specs of the workspace the header's picker names - the same one the
 * Sessions view lists (ChatList.tsx) - one card per spec.
 *
 * A card has the spec's name, then its phases in the order they run -
 * the spec's own, as its style lists them (Requirements, Design, Tasks,
 * Implementation for most). Each phase says where it is:
 * 1. done - a check.
 * 2. now - the phase to run next. "working" while its agent works.
 * 3. needs you - its chat asked a question and waits for your answer.
 * 4. not started - grey.
 *
 * Under the phases, while one of its phase chats works or waits, a line
 * names that chat: "Phase chat: Implement tasks 5-6 · working". The one
 * that waits wins.
 *
 * Open goes where a click on the spec's row in the Sessions view goes:
 * its newest phase chat with the spec beside it, else the workspace's
 * page with the spec open. A spec that waits for you also has Answer: it
 * opens the phase chat that waits, with the spec beside it - or where
 * Open goes when only the server knows the spec waits.
 *
 * The specs are read the same way as the Sessions view reads them
 * (`useSpecs`), so both show the same list. The server's list says how
 * many phases are done, not how many tasks, so no task count is shown.
 */

export interface SpecsPaneProps {

    /** Every chat: a spec's phase chats say which phase waits or works. */
    chats: readonly ChatRow[];

    /** The workspace of the page - see ChatList's `place`. Nothing: a page with none. */
    place?: string;

    /** The workspaces. */
    workspaces: readonly Workspace[];

    /** New spec in a workspace. */
    onNewSpec(workspace: Workspace): void;
}

export default function SpecsPane({ chats, place, workspaces, onNewSpec }: SpecsPaneProps) {

    // The same workspace the header's picker names.
    const { shownKey, shown } = useShownPlace(chats, workspaces, place);
    const workspace = shown.workspace;

    const { specs, problem } = useSpecs(workspace);
    const listed = specs ?? [];

    // Where New spec makes one: not in an archived workspace, nor in no workspace.
    const specHome = workspace && !workspace.archived ? workspace : undefined;

    const empty = !workspace ? "Specs are kept in a workspace. Pick or add one in the header."
        : workspace.archived ? "This workspace is archived. Unarchive it to see its specs."
            : problem ? `The specs could not be read: ${problem}`
                : specs === undefined ? "Reading the specs..."
                    : "No specs here yet.";

    return (
        <SideView
            name="specs"
            title="Specs"
            actions={specHome ? [newSpecAction(shown.label, () => onNewSpec(specHome))] : []}>
            {listed.length
                ? (
                    <div className="eesha-spec-cards">
                        {listed.map(spec => <SpecCard key={`${spec.folder ?? ""}|${spec.row.name}`} spec={spec} chats={chats} workspace={shownKey} />)}
                    </div>
                )
                : <p className="eesha-spec-cards__empty">{empty}</p>}
        </SideView>
    );
}
