import { useEffect, useState } from "react";

import { readPairingLink, type PairingOffer } from "../../../src/shared/relay/messages";
import { ChatPage } from "./ChatPage";
import { ChatsPage } from "./ChatsPage";
import { PairPage } from "./PairPage";
import { forgetPairing, loadPairing, type Pairing } from "./pairingStore";
import { RelayClient, type LinkState } from "./relayClient";

/*
 * The phone app: pair with a PC once, then the list of its chats, and one
 * chat at a time. Which chat is open is kept in the address (#chat=...),
 * so the phone's Back button goes back to the list.
 */

function chatInAddress(): string | undefined {

    const match = /^#chat=([A-Za-z0-9_-]+)$/.exec(location.hash);

    return match?.[1];
}

export function App() {

    const [offer, setOffer] = useState<PairingOffer | undefined>(() => readPairingLink(location.hash));
    const [badLink] = useState(() => location.hash.startsWith("#pair=") && !readPairingLink(location.hash));
    const [pairing, setPairing] = useState<Pairing | null | undefined>(undefined);
    const [client, setClient] = useState<RelayClient>();
    const [state, setState] = useState<LinkState>("connecting");
    const [chat, setChat] = useState<string | undefined>(chatInAddress);

    // The pairing link's secret must not stay in the address bar or the history.
    useEffect(() => {

        if (location.hash.startsWith("#pair="))
            history.replaceState(null, "", location.pathname);

    }, []);

    useEffect(() => {

        void loadPairing().then(saved => setPairing(saved ?? null), () => setPairing(null));

    }, []);

    useEffect(() => {

        if (!pairing)
            return;

        const made = new RelayClient(pairing);
        const off = made.onState(setState);

        setClient(made);
        setState(made.state);
        void made.start();

        return () => {

            off();
            made.stop();
        };

    }, [pairing]);

    useEffect(() => {

        const moved = () => setChat(chatInAddress());

        window.addEventListener("hashchange", moved);

        return () => window.removeEventListener("hashchange", moved);

    }, []);

    const openChat = (id: string | undefined) => {

        if (id)
            location.hash = `chat=${id}`;
        else if (chatInAddress())
            history.back();
    };

    if (pairing === undefined)
        return <main className="center muted">Opening…</main>;

    if (offer || !pairing)
        return (
            <PairPage
                offer={offer}
                badLink={badLink}
                pairedWith={pairing?.pcName}
                onPaired={saved => {

                    setOffer(undefined);
                    setPairing(saved);
                }}
                onCancel={pairing ? () => setOffer(undefined) : undefined} />
        );

    if (!client)
        return <main className="center muted">Opening…</main>;

    const forget = async () => {

        if (!confirm(`Unpair this phone from ${client.pcName}? You will need to scan a new QR code on the PC to use it again.`))
            return;

        await forgetPairing();
        setPairing(null);
    };

    return chat
        ? <ChatPage key={chat} client={client} state={state} chatId={chat} onBack={() => openChat(undefined)} />
        : <ChatsPage client={client} state={state} onOpen={openChat} onForget={forget} />;
}
