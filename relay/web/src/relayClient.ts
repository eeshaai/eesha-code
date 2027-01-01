import { HttpTransportType, HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from "@microsoft/signalr";

import { fromBase64Url, makeKeyPair, pairingProof, phoneIdOf, toBase64Url } from "../../../src/shared/relay/crypto";
import type { PairingOffer, PcSays, PhoneSays } from "../../../src/shared/relay/messages";
import { PhoneEnd } from "../../../src/shared/relay/phoneEnd";
import type { Pairing } from "./pairingStore";

/*
 * The phone's line to the PC: one SignalR connection to the relay, and on
 * it one encrypted session with the PC (PhoneEnd).
 *
 * The app calls `call` and `openView` and never sees the relay or the
 * encryption. When anything drops - the network, the relay, the PC, the
 * phone going to sleep - the client connects again, opens a new session,
 * and opens the app's views again; a call waiting meanwhile goes out once
 * the session is back.
 */

export type LinkState =

    /** Connecting to the relay, or opening the session with the PC. */
    | "connecting"

    /** The session with the PC is open. */
    | "ready"

    /** The relay answers, but the PC does not: Eesha Code is not running there, or its relay is off. */
    | "pcOffline"

    /** The PC does not know this phone any more: it was removed. */
    | "removed"

    /** The relay is not reachable. */
    | "offline";

/** How long the PC has to answer the handshake. */
const HANDSHAKE_MS = 8_000;

/** How long a call waits, for the session and then for its answer. */
const CALL_MS = 45_000;

/** A ping on the session this often keeps the PC from letting it go, and finds one that died. */
const PING_MS = 25_000;

/** While the PC does not answer, the session is tried again this often. */
const RETRY_PC_MS = 15_000;

/** The relay's hub, on the same address the app came from. */
function hubUrl(): string {

    return `${location.origin}/hub`;
}

/** Waits after each failed connection to the relay: the last one repeats for ever. */
const RECONNECT_MS = [0, 2_000, 5_000, 10_000, 30_000];

interface View {

    chat?: string;

    onEvent(data: unknown): void;

    onClosed(): void;
}

interface Waiting {

    resolve(answer: { status: number; body: unknown }): void;

    reject(error: Error): void;

    timer: number;
}

export class RelayClient {

    state: LinkState = "connecting";

    /** The PC's name, as it said when the session opened. */
    pcName: string;

    private hub?: HubConnection;

    private end?: PhoneEnd;

    private nextId = 1;

    private readonly waiting = new Map<number, Waiting>();

    /** Calls made while the session was not open: sent once it is. */
    private queued: Extract<PhoneSays, { op: "call" }>[] = [];

    private readonly views = new Map<string, View>();

    private readonly listeners = new Set<(state: LinkState) => void>();

    private timers: number[] = [];

    private stopped = false;

    private lastPong = Date.now();

    constructor(private readonly pairing: Pairing) {

        this.pcName = pairing.pcName;
    }

    onState(listener: (state: LinkState) => void): () => void {

        this.listeners.add(listener);

        return () => this.listeners.delete(listener);
    }

    async start(): Promise<void> {

        const hub = new HubConnectionBuilder()
            .withUrl(hubUrl(), {
                accessTokenFactory: () => this.pairing.phoneToken,
                transport: HttpTransportType.WebSockets,
                skipNegotiation: true
            })
            .withAutomaticReconnect({ nextRetryDelayInMilliseconds: context => RECONNECT_MS[Math.min(context.previousRetryCount, RECONNECT_MS.length - 1)] })
            .configureLogging(LogLevel.None)
            .build();

        this.hub = hub;

        hub.on("FromPc", (payload: string) => void this.end?.fromPc(payload));
        hub.on("PcOnline", () => void this.newSession());
        hub.on("PcOffline", () => this.setState("pcOffline"));

        hub.onreconnecting(() => this.setState("connecting"));
        hub.onreconnected(() => void this.newSession());
        hub.onclose(() => {

            if (!this.stopped)
                this.later(() => void this.connect(), RECONNECT_MS.at(-1)!);
        });

        this.timers.push(window.setInterval(() => this.ping(), PING_MS));

        // A phone that slept: its connection may be dead without knowing it.
        document.addEventListener("visibilitychange", this.wake);

        await this.connect();
    }

    stop(): void {

        this.stopped = true;

        for (const timer of this.timers)
            clearTimeout(timer);

        document.removeEventListener("visibilitychange", this.wake);

        this.end?.close();
        void this.hub?.stop();

        for (const waiting of this.waiting.values())
            waiting.reject(new Error("Closed."));

        this.waiting.clear();
    }

    /** One request to the PC's API. Waits for the session when it is not open yet. */
    call<T = unknown>(path: string, body: Record<string, unknown> = {}): Promise<{ status: number; body: T }> {

        const id = this.nextId++;

        return new Promise((resolve, reject) => {

            const timer = window.setTimeout(() => {

                this.waiting.delete(id);
                this.queued = this.queued.filter(one => one.id !== id);
                reject(new Error(this.state === "ready" ? "The PC did not answer in time." : "Could not reach the PC."));

            }, CALL_MS);

            this.waiting.set(id, { resolve: resolve as Waiting["resolve"], reject, timer });

            const message: Extract<PhoneSays, { op: "call" }> = { op: "call", id, path, body };

            if (this.state === "ready" && this.end?.open)
                void this.end.say(message);
            else
                this.queued.push(message);
        });
    }

    /**
     * A live view on the PC, like a browser tab: with `chat`, that chat's
     * thread. Opened again by itself after every reconnect. Answers the
     * function that closes it.
     */
    openView(name: string, chat: string | undefined, onEvent: (data: unknown) => void, onClosed: () => void = () => undefined): () => void {

        const view: View = { chat, onEvent, onClosed };

        this.views.set(name, view);

        if (this.state === "ready")
            void this.end?.say({ op: "open", view: name, ...(chat ? { chat } : {}) });

        return () => {

            if (this.views.get(name) !== view)
                return;

            this.views.delete(name);

            if (this.state === "ready")
                void this.end?.say({ op: "close", view: name });
        };
    }

    private readonly wake = (): void => {

        if (document.visibilityState !== "visible" || this.stopped)
            return;

        if (this.hub?.state === HubConnectionState.Disconnected)
            return void this.connect();

        // Connected, it says: a ping finds out. No pong soon: a new session.
        const asked = Date.now();

        this.ping();

        this.later(() => {

            if (this.lastPong < asked)
                void this.newSession();

        }, 4_000);
    };

    private async connect(): Promise<void> {

        if (this.stopped || !this.hub || this.hub.state !== HubConnectionState.Disconnected)
            return;

        this.setState("connecting");

        try {

            await this.hub.start();

        } catch {

            this.setState("offline");
            this.later(() => void this.connect(), 5_000);

            return;
        }

        await this.newSession();
    }

    /** Opens a new encrypted session with the PC. The old one, if any, is dropped. */
    private async newSession(): Promise<void> {

        if (this.stopped || this.hub?.state !== HubConnectionState.Connected)
            return;

        this.end?.close();

        if (this.state !== "removed")
            this.setState("connecting");

        const hub = this.hub;

        const end = new PhoneEnd({
            ownKey: this.pairing.privateKey,
            pcKey: fromBase64Url(this.pairing.pcKey),
            pcId: this.pairing.pcId,
            phoneId: this.pairing.phoneId,
            deliver: payload => hub.invoke("ToPc", payload),
            receive: message => this.receive(end, message),
            failed: why => {

                if (this.end !== end)
                    return;

                if (why === "unknown-phone")
                    return this.setState("removed");

                this.later(() => void this.newSession(), 1_000);
            }
        });

        this.end = end;

        try {

            await end.begin();

        } catch {

            return this.later(() => void this.newSession(), 2_000);
        }

        this.later(() => {

            // No answer: the PC is not there. Tried again while the relay is.
            if (this.end === end && !end.open) {

                this.setState("pcOffline");
                this.later(() => void this.newSession(), RETRY_PC_MS);
            }

        }, HANDSHAKE_MS);
    }

    private receive(end: PhoneEnd, message: PcSays): void {

        if (this.end !== end)
            return;

        this.lastPong = Date.now();

        switch (message.op) {

            case "ready": {

                this.pcName = message.name;
                this.setState("ready");

                for (const [name, view] of this.views)
                    void end.say({ op: "open", view: name, ...(view.chat ? { chat: view.chat } : {}) });

                const queued = this.queued;

                this.queued = [];

                for (const call of queued)
                    void end.say(call);

                return;
            }

            case "answer": {

                const waiting = this.waiting.get(message.id);

                if (waiting) {

                    this.waiting.delete(message.id);
                    clearTimeout(waiting.timer);
                    waiting.resolve({ status: message.status, body: message.body });
                }

                return;
            }

            case "event":
                return this.views.get(message.view)?.onEvent(message.data);

            case "closed":
                return this.views.get(message.view)?.onClosed();

            case "pong":
                return;
        }
    }

    private ping(): void {

        if (this.state === "ready")
            void this.end?.say({ op: "ping" });
    }

    private later(work: () => void, ms: number): void {

        this.timers.push(window.setTimeout(() => {

            if (!this.stopped)
                work();

        }, ms));
    }

    private setState(state: LinkState): void {

        if (this.state === state)
            return;

        this.state = state;

        for (const listener of this.listeners)
            listener(state);
    }
}

/** What pairing needs from the page: the offer from the QR code, and the name the phone goes by. */
export async function pairWith(offer: PairingOffer, phoneName: string): Promise<Pairing> {

    if (offer.until < Date.now())
        throw new Error("This QR code ran out. Run eesha relay pair on the PC again and scan the new code.");

    const keys = await makeKeyPair(false);
    const publicKey = toBase64Url(keys.publicKey);
    const proof = await pairingProof(fromBase64Url(offer.secret), offer.pcId, keys.publicKey);
    const phoneId = await phoneIdOf(keys.publicKey);

    // No token yet: this connection may only ask to pair.
    const hub = new HubConnectionBuilder()
        .withUrl(hubUrl(), { transport: HttpTransportType.WebSockets, skipNegotiation: true })
        .configureLogging(LogLevel.None)
        .build();

    try {

        await hub.start();

        const answer = new Promise<string>((resolve, reject) => {

            const timer = window.setTimeout(() => reject(new Error("The PC did not answer. Is Eesha Code running there, with the relay on?")), 20_000);

            hub.on("Paired", (id: string, token: string) => {

                clearTimeout(timer);

                if (id !== phoneId)
                    return reject(new Error("The relay answered for another phone. Try again."));

                resolve(token);
            });

            hub.on("PairingRefused", (reason: string) => {

                clearTimeout(timer);
                reject(new Error(reason));
            });
        });

        await hub.invoke("RequestPairing", offer.pcId, publicKey, proof, phoneName);

        const phoneToken = await answer;

        return {
            pcId: offer.pcId,
            pcKey: offer.pcKey,
            pcName: offer.name,
            phoneId,
            phoneToken,
            phoneName,
            privateKey: keys.privateKey,
            publicKey,
            pairedAt: Date.now()
        };

    } finally {

        void hub.stop();
    }
}
