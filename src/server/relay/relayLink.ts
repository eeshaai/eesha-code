import { logger, messageOf } from "../../core/logging/logger";
import { checkPairingProof, importKeyPair, phoneIdOf, publicKeyBytes, randomBytes, toBase64Url, type KeyPair } from "../../shared/relay/crypto";
import { PAIRING_MS, pairingLink } from "../../shared/relay/messages";
import { HubClient, type SocketMaker } from "./hubClient";
import { PhoneSessions, type RelayHost } from "./phoneSessions";
import { readRelayFile, writeRelayFile, type PairedPhone, type RelayFile } from "./relayFile";

/*
 * The PC's one connection to the relay, kept open while the server runs.
 *
 * It dials out, so the PC needs no open port. When the connection drops
 * (the network, the relay restarting, the PC waking from sleep), it
 * dials again: at once, then after 2, 5, 10 and 30 seconds, then every
 * 30 seconds for as long as the server runs.
 *
 * It also holds the pairing QR code's one-use secret while one is open,
 * since the phone's pairing request comes in on this connection.
 */

/** How long to wait before each try to connect again: the last one repeats. */
export const RECONNECT_MS = [0, 2_000, 5_000, 10_000, 30_000];

/** Wrong pairing proofs before the open QR code is thrown away: someone is guessing. */
export const PAIRING_TRIES = 5;

export type RelayState = "connecting" | "online" | "offline" | "stopped";

/** What `eesha relay status` shows. */
export interface RelayStatus {

    url: string;

    state: RelayState;

    /** Why the last try failed, in words. */
    problem?: string;

    phones: { id: string; name: string; pairedAt: number }[];

    /** Phone sessions open now. */
    sessions: number;

    /** A pairing QR code is open, until then (epoch ms). */
    pairingUntil?: number;

    /** The last phone that paired since the server started. */
    lastPaired?: { name: string; at: number };
}

interface Offer {

    secret: Uint8Array;

    until: number;

    wrongTries: number;
}

export class RelayLink {

    private hub?: HubClient;

    private sessions?: PhoneSessions;

    private keys?: KeyPair;

    private state: RelayState = "connecting";

    private problem?: string;

    private tries = 0;

    private retry?: NodeJS.Timeout;

    private stopped = false;

    private offer?: Offer;

    private lastPaired?: { name: string; at: number };

    constructor(
        private relay: RelayFile,
        private readonly host: RelayHost,
        private readonly options: { file?: string; makeSocket?: SocketMaker; now?: () => number } = {}) {}

    private now(): number {

        return (this.options.now ?? Date.now)();
    }

    /** Starts connecting. Returns at once; the connection comes in the background. */
    async start(): Promise<void> {

        this.keys = await importKeyPair(this.relay.privateKey, this.relay.publicKey);

        this.sessions = new PhoneSessions(this.keys, this.relay.pcId, () => this.relay.phones, this.host,
            (phoneId, payload) => this.invoke("ToPhone", phoneId, payload), this.options.now);

        this.connect();
    }

    /** Closes the connection and every phone session, for good. */
    stop(): void {

        this.stopped = true;
        this.state = "stopped";

        clearTimeout(this.retry);

        this.sessions?.closeAll();
        this.hub?.stop();
    }

    status(): RelayStatus {

        return {
            url: this.relay.url,
            state: this.state,
            ...(this.problem && this.state !== "online" ? { problem: this.problem } : {}),
            phones: this.relay.phones.map(({ id, name, pairedAt }) => ({ id, name, pairedAt })),
            sessions: this.sessions?.open ?? 0,
            ...(this.offer && this.offer.until > this.now() ? { pairingUntil: this.offer.until } : {}),
            ...(this.lastPaired ? { lastPaired: this.lastPaired } : {})
        };
    }

    /**
     * A new pairing QR code's link: the relay's address with a one-use
     * secret in the part after #, which a browser never sends to the
     * relay. Opening a new one ends the one before.
     */
    offerPairing(): { link: string; until: number } {

        const secret = randomBytes(32);
        const until = this.now() + PAIRING_MS;

        this.offer = { secret, until, wrongTries: 0 };

        const link = pairingLink(this.relay.url, {
            pcId: this.relay.pcId,
            pcKey: this.relay.publicKey,
            secret: toBase64Url(secret),
            name: this.relay.name,
            until
        });

        return { link, until };
    }

