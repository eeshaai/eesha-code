import { useState } from "react";

import { readPairingLink, type PairingOffer } from "../../../src/shared/relay/messages";
import { savePairing, type Pairing } from "./pairingStore";
import { pairWith } from "./relayClient";

/** A name for this phone the PC will list, guessed from the browser. The person can change it. */
function guessName(): string {

    const agent = navigator.userAgent;

    if (/iPhone/.test(agent))
        return "iPhone";

    if (/iPad/.test(agent))
        return "iPad";

    const android = /Android[^;]*;\s*([^;)]+?)(?:\sBuild|\))/.exec(agent);

    return android?.[1]?.trim() || (/Android/.test(agent) ? "Android phone" : "Phone");
}

/**
 * Pairing: the phone opened the QR code's link, or has no PC yet. One
 * button: the phone makes its key, proves it read the QR code, and the PC
 * saves its key.
 */
export function PairPage({ offer, badLink, pairedWith, onPaired, onCancel }: {
    offer?: PairingOffer;
    badLink: boolean;
    pairedWith?: string;
    onPaired(pairing: Pairing): void;
    onCancel?: () => void;
}) {

    const [name, setName] = useState(guessName);
    const [pasted, setPasted] = useState("");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();

    const using = offer ?? (pasted ? readPairingLink(pasted) : undefined);

    const pair = async () => {

        if (!using)
            return;

        setBusy(true);
        setProblem(undefined);

        try {

            const pairing = await pairWith(using, name.trim() || "Phone");

            await savePairing(pairing);
            onPaired(pairing);

        } catch (error) {

            setProblem((error as Error).message);
            setBusy(false);
        }
    };

    if (!globalThis.crypto?.subtle)
        return (
            <main className="pair">
                <h1>Eesha Code</h1>
                <p className="problem">This page must be opened over https: the browser only allows the encryption there.</p>
            </main>
        );

    return (
        <main className="pair">

            <h1>Eesha Code</h1>

            {using
                ? <p>Pair this phone with <strong>{using.name}</strong>. Your chats then come to this phone end-to-end encrypted: the relay in between cannot read them.</p>
                : (
                    <>
                        <p>{badLink ? "That pairing link is not whole. " : ""}To use Eesha Code from this phone, run this on your PC:</p>
                        <pre className="command">eesha relay pair</pre>
                        <p>Then scan the QR code it shows with this phone's camera. Or paste the link it prints here:</p>
                        <textarea value={pasted} onChange={event => setPasted(event.target.value)} rows={3} placeholder="https://…/#pair=…" aria-label="Pairing link" />
                        {pasted && !using && <p className="problem">That is not a pairing link.</p>}
                    </>
                )}

            {using && (
                <label className="field">
                    <span>This phone's name, as the PC lists it</span>
                    <input value={name} onChange={event => setName(event.target.value)} maxLength={80} />
                </label>
            )}

            {pairedWith && <p className="muted">This replaces the pairing with {pairedWith}.</p>}

            {problem && <p className="problem">{problem}</p>}

            <div className="actions">
                {onCancel && <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>}
                <button type="button" className="primary" onClick={() => void pair()} disabled={!using || busy}>{busy ? "Pairing…" : "Pair"}</button>
            </div>
        </main>
    );
}
