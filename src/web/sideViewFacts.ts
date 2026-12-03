import { type ChatRow, type ChatRowAsk, folderKey, type SpecTreeRow, type WorkspaceLink } from "../server/protocol";
import { chatsIn } from "./chatGroups";

/*
 * What the Sessions view (ChatList.tsx) and the Specs view (SpecsPane.tsx)
 * of the panel on the left work out from what the page already has: the
 * specs the server listed, the chats, and the workspace's work item. No
 * React and no browser here, so it is tested on its own
 * (src/web/__tests__/sideViewFacts.test.ts).
 */

/** One spec of the shown workspace: its row from the server, and the folder it is in when not the main one. */
export interface ListedSpec {

    row: SpecTreeRow;

    folder?: string;
}

type SpecChat = Pick<ChatRow, "workspace" | "spec">;

/** The phase chats of a spec of this workspace - its own folder's only. */
export function chatsOfSpec<T extends SpecChat>(chats: readonly T[], workspace: string, spec: ListedSpec): T[] {

    const folder = spec.folder ? folderKey(spec.folder) : "";

    return chatsIn(chats, workspace).filter(chat => chat.spec?.spec === spec.row.name
        && (chat.spec.folder ? folderKey(chat.spec.folder) : "") === folder);
}

/**
 * A spec waits for you: the server says so, or one of its phase chats
 * waits - a question asked in a phase chat is the chat's, not the spec
 * run's, so the server does not know it.
 */
export function specWaits(chats: readonly Pick<ChatRow, "workspace" | "spec" | "waiting">[], workspace: string, spec: ListedSpec): boolean {

    return spec.row.waiting === true || chatsOfSpec(chats, workspace, spec).some(chat => chat.waiting !== undefined);
}

/**
 * What a spec's row says under its name: the phase it is at, by the name
 * its style gives it ("Design"). "implementing" while the last waves run
 * after every phase is done, and "done" once they are.
 */
export function specPhase(row: Pick<SpecTreeRow, "style" | "phase" | "phases">): string {

    if (!row.style)
        return "no style";

    return row.phases.find(phase => phase.id === row.phase)?.label ?? row.phase ?? "";
}

/** The phase of a phase chat: one wave of Implementation (`implement@wave:2`) is Implementation's. */
export function phaseIdOf(phase: string): string {

    const at = phase.indexOf("@");

    return at < 0 ? phase : phase.slice(0, at);
}

/**
 * The name a phase chat's phase goes by in its spec's style:
 * "Requirements" for `requirements`, "Implementation" for
 * `implement@wave:2`. The phase's id until the spec list is read, or when
 * the spec or its style has no such phase.
 */
export function phaseLabel(specs: readonly ListedSpec[] | undefined, spec: string, folder: string | undefined, phase: string): string {

    const id = phaseIdOf(phase);
    const key = folder ? folderKey(folder) : "";
    const listed = specs?.find(one => one.row.name === spec && (one.folder ? folderKey(one.folder) : "") === key);

    return listed?.row.phases.find(one => one.id === id)?.label ?? id;
}

/**
 * Where a phase of a spec is:
 * 1. waiting - its chat asked a question and waits for your answer.
 * 2. working - the phase to run now, while its agent works.
 * 3. done.
 * 4. current - the phase to run now, while nothing runs.
 * 5. later - not started.
 */
export type PhaseState = "waiting" | "working" | "done" | "current" | "later";

export interface PhaseLine {

    id: string;

    label: string;

    state: PhaseState;
}

/**
 * Each phase of a spec, in the order they run, with where it is. The
 * phases are the spec's own, as its style lists them - not every style
 * has the same ones. `chats`: the spec's phase chats (`chatsOfSpec`).
 *
 * A question waits in the phase whose chat asked it. When only the
 * server knows the spec waits (its run asked), or the chat's phase is not
 * one of the list, the phase to run now is the one that waits.
 */
export function phaseLines(row: Pick<SpecTreeRow, "phases" | "working" | "waiting">, chats: readonly Pick<ChatRow, "spec" | "waiting" | "working">[]): PhaseLine[] {

    const ids = new Set(row.phases.map(phase => phase.id));
    const current = row.phases.find(phase => phase.status === "next")?.id;

    const waitingIds = new Set(chats.flatMap(chat => chat.waiting !== undefined && chat.spec ? [phaseIdOf(chat.spec.phase)] : []));
    const workingIds = new Set(chats.flatMap(chat => chat.working && chat.spec ? [phaseIdOf(chat.spec.phase)] : []));

    if (current && (row.waiting || [...waitingIds].some(id => !ids.has(id))))
        waitingIds.add(current);

    if (current && row.working)
        workingIds.add(current);

    return row.phases.map(phase => ({
        id: phase.id,
        label: phase.label,
        state: waitingIds.has(phase.id) ? "waiting"
            : phase.status === "done" ? "done"
                : phase.status === "next" ? workingIds.has(phase.id) ? "working" : "current"
                    : "later"
    }));
}

/**
 * The phase chat a spec's card names: the first that waits for you, else
 * the first that works. Nothing while none does either. `chats`: the
 * spec's phase chats (`chatsOfSpec`).
 */
export function busyPhaseChat<T extends Pick<ChatRow, "waiting" | "working">>(chats: readonly T[]): { chat: T; state: "waiting" | "working" } | undefined {

    const waiting = chats.find(chat => chat.waiting !== undefined);

    if (waiting)
        return { chat: waiting, state: "waiting" };

    const working = chats.find(chat => chat.working);

    return working ? { chat: working, state: "working" } : undefined;
}

/**
 * What a waiting session wants, in a few words: the question it asks, or
 * what its permission card is for - "Wants to edit: notes.txt". The
 * footer's popup, the agent pane's head and the Sessions list all say it
 * this way, not with the agent's own long text.
 */
export function askText(ask: ChatRowAsk | undefined, waiting: string): string {

    if (!ask || ask.kind === "question")
        return `Asks: "${waiting}"`;

    if (ask.outside)
        return `Wants to reach outside the folders: ${ask.text}`;

    switch (ask.tool) {

        case "command": return `Wants to run: ${ask.text}`;
        case "edit": return `Wants to edit: ${ask.text}`;
        case "read": return `Wants to read: ${ask.text}`;
        case "web": return `Wants to open: ${ask.text}`;
        default: return `Wants to use: ${ask.text}`;
    }
}

/**
 * The work item card's facts: its number as the item's own site writes
 * it ("12345" for an Azure DevOps work item, "#12" for a GitHub issue),
 * and where it lives.
 */
export function workItemFacts(link: Pick<WorkspaceLink, "kind" | "id">): { number: string; where: string } {

    return link.kind === "workitem"
        ? { number: link.id, where: "Azure DevOps" }
        : { number: `#${link.id.split("#").pop()}`, where: "GitHub" };
}

/** "3 sessions · 1 spec". Without `specs` (not read yet): the sessions only. */
export function countsLine(sessions: number, specs?: number): string {

    const count = (number: number, word: string): string => `${number} ${word}${number === 1 ? "" : "s"}`;

    return [count(sessions, "session"), ...(specs !== undefined ? [count(specs, "spec")] : [])].join(" · ");
}
