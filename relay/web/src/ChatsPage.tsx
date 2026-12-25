import { useCallback, useEffect, useState } from "react";

import { LinkBanner } from "./LinkBanner";
import type { LinkState, RelayClient } from "./relayClient";

/** One row of the PC's chat list - the fields of ChatRow the phone uses. */
interface ChatRow {

    chatId: string;

    title: string;

    at: number;

    workspace?: string;

    working: boolean;

    waiting?: string;
}

interface WorkspaceRow {

    id?: string;

    name: string;

    folders: string[];

    archived?: boolean;
}

interface ChatList {

    chats: ChatRow[];

    workspaces: WorkspaceRow[];
}

/** A workspace's key, as the chat list names it - the same as workspaceKey in src/server/protocol/workspaces.ts. */
function keyOf(workspace: WorkspaceRow): string {

    if (workspace.id)
        return workspace.id;

    const trimmed = (workspace.folders[0] ?? "").replace(/[\\/]+$/, "");

    return /^([A-Za-z]:|\\\\)/.test(trimmed) ? trimmed.replace(/\//g, "\\").toLowerCase() : trimmed;
}

function when(at: number): string {

    const minutes = Math.round((Date.now() - at) / 60_000);

    if (minutes < 1)
        return "now";

    if (minutes < 60)
        return `${minutes}m`;

    if (minutes < 24 * 60)
        return `${Math.round(minutes / 60)}h`;

    return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The view name the list listens on: the PC says there when a chat is added, renamed or starts or stops working. */
const LIST_VIEW = "list";

export function ChatsPage({ client, state, onOpen, onForget }: {
    client: RelayClient;
    state: LinkState;
    onOpen(chatId: string): void;
    onForget(): void;
}) {

    const [list, setList] = useState<ChatList>();
    const [problem, setProblem] = useState<string>();
    const [picking, setPicking] = useState(false);
    const [starting, setStarting] = useState(false);

    const load = useCallback(async () => {

        try {

            const answer = await client.call<ChatList & { problem?: string }>("/api/chats", {});

            if (answer.status !== 200)
                return setProblem(answer.body.problem ?? `The PC answered ${answer.status}.`);

            setProblem(undefined);
            setList({ chats: answer.body.chats ?? [], workspaces: answer.body.workspaces ?? [] });

        } catch (error) {

            setProblem((error as Error).message);
        }

    }, [client]);

    useEffect(() => {

        void load();

        return client.openView(LIST_VIEW, undefined, data => {

            const type = (data as { type?: string })?.type;

            if (type === "eesha.listChanged" || type === "eesha.hello")
                void load();
        });

    }, [client, load]);

    const workspaceName = (key?: string) => list?.workspaces.find(workspace => keyOf(workspace) === key)?.name;

    const start = async (workspace: WorkspaceRow) => {

        setStarting(true);

        try {

            const answer = await client.call<{ chatId?: string; problem?: string }>("/api/session", { folder: workspace.folders[0] });

            if (answer.status === 200 && answer.body.chatId)
                return onOpen(answer.body.chatId);

            setProblem(answer.body.problem ?? `The PC answered ${answer.status}.`);

        } catch (error) {

            setProblem((error as Error).message);

        } finally {

            setStarting(false);
            setPicking(false);
        }
    };

    return (
        <div className="page">

            <header className="bar">
                <h1>{client.pcName}</h1>
                <button type="button" className="quiet" onClick={() => void load()} aria-label="Refresh">Refresh</button>
                <button type="button" className="quiet" onClick={onForget} aria-label="Unpair this phone">Unpair</button>
            </header>

            <LinkBanner state={state} pcName={client.pcName} />

            {problem && <p className="problem padded">{problem}</p>}

            <main className="list">

                {picking && (
                    <section className="picker">
                        <h2>New chat in</h2>
                        {list?.workspaces.filter(workspace => !workspace.archived && workspace.folders.length).map(workspace => (
                            <button type="button" key={keyOf(workspace)} disabled={starting} onClick={() => void start(workspace)}>
                                {workspace.name}
                            </button>
                        ))}
                        {!list?.workspaces.length && <p className="muted">No workspaces on the PC yet. Make one there first.</p>}
                        <button type="button" className="quiet" onClick={() => setPicking(false)}>Cancel</button>
                    </section>
                )}

                {!list && !problem && <p className="muted padded">Loading your chats…</p>}

                {list && !list.chats.length && <p className="muted padded">No chats yet.</p>}

                {list?.chats.map(chat => (
                    <button type="button" key={chat.chatId} className="chat-row" onClick={() => onOpen(chat.chatId)}>
                        <span className="chat-row__title">{chat.title || "New chat"}</span>
                        <span className="chat-row__when">{when(chat.at)}</span>
                        <span className="chat-row__where">
                            {chat.waiting ? <span className="badge badge--waiting">Waits for you</span> : chat.working ? <span className="badge">Working</span> : null}
                            {workspaceName(chat.workspace)}
                        </span>
                    </button>
                ))}
            </main>

            {!picking && <button type="button" className="fab primary" onClick={() => setPicking(true)} disabled={state !== "ready"}>New chat</button>}
        </div>
    );
}
