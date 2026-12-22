import { makeKeyPair, publicKeyBytes, randomId, SecureSession, toBase64Url } from "./crypto";
import { readEnvelope, type Envelope, type PcSays, type PhoneSays } from "./messages";

/*
 * The phone's side of one session with the PC: the handshake, then
 * sealing what the phone says and opening what the PC says, in order.
 *
 * Used by the phone's web app, and by the tests that play the phone.
 */

export interface PhoneEndOptions {

    /** The phone's long-lived private key. */
    ownKey: CryptoKey;

    /** The PC's long-lived public key, from the QR code. */
    pcKey: Uint8Array;

    pcId: string;

    phoneId: string;

    /** Sends one envelope to the PC, through the relay. */
    deliver(payload: string): Promise<void>;

    /** One message from the PC, opened. */
    receive(message: PcSays): void;

    /** The session is over: the PC refused it, or a message did not check out. */
    failed(why: "unknown-phone" | "bad-session"): void;
}

export class PhoneEnd {

    readonly sessionId = randomId();

    private secure?: SecureSession;

    private fresh?: { privateKey: CryptoKey; publicKey: Uint8Array };

    private outgoing: Promise<void> = Promise.resolve();

    private incoming: Promise<void> = Promise.resolve();

    private over = false;

    constructor(private readonly options: PhoneEndOptions) {}

    /** Whether the handshake is done and the session works. */
    get open(): boolean {

        return !!this.secure && !this.over;
    }

    /** Sends the phone's half of the handshake. The PC's half comes to `fromPc`. */
    async begin(): Promise<void> {

        this.fresh = await makeKeyPair(false);

        await this.options.deliver(JSON.stringify({ v: 1, s: this.sessionId, h: toBase64Url(this.fresh.publicKey) } satisfies Envelope));
    }

    /** One envelope from the PC. Envelopes of other sessions are ignored. */
    fromPc(payload: string): Promise<void> {

        const envelope = readEnvelope(payload);

        if (!envelope || envelope.s !== this.sessionId || this.over)
            return Promise.resolve();

        this.incoming = this.incoming.then(() => this.handle(envelope));

        return this.incoming;
    }

    /** Seals one message to the PC, in order after the ones before it. Does nothing before the handshake or after the end. */
    say(message: PhoneSays): Promise<void> {

        this.outgoing = this.outgoing.then(async () => {

            if (!this.secure || this.over)
                return;

            const sealed = await this.secure.seal(JSON.stringify(message));

            await this.options.deliver(JSON.stringify({ v: 1, s: this.sessionId, n: sealed.n, d: sealed.d } satisfies Envelope));

        }).catch(() => {

            // The relay link dropped: the app starts a new session.
        });

        return this.outgoing;
    }

    /** Ends the session on this side. */
    close(): void {

        this.over = true;
    }

    private async handle(envelope: Envelope): Promise<void> {

        if (this.over)
            return;

        if ("x" in envelope) {

            this.over = true;

            return this.options.failed(envelope.x);
        }

        if ("h" in envelope) {

            // A second handshake answer is the relay sending one again: ignored.
            if (this.secure || !this.fresh)
                return;

            let pcEphemeral: Uint8Array;

            try {

                pcEphemeral = publicKeyBytes(envelope.h);

            } catch {

                return this.fail();
            }

            this.secure = await SecureSession.open("phone", {
                ownKey: this.options.ownKey,
                otherKey: this.options.pcKey,
                ownEphemeral: this.fresh.privateKey,
                otherEphemeral: pcEphemeral,
                phoneEphemeral: this.fresh.publicKey,
                pcEphemeral,
                pcId: this.options.pcId,
                phoneId: this.options.phoneId,
                sessionId: this.sessionId
            });

            return;
        }

        if (!this.secure)
            return;

        let message: PcSays;

        try {

            message = JSON.parse(await this.secure.open(envelope.n, envelope.d)) as PcSays;

        } catch {

            return this.fail();
        }

        this.options.receive(message);
    }

    private fail(): void {

        this.over = true;
        this.options.failed("bad-session");
    }
}
