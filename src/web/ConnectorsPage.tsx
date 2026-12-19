import React, { useCallback, useEffect, useRef, useState } from "react";

import { accessGroups } from "../view/connectors/connectorView";
import { ConnectorsPage as LibraryConnectorsPage } from "../view/ui";
import { API, type ConnectorCard, type ToPage } from "../server/protocol";
import { bridge } from "./bridge";
import { formOf } from "./connectors/forms";

/*
 * The Connectors page: one card per connector, drawn from what the
 * server says about it. Only the words at the top name any of them.
 *
 * The switch turns a connector on or off and keeps its choices. One with
 * a sign-in also has Sign in, which runs its command line program's own
 * sign-in; Connect (or Edit), which opens its window; and Disconnect,
 * which forgets the choices but leaves the program signed in.
 *
 * The UI library's ConnectorsPage draws it. The form in a connector's
 * window comes from connectors/forms.ts.
 */

interface SignInState {

    lines: string[];

    code?: string;

    url?: string;

    problem?: string;
}

/**
 * The cards from the last visit, kept in this browser tab (sessionStorage).
 * The server's full answer takes some seconds: it asks the command line
 * programs who is signed in each time. So the page shows these at once
 * and swaps in the new answer when it comes. The server's quick answer,
 * which does not say who is signed in, comes first: it puts the switches
 * and choices right on the kept cards, or is shown itself with none kept. Every page change
 * here loads the page again, which is why it is not kept in memory. The
 * cards hold no secrets: names, accounts, the chosen projects and repos.
 *
 * The 2: cards kept by a version before the on/off switch look different.
 */
const KEPT_CARDS = "eesha.connectorCards.2";

function keptCards(): ConnectorCard[] | undefined {

    try {

        const text = sessionStorage.getItem(KEPT_CARDS);

        return text ? JSON.parse(text) as ConnectorCard[] : undefined;

    } catch {

        return undefined;
    }
}

