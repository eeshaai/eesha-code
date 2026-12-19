import type { AgentFile } from "../../view/chat/pendingChanges";
import type { SessionConnector } from "../../view/chat/SessionPanel";
import { API, type UpgradedView, ChatInfo, type ConnectorCard, GitDiffAsk, ReviewFile, type SpecSessionView } from "../../server/protocol";
import { bridge } from "../bridge";
import type { TabWhat } from "../editorTabs";
import { FIRST_SECTION, pageInAddress, type SettingsSection, settingsAddress, showsFeatures, type SpecInAddress } from "../pageRoute";

/*
 * Small helpers of the Eesha Code page (App.tsx) that use no page state.
 */

export type Shown = { kind: "review"; files: ReviewFile[] };

/** Eesha Code's repository on GitHub, opened by the GitHub mark in the footer. */
export const REPO_URL = "https://github.com/eeshaai/eesha-code";

/** The agent's files with no session: none. One list, so the views do not work them out again on each draw. */
export const NO_AGENT_FILES: readonly AgentFile[] = [];

/** A git diff tab's hover text - what the two sides are, as the Git list says it. */
export function gitWhere(ask: GitDiffAsk): string {

    switch (ask.side) {

        case "staged": return "last commit and staged";
        case "conflict": return "last commit and now, with the conflict marks";
        case "commit": return `in ${ask.commit?.slice(0, 7) ?? "a commit"}`;
        default: return "staged and now";
    }
}

export function fileName(file: string): string {

    return file.split(/[\\/]/).filter(Boolean).pop() ?? file;
}

/**
 * The Settings section the address names. The short address `/settings`
 * is swapped in place for the section's own one, so the address always
 * shows which section is open. `/settings/features` with no `?showFF`
 * opens General: Features is hidden without it.
 */
export function readAddress(): SettingsSection | undefined {

    const named = pageInAddress();

    if (named === undefined)
        return undefined;

    const section = named === "features" && !showsFeatures(location.search) ? FIRST_SECTION : named;
    const address = settingsAddress(section);

    if (location.pathname !== address)
        history.replaceState(null, "", address);

    return section;
}

/** Why the folder list is up, and what a change does. */
export function folderIntro(chat: ChatInfo, running: boolean): string {

    if (running)
        return "The agent is working - stop it first, then change the folders.";

    if (!chat.started)
        return "Pick the folders this session works in. The first one is where the agent starts; it may use the others too. With none, it works in its own scratch folder.";

    if (chat.scratch)
        return "This session works in its own scratch folder - its conversation started there, so it stays there. Folders added here are extra places the agent may use. After a change, the next message reopens the conversation with them.";

    return "The agent may use every folder here. The first one stays first: the conversation started there. After a change, the next message reopens the conversation with the new folders.";
}

/**
 * After an upgrade from the footer's version, says how it went - once per
 * upgrade in this browser tab, though every hello for a few minutes carries it.
 */
export function showUpgraded(upgraded: UpgradedView, addToast: (text: string) => void): void {

    const key = `eesha.upgraded.${upgraded.at}`;

    try {

        if (sessionStorage.getItem(key))
            return;

        sessionStorage.setItem(key, "1");

    } catch {

        // No storage here: said on every hello for a few minutes instead.
    }

    addToast(upgraded.problem
        ? `The upgrade failed: ${upgraded.problem}`
        : upgraded.kind === "source" ? "Built from source and started again." : `Upgraded from ${upgraded.from} to ${upgraded.to ?? "the newest version"}.`);
}

/**
 * The phase chat a spec opens on: the chat of `pick` - one session of a
 * phase, or the newest of a phase - else the spec's newest phase chat.
 * Nothing: it has none yet, or the server could not say.
 */
export async function phaseChatOf(workspace: string, spec: SpecInAddress, pick: { phase?: string; session?: { ownerId: string; iteration?: number } } = {}): Promise<string | undefined> {

    let sessions: SpecSessionView[];

    try {

        sessions = (await bridge.request<{ sessions?: SpecSessionView[] }>(API.sddSessions, { workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) })).sessions ?? [];

    } catch {

        return undefined;
    }

    const chats = sessions.filter(one => one.chatId !== undefined);
    const newest = (list: SpecSessionView[]) => list.reduce<SpecSessionView | undefined>((best, one) => !best || one.at >= best.at ? one : best, undefined)?.chatId;
    const session = pick.session;

    if (session) {

        const run = chats.find(one => one.ownerId === session.ownerId && (session.iteration === undefined ? one.current : one.iteration === session.iteration));

        if (run)
            return run.chatId;
    }

    const phase = session?.ownerId ?? pick.phase;

    return (phase ? newest(chats.filter(one => one.ownerId === phase)) : undefined) ?? newest(chats);
}

/** A spec tab's part of an address. Nothing for any other tab. */
export function specTabOf(what: TabWhat | undefined): SpecInAddress | undefined {

    return what?.kind === "spec" ? { spec: what.spec, ...(what.folder ? { folder: what.folder } : {}) } : undefined;
}

/** A connector as the Session panel names it: on or off, and for one with a sign-in whether it is connected and the widest access any of its sources has. */
export function sessionConnector(card: ConnectorCard): SessionConnector {

    const access = Object.values(card.config?.sources ?? {});

    return {
        title: card.title,
        on: card.on && (!card.signIn || card.config !== undefined),
        ...(card.signIn ? {
            connected: card.config !== undefined,
            ...(card.signIn.account ? { account: card.signIn.account } : {}),
            access: access.includes("write") ? "write" : access.includes("read") ? "read" : "off"
        } : {})
    };
}