    /** Ends the open pairing QR code, if any. */
    cancelPairing(): void {

        this.offer = undefined;
    }

    /** Takes a phone off the list: its sessions end at once, and it cannot connect again. */
    removePhone(id: string): boolean {

        const fresh = readRelayFile(this.options.file) ?? this.relay;
        const phones = fresh.phones.filter(phone => phone.id !== id);

        if (phones.length === fresh.phones.length)
            return false;

        this.relay = { ...fresh, phones };
        writeRelayFile(this.relay, this.options.file);

        this.sessions?.dropPhone(id);

        return true;
    }

    private connect(): void {

        if (this.stopped)
            return;

        this.state = "connecting";

        const hub = new HubClient(`${this.relay.url}/hub`, this.relay.pcToken, this.options.makeSocket);

        this.hub = hub;

        hub.on("PairingRequest", (connectionId, phoneKey, proof, name) =>
            void this.pairingRequest(String(connectionId), String(phoneKey), String(proof), String(name)));

        hub.on("FromPhone", (phoneId, payload) => {

            if (typeof phoneId === "string" && typeof payload === "string")
                void this.sessions?.fromPhone(phoneId, payload);
        });

        hub.onclose = why => {

            if (this.hub !== hub || this.stopped)
                return;

            if (this.state === "online")
                logger.info(`Eesha Code: the relay connection dropped. ${why}`);

            this.state = "offline";
            this.problem = why;
            this.later();
        };

        hub.start().then(() => {

            if (this.hub !== hub || this.stopped)
                return;

            this.state = "online";
            this.problem = undefined;
            this.tries = 0;

            logger.info(`Eesha Code: connected to the relay at ${this.relay.url}.`);

        }, error => {

            if (this.hub !== hub || this.stopped)
                return;

            this.problem = messageOf(error);

            if (this.tries === 0)
                logger.warning(`Eesha Code: could not connect to the relay at ${this.relay.url}. ${this.problem} Trying again in the background.`);
        });
    }

    private later(): void {

        clearTimeout(this.retry);

        const wait = RECONNECT_MS[Math.min(this.tries, RECONNECT_MS.length - 1)];

        this.tries++;

        this.retry = setTimeout(() => this.connect(), wait);
        this.retry.unref?.();
    }

    private async invoke(target: string, ...args: unknown[]): Promise<void> {

        if (!this.hub?.connected)
            throw new Error("Not connected to the relay.");

        await this.hub.invoke(target, ...args);
    }

    /** A phone scanned the QR code and asks to pair. */
    private async pairingRequest(connectionId: string, phoneKey: string, proof: string, name: string): Promise<void> {

        const refuse = (reason: string) => this.invoke("RefusePairing", connectionId, reason).catch(() => undefined);

        const offer = this.offer;

        if (!offer || offer.until <= this.now()) {

            this.offer = undefined;

            return void await refuse("No pairing QR code is open on the PC. Run `eesha relay pair` there and scan the new code.");
        }

        let key: Uint8Array;

        try {

            key = publicKeyBytes(phoneKey);

        } catch {

            return void await refuse("The pairing request is not well formed.");
        }

        if (!await checkPairingProof(offer.secret, this.relay.pcId, key, proof)) {

            offer.wrongTries++;

            if (offer.wrongTries >= PAIRING_TRIES)
                this.offer = undefined;

            logger.warning("Eesha Code: a phone tried to pair with a wrong pairing code.");

            return void await refuse("The pairing code is wrong. Scan the QR code on the PC again.");
        }

        // One use: the same QR code cannot pair a second phone.
        this.offer = undefined;

        const phone: PairedPhone = {
            id: await phoneIdOf(key),
            name: name.trim().slice(0, 80) || "Phone",
            key: toBase64Url(key),
            pairedAt: this.now()
        };

        // Read again first: `eesha relay remove` may have changed the file meanwhile.
        const fresh = readRelayFile(this.options.file) ?? this.relay;

        this.relay = { ...fresh, phones: [...fresh.phones.filter(one => one.id !== phone.id), phone] };
        writeRelayFile(this.relay, this.options.file);

        this.lastPaired = { name: phone.name, at: phone.pairedAt };

        logger.info(`Eesha Code: paired a phone, "${phone.name}".`);

        await this.invoke("ApprovePairing", connectionId, phone.id).catch(error =>
            logger.warning(`Eesha Code: paired "${phone.name}", but could not tell it so. ${messageOf(error)} Pair it again.`));
    }
}