export default function ConnectorsPage() {

    const [cards, setCards] = useState<ConnectorCard[] | undefined>(keptCards);

    /** The full answer, with who is signed in, has come: the quick one is not needed any more. */
    const full = useRef(false);

    useEffect(() => {

        try {
            if (cards)
                sessionStorage.setItem(KEPT_CARDS, JSON.stringify(cards));
        } catch {
            // Storage off or full: the page still works, it only waits for the quick answer next time.
        }
    }, [cards]);

    const [problem, setProblem] = useState<string | undefined>();
    const [signIns, setSignIns] = useState<Record<string, SignInState | undefined>>({});

    /** The connector whose window is open, as it was when it opened. */
    const [editing, setEditing] = useState<ConnectorCard | undefined>();
    const [removing, setRemoving] = useState<ConnectorCard | undefined>();
    const [busy, setBusy] = useState(false);

    /** Asks the server for something that answers with the cards. */
    const send = useCallback(async (route: string, body: Record<string, unknown>): Promise<void> => {

        try {

            const answer = await bridge.request<{ cards?: ConnectorCard[] }>(route, body);

            setProblem(answer.cards ? undefined : answer.problem ?? "The server did not answer.");

            if (answer.cards) {

                full.current = true;

                return setCards(answer.cards);
            }

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);
        }

        // Nobody is being asked any more who is signed in: offer Sign in instead of "Checking".
        setCards(now => now?.map(card => card.signIn?.checking ? { ...card, signIn: { ...card.signIn, checking: false } } : card));
    }, []);

    const load = useCallback(() => send(API.connectors, {}), [send]);

    useEffect(() => {

        void load();

        // The cards without the sign-ins, which come at once. A kept card may be old:
        // its switch and choices come from here, and who is signed in stays until the full answer.
        void bridge.request<{ cards?: ConnectorCard[] }>(API.connectors, { quick: true })
            .then(answer => {

                if (answer.cards && !full.current)
                    setCards(now => answer.cards!.map(card => {

                        const kept = now?.find(one => one.id === card.id);

                        return kept ? { ...kept, on: card.on, config: card.config } : card;
                    }));
            })
            .catch(() => undefined);
    }, [load]);

    // What a sign-in prints, and its end.
    useEffect(() => bridge.onPage((message: ToPage) => {

        if (message.type !== "eesha.connectorSignIn")
            return;

        if (message.done) {

            const done = message.done;

            setSignIns(all => ({ ...all, [message.id]: "problem" in done ? { lines: [], problem: done.problem } : undefined }));
            void load();

            return;
        }

        setSignIns(all => {

            const before = all[message.id] ?? { lines: [] };

            return {
                ...all,
                [message.id]: {
                    lines: message.line ? [...before.lines, message.line].slice(-4) : before.lines,
                    code: message.code ?? before.code,
                    url: before.url ?? message.url
                }
            };
        });
    }), [load]);

    const signIn = async (id: string): Promise<void> => {

        setSignIns(all => ({ ...all, [id]: { lines: [] } }));

        const answer = await bridge.request(API.connectorSignIn, { id });

        if (answer.problem)
            setSignIns(all => ({ ...all, [id]: { lines: [], problem: answer.problem } }));
    };

    const turn = async (id: string, on: boolean): Promise<void> => {

        setBusy(true);

        try {

            const answer = await bridge.request(API.connectorTurn, { id, on });

            if (answer.problem)
                return setProblem(answer.problem);

            setCards(now => now?.map(one => one.id === id ? { ...one, on } : one));
            void send(API.connectors, { kept: true });

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setBusy(false);
        }
    };

    const remove = async (card: ConnectorCard): Promise<void> => {

        setRemoving(undefined);

        try {

            const answer = await bridge.request(API.connectorRemove, { id: card.id });

            if (answer.problem)
                return setProblem(answer.problem);

            setCards(now => now?.map(one => one.id === card.id ? { ...one, config: undefined } : one));
            void send(API.connectors, { kept: true });

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);
        }
    };

    const close = (): void => {

        setEditing(undefined);

        // Its choices may have turned it on or off.
        void send(API.connectors, { kept: true });
    };

    const named = (id: string) => cards?.find(one => one.id === id);
    const Form = editing && formOf(editing);

    return (
        <LibraryConnectorsPage
            cards={cards?.map(card => ({
                id: card.id,
                title: card.title,
                about: card.about,
                on: card.on,
                ...(card.signIn
                    ? {
                        cli: card.signIn.installed,
                        account: card.signIn.account,
                        checking: card.signIn.checking,
                        connected: Boolean(card.config),
                        signingIn: card.signIn.running,
                        install: card.signIn.install
                    }
                    : { settings: Boolean(formOf(card)) }),
                reach: card.config?.reach,
                access: card.config && card.sources
                    ? accessGroups(card.sources.map(source => ({ label: source.label, access: card.config!.sources[source.id] })))
                    : undefined,
                signIn: card.signIn && signIns[card.id]
                    ? { ...signIns[card.id]!, waitingText: `${card.signIn.command} is waiting for the browser.` }
                    : undefined
            }))}
            intro={<>
                Connectors are for the agent: every new session gets the tools of the ones that are on. One that is off adds nothing to a new session. A change in Azure DevOps or GitHub always asks you first. In the message box, <code>&gt;</code> picks an item: <code>&gt;ado&gt;workitems&gt;12345</code>.
            </>}
            problem={editing ? undefined : problem}
            busy={busy}
            onTurn={(id, on) => void turn(id, on)}
            onSignIn={id => void signIn(id)}
            onStopSignIn={id => void bridge.request(API.connectorSignIn, { id, stop: true })}
            onEdit={id => { setProblem(undefined); setEditing(named(id)); }}
            onDisconnectAsk={id => setRemoving(named(id))}
            disconnecting={removing
                ? { id: removing.id, text: `Disconnect ${removing.title}? New sessions get no ${removing.title} tools. The ${removing.signIn?.cli} CLI stays signed in.` }
                : undefined}
            onDisconnectCancel={() => setRemoving(undefined)}
            onDisconnectConfirm={() => { if (removing) void remove(removing); }}
        >
            {editing && Form ? <Form card={editing} onSaved={setCards} onClose={close} /> : null}
        </LibraryConnectorsPage>
    );
}
